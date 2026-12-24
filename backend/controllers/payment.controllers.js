import crypto from "crypto";
import getRazorpay from "../config/razorpay.js";
import Order from "../models/order.models.js";
import PaymentAttempt from "../models/paymentAttempt.models.js";
import SimpleProduct from "../models/product.models.js";
import User from "../models/userAuth.models.js";
import WebhookEvent from "../models/webhookEvent.models.js";
import { createAffiliateConversion, validateReferral } from "../services/affiliate.service.js";
import { AffiliateReferral, AffiliateConversion } from "../models/affiliate.models.js";
import RepeatOrderOffer from "../models/repeatOrderOffer.models.js";
import { sendCodVerificationEmail, sendMail, escapeHtml, verifyEmailConnection } from "../services/email.service.js";
import { sendWhatsAppOrderMessage } from "../services/whatsappOtp.service.js";
import { inventoryTrackingEnabled } from "../config/inventory.js";
import {
    COD_OTP_TTL_MS,
    consumeCodOtpRateLimit,
    hashCodOtp,
    isCodOtpHashMatch,
    normalizeIndianPhone
} from "../services/whatsappCodOtp.service.js";
import {
    issueRepeatOrderOffer,
    markRepeatOrderOfferUsed,
    normalizeOfferEmail,
    releaseRepeatOrderOffer,
    reserveRepeatOrderOffer
} from "../services/repeatOrderOffer.service.js";

// Checkout prices must be calculated here, never from browser-rendered totals.
const FREE_SHIPPING_LIMIT = 499;
const STANDARD_DELIVERY_CHARGE = 40;
const MAX_STACKED_COUPONS = 2;
const MAX_COUPON_DISCOUNT_PERCENT = 50;

if (!process.env.RAZORPAY_WEBHOOK_SECRET) {
    console.warn("⚠️ Warning: RAZORPAY_WEBHOOK_SECRET is not configured. Webhook payment verification will be disabled.");
}

const roundCurrency = (amount) => Number(Number(amount).toFixed(2));

export const buildCouponUsageQuery = (customerEmail, candidateCode, userId = null) => {
    const validUserId = userId && /^[0-9a-fA-F]{24}$/.test(userId);
    const escapedEmail = String(customerEmail || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return {
        $and: [
            { $or: [
                { "customer.email": { $regex: new RegExp(`^${escapedEmail}$`, "i") } },
                ...(validUserId ? [{ userId }] : [])
            ] },
            { $or: [
                { appliedCoupons: candidateCode },
                { "referral.code": candidateCode }
            ] },
            { orderStatus: { $ne: "pending_verification" } }
        ]
    };
};

export const calculateCheckoutTotals = ({ subtotal, discountPercent, flatDiscount = 0 }) => {
    const percentDiscount = roundCurrency(subtotal * discountPercent / 100);
    const totalDiscount = Math.min(subtotal, roundCurrency(percentDiscount + flatDiscount));
    const deliveryCharge = subtotal >= FREE_SHIPPING_LIMIT ? 0 : STANDARD_DELIVERY_CHARGE;
    const founderDeliveryCharge = 0;
    const totalAmount = roundCurrency(Math.max(0, subtotal - totalDiscount + deliveryCharge));

    return { affiliateDiscount: totalDiscount, deliveryCharge, founderDeliveryCharge, totalAmount };
};

export const isAlora15CouponEligible = (subtotal) => Number(subtotal) > 2000;

export const getRequestedCouponCodes = (body) => {
    const rawCodes = [
        ...(Array.isArray(body.couponCodes) ? body.couponCodes : []),
        body.couponCode
    ];
    const codes = [...new Set(rawCodes
        .map((code) => {
            const normalizedCode = String(code || "").trim().toUpperCase();
            return normalizedCode;
        })
        .filter(Boolean))];

    if (codes.length > MAX_STACKED_COUPONS) {
        throw new Error(`A maximum of ${MAX_STACKED_COUPONS} coupons can be applied to one order.`);
    }
    if (codes.some((code) => !/^[A-Z0-9_-]{5,64}$/.test(code))) {
        throw new Error("One or more coupon codes are invalid.");
    }
    return codes;
};

export const normalizeCheckoutItems = (cart) => {
    if (!Array.isArray(cart)) return [];

    return cart.map((item) => {
        const quantity = Math.max(1, Number(item.qty ?? item.qtyCountOrderMetric ?? 1));
        const cartKey = String(item.id || item.uniqueCartItemKeyId || "");
        const rawId = String(item.productId || cartKey);
        const variantSeparatorIndex = cartKey.indexOf("__");
        // Cart keys append the variant with a double underscore. Keep the full
        // product id otherwise; legitimate ids may themselves contain `_`.
        const productId = item.productId || (variantSeparatorIndex >= 0
            ? cartKey.slice(0, variantSeparatorIndex)
            : rawId);
        const cartKeyVariant = variantSeparatorIndex >= 0
            ? cartKey.slice(variantSeparatorIndex + 2).trim()
            : "";
        const selectedVariant = String(item.size || item.activeSelectedSizeConfig || "").trim();
        const variant = selectedVariant && selectedVariant !== "Standard"
            ? selectedVariant
            : cartKeyVariant || selectedVariant || "Standard";

        return {
            productId: String(productId),
            variant,
            quantity
        };
    }).filter((item) => item.productId && item.quantity > 0 && Number.isInteger(item.quantity));
};

export const findCheckoutVariant = (variants, requestedVariant) => {
    const matchingVariant = variants?.find((variant) => variant.volume === requestedVariant);
    if (matchingVariant) return matchingVariant;
    return requestedVariant === "Standard" ? variants?.[0] || null : null;
};

export const resolveCatalogItems = async (cart) => {
    const requestedItems = normalizeCheckoutItems(cart);
    if (requestedItems.length === 0) throw new Error("Your cart has no valid product items.");

    const uniqueProductIds = [...new Set(requestedItems.map((item) => item.productId))];
    const objectIds = uniqueProductIds.filter((id) => /^[0-9a-fA-F]{24}$/.test(id));
    const slugs = uniqueProductIds.filter((id) => !/^[0-9a-fA-F]{24}$/.test(id));
    const conditions = [];
    if (objectIds.length > 0) conditions.push({ _id: { $in: objectIds } });
    if (slugs.length > 0) conditions.push({ slug: { $in: slugs.map((s) => s.toLowerCase()) } });

    const products = conditions.length > 0 ? await SimpleProduct.find({ $or: conditions }).lean() : [];
    const productById = new Map();
    for (const product of products) {
        productById.set(String(product._id), product);
        if (product.slug) productById.set(String(product.slug).toLowerCase(), product);
    }

    const missing = uniqueProductIds.filter((id) => !productById.has(id) && !productById.has(id.toLowerCase()));
    if (missing.length > 0) throw new Error("One or more products are no longer available.");

    return requestedItems.map((requested) => {
        const product = productById.get(requested.productId) || productById.get(requested.productId.toLowerCase());
        const variant = findCheckoutVariant(product?.variants, requested.variant);

        const enforceInventory = inventoryTrackingEnabled();
        if (!product || !variant) {
            throw new Error(`${product?.name || "A product"} is no longer available in the selected size (${requested.variant}).`);
        }
        if (enforceInventory && !product.isAvailable) {
            throw new Error(`${product.name} is currently unavailable.`);
        }
        if (enforceInventory && variant.stock < requested.quantity) {
            throw new Error(`Only ${variant.stock} of ${product.name} (${variant.volume}) are currently in stock.`);
        }

        const unitPrice = Number(variant.price);
        return {
            productId: String(product._id),
            name: product.name,
            variant: variant.volume,
            quantity: requested.quantity,
            unitPrice,
            lineTotal: unitPrice * requested.quantity,
            image: product.imagepath || ""
        };
    });
};

// Reduces every selected variant only when enough stock remains. If any item fails,
// already-reduced variants are restored so a partial checkout never corrupts stock.
const reservePaidOrderStock = async (items) => {
    if (!inventoryTrackingEnabled()) return;
    const reducedItems = [];

    try {
        for (const item of items) {
            const result = await SimpleProduct.updateOne(
                {
                    _id: item.productId,
                    isAvailable: true,
                    variants: { $elemMatch: { volume: item.variant, stock: { $gte: item.quantity } } }
                },
                {
                    $inc: { "variants.$.stock": -item.quantity }
                }
            );

            if (result.modifiedCount === 0) {
                throw new Error(`Insufficient stock for item variant: ${item.variant}`);
            }

            reducedItems.push(item);
        }
    } catch (error) {
        if (reducedItems.length > 0) {
            await restoreStock(reducedItems);
        }
        throw error;
    }
};

const buildOrderResponse = (order) => ({
    order_id: order.razorpayOrderId,
    payment_id: order.razorpayPaymentId,
    customer: order.customer,
    cart: order.items.map((item) => ({
        productId: item.productId,
        name: item.name,
        size: item.variant,
        qty: item.quantity,
        price: item.unitPrice
    })),
    amount: order.totalAmount,
    date: new Date(order.createdAt).toLocaleDateString("en-IN")
});

const issueOfferAfterOrder = async (customer, order) => {
    return null;
};

export const normalizeCustomer = (customer = {}) => ({
    name: String(customer.name || "").trim(),
    email: String(customer.email || "").trim().toLowerCase(),
    phone: String(customer.phone || "").trim(),
    address: String(customer.address || "").trim(),
    pincode: String(customer.pincode || "").trim(),
    city: String(customer.city || "").trim(),
    state: String(customer.state || "").trim()
});

const isCompleteCustomer = (customer) => Boolean(
    customer.name && customer.email && customer.phone && customer.address && customer.pincode && customer.city && customer.state
);

export const isValidCustomer = (customer) => (
    isCompleteCustomer(customer)
    && /^\S+@\S+\.\S+$/.test(customer.email)
    && Boolean(normalizeIndianPhone(customer.phone))
    && /^\d{6}$/.test(customer.pincode)
);

const sendOrderEmails = async ({ orderData, savedOrder, itemsList, repeatOrderOffer }) => {
    const configuredAdminEmail = String(process.env.ADMIN_EMAIL || "").trim();
    const fallbackEmail = String(process.env.EMAIL_USER || "").trim();
    const adminEmail = /^\S+@\S+\.\S+$/.test(configuredAdminEmail)
        ? configuredAdminEmail
        : (/^\S+@\S+\.\S+$/.test(fallbackEmail) ? fallbackEmail : "");
    const { customer } = savedOrder;
    const safeItems = orderData.cart.map((item) => (
        `<li>${escapeHtml(item.name)} (${escapeHtml(item.size)}) &times; ${item.qty} — INR ${item.price * item.qty}</li>`
    )).join("");

    const isCod = savedOrder.paymentMethod === "cod";
    const totalLabel = isCod ? "Amount payable on delivery" : "Total paid";
    const paymentLineText = isCod
        ? `Payment Method: Cash on Delivery (Order Ref: ${orderData.order_id})`
        : `Payment ID: ${orderData.payment_id}`;
    const paymentLineHtml = isCod
        ? `<strong>Payment Method:</strong> Cash on Delivery`
        : `<strong>Payment ID:</strong> ${escapeHtml(orderData.payment_id)}`;
    const offerText = repeatOrderOffer
        ? `\n\nYour next order offer: 40% off with code ${repeatOrderOffer.code}. This code is valid once and only with this email address.`
        : "";
    const offerHtml = repeatOrderOffer
        ? `<div style="margin-top:20px;padding:16px;border:1px solid #D6B875;border-radius:12px;background:#FBF0D9"><h3 style="margin:0 0 8px;color:#3B2418">A little something for your next order</h3><p style="margin:0 0 8px">Enjoy <strong>40% off</strong> your next order with this one-time code:</p><p style="margin:0 0 8px;font-size:20px;font-weight:700;letter-spacing:2px">${escapeHtml(repeatOrderOffer.code)}</p><p style="margin:0;font-size:12px">Valid once with this email address. You can also find it in Your offers in your Alora account.</p></div>`
        : "";

    const emailJobs = [sendMail({
        to: customer.email,
        subject: `Order confirmed — ${orderData.order_id}`,
        text: `Hi ${customer.name},\n\nYour Alora Radiance order is confirmed.\n\nOrder ID: ${orderData.order_id}\n${paymentLineText}\n\nItems:\n${itemsList}\n\n${totalLabel}: INR ${savedOrder.totalAmount}\nDelivery address: ${customer.address}${offerText}`,
        html: `<div style="font-family:Arial,sans-serif;color:#3B2418;background-color:#F2EBDA;line-height:1.5;padding:20px"><h2 style="margin-top:0;padding:14px;background-color:#3B2418;color:#F2EBDA">Order confirmed</h2><p>Hi ${escapeHtml(customer.name)},</p><p>Thank you for shopping with Alora Radiance. Your order has been confirmed.</p><p><strong>Order ID:</strong> ${escapeHtml(orderData.order_id)}<br>${paymentLineHtml}</p><h3>Items</h3><ul>${safeItems}</ul><p><strong>${totalLabel}:</strong> INR ${escapeHtml(savedOrder.totalAmount)}<br><strong>Delivery address:</strong><br>${escapeHtml(customer.address).replace(/\n/g, "<br>")}</p>${offerHtml}</div>`
    })];

    if (adminEmail) {
        emailJobs.push(sendMail({
            to: adminEmail,
            subject: `New ${isCod ? "COD " : ""}order received — ${orderData.order_id}`,
            text: `NEW ${isCod ? "COD " : ""}ORDER RECEIVED\n\nCustomer: ${customer.name}\nEmail: ${customer.email}\nPhone: ${customer.phone}\nAddress: ${customer.address}\n\nItems:\n${itemsList}\n\n${totalLabel}: INR ${savedOrder.totalAmount}\nOrder ID: ${orderData.order_id}\n${paymentLineText}`,
            html: `<div style="font-family:Arial,sans-serif;color:#3B2418;background-color:#F2EBDA;line-height:1.5;padding:20px"><h2 style="margin-top:0;padding:14px;background-color:#3B2418;color:#F2EBDA">New ${isCod ? "COD " : ""}order received</h2><p><strong>Customer:</strong> ${escapeHtml(customer.name)}<br><strong>Email:</strong> ${escapeHtml(customer.email)}<br><strong>Phone:</strong> ${escapeHtml(customer.phone)}<br><strong>Address:</strong><br>${escapeHtml(customer.address).replace(/\n/g, "<br>")}</p><h3>Items</h3><ul>${safeItems}</ul><p><strong>${totalLabel}:</strong> INR ${escapeHtml(savedOrder.totalAmount)}<br><strong>Order ID:</strong> ${escapeHtml(orderData.order_id)}<br>${paymentLineHtml}</p></div>`
        }));
    } else {
        console.error("Order email skipped for admin: ADMIN_EMAIL is not configured.");
    }

    const results = await Promise.all(emailJobs);
    console.log("Order confirmation email summary:", {
        orderId: orderData.order_id,
        customerEmailSent: results[0]?.sent === true,
        adminEmailSent: adminEmail ? results[1]?.sent === true : false
    });
};

export const sendOrderSideEffects = async (savedOrder, repeatOrderOffer = null) => {
    const orderData = buildOrderResponse(savedOrder);
    const itemsList = orderData.cart
        .map((item, index) => `${index + 1}. ${item.name} (${item.size}) x ${item.qty} = INR ${item.price * item.qty}`)
        .join("\n");

    if (process.env.GOOGLE_SHEET_WEBHOOK_URL) {
        fetch(process.env.GOOGLE_SHEET_WEBHOOK_URL, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                order_id: orderData.order_id,
                payment_id: orderData.payment_id,
                customer: orderData.customer,
                cart: orderData.cart,
                amount: orderData.amount
            })
        }).catch((error) => console.error("Google Sheet sync failed:", error.message));
    }

    const trackUrl = `https://www.aloraradiance.com/track-order?orderId=${encodeURIComponent(orderData.order_id)}`;
    const amountLabel = savedOrder.paymentMethod === "cod" ? "Amount payable on delivery" : "Total Paid";
    await Promise.allSettled([
        sendOrderEmails({ orderData, savedOrder, itemsList, repeatOrderOffer }),
        sendWhatsAppOrderMessage({
            phone: orderData.customer?.phone,
            text: `Hi ${orderData.customer?.name || "Customer"}, your Alora Radiance order (${orderData.order_id}) is confirmed! ${amountLabel}: ₹${Number(orderData.amount || 0).toFixed(2)}. Track here: ${trackUrl}`
        })
    ]);

    if (savedOrder.referral?.code) {
        try {
            const refCode = String(savedOrder.referral.code).trim().toUpperCase();
            const referralDoc = await AffiliateReferral.findOne({ code: refCode });
            if (referralDoc) {
                const commissionRate = Number(referralDoc.commissionPercent || 10);
                const commissionAmount = Number((savedOrder.totalAmount * commissionRate / 100).toFixed(2));
                
                await AffiliateConversion.create({
                    referralId: referralDoc._id,
                    affiliateId: referralDoc.affiliateId,
                    orderId: String(savedOrder._id),
                    customerEmail: savedOrder.customer.email,
                    clickId: savedOrder.referral.clickId || null,
                    orderAmount: savedOrder.totalAmount,
                    grossAmount: savedOrder.subtotal,
                    discountAmount: savedOrder.affiliateDiscount || 0,
                    commissionAmount,
                    status: "approved"
                }).catch(err => console.warn("Local affiliate conversion notice:", err.message));

                await AffiliateReferral.updateOne(
                    { _id: referralDoc._id },
                    { $inc: { totalConversions: 1, totalCommission: commissionAmount } }
                );
            }

            await createAffiliateConversion({
                referralCode: savedOrder.referral.code,
                clickId: savedOrder.referral.clickId,
                orderId: String(savedOrder._id),
                customerEmail: savedOrder.customer.email,
                amount: savedOrder.totalAmount,
                grossAmount: savedOrder.subtotal,
                discountAmount: savedOrder.affiliateDiscount,
                eligibleAmount: savedOrder.totalAmount,
                currency: savedOrder.currency
            }).catch(err => console.warn("External affiliate API notice:", err.message));

            await Order.updateOne({ _id: savedOrder._id }, { $set: { "referral.conversionRecordedAt": new Date(), "referral.externalSyncedAt": new Date(), "referral.lastSyncError": "" }, $inc: { "referral.syncAttempts": 1 } });
        } catch (error) {
            await Order.updateOne({ _id: savedOrder._id }, { $set: { "referral.lastSyncError": String(error.message || "Affiliate conversion sync failed.").slice(0, 1000) }, $inc: { "referral.syncAttempts": 1 } });
            console.error("Affiliate conversion sync failed:", error.message);
        }
    }
};

const restoreStock = (items) => Promise.all(items.map((item) => SimpleProduct.updateOne(
    { _id: item.productId, "variants.volume": item.variant },
    {
        $inc: { "variants.$.stock": item.quantity },
        $set: { isAvailable: true }
    }
)));

const hashMetaValue = (value) => crypto.createHash("sha256").update(String(value || "").trim().toLowerCase()).digest("hex");
const buildMetaCustomerData = (customer = {}) => {
    const email = String(customer.email || "").trim().toLowerCase();
    const normalizedPhone = normalizeIndianPhone(customer.phone);
    return {
        ...(email ? { em: [hashMetaValue(email)] } : {}),
        ...(normalizedPhone ? { ph: [hashMetaValue(normalizedPhone)] } : {})
    };
};
export const buildMetaPurchaseEventId = (orderId) => `order_${String(orderId || "").trim()}`;
export const buildMetaPurchaseEvent = (order, paymentAttempt) => {
    const attribution = paymentAttempt?.marketingAttribution;
    if (!attribution?.consent) return null;
    const userData = buildMetaCustomerData(order.customer);
    if (attribution.fbp) userData.fbp = attribution.fbp;
    if (attribution.fbc) userData.fbc = attribution.fbc;
    if (attribution.clientIp) userData.client_ip_address = attribution.clientIp;
    if (attribution.clientUserAgent) userData.client_user_agent = attribution.clientUserAgent;
    return {
        event_name: "Purchase",
        event_time: Math.floor(new Date(order.createdAt || Date.now()).getTime() / 1000),
        event_id: buildMetaPurchaseEventId(order.razorpayOrderId || order.razorpayPaymentId || order._id),
        action_source: "website",
        event_source_url: attribution.eventSourceUrl || "https://www.aloraradiance.com/cart",
        user_data: userData,
        custom_data: {
            currency: order.currency || "INR",
            value: Number(order.totalAmount) || 0,
            content_type: "product",
            content_ids: (order.items || []).map((item) => String(item.productId || item.name)),
            contents: (order.items || []).map((item) => ({ id: String(item.productId || item.name), quantity: Number(item.quantity) || 1, item_price: Number(item.unitPrice) || 0 })),
            num_items: (order.items || []).reduce((total, item) => total + (Number(item.quantity) || 0), 0)
        }
    };
};
export const getMetaCodPurchaseMode = () => {
    const mode = String(process.env.META_COD_PURCHASE_MODE || "off").trim().toLowerCase();
    return ["off", "placed", "delivered"].includes(mode) ? mode : "off";
};

export const sendMetaCodPurchase = async (order, attribution = {}) => {
    const pixelId = String(process.env.META_PIXEL_ID || "").trim();
    const accessToken = String(process.env.META_CAPI_ACCESS_TOKEN || "").trim();
    if (!order || !pixelId || !accessToken || typeof fetch !== "function") return;
    if (attribution.consent !== true) return;
    const orderRef = order.razorpayOrderId || String(order._id || "");
    const userData = buildMetaCustomerData(order.customer);
    if (attribution.fbp) userData.fbp = attribution.fbp;
    if (attribution.fbc) userData.fbc = attribution.fbc;
    if (attribution.clientIp) userData.client_ip_address = attribution.clientIp;
    if (attribution.clientUserAgent) userData.client_user_agent = attribution.clientUserAgent;
    const event = {
        event_name: "Purchase",
        event_time: Math.floor(new Date(order.createdAt || Date.now()).getTime() / 1000),
        event_id: buildMetaPurchaseEventId(orderRef),
        action_source: "website",
        event_source_url: attribution.eventSourceUrl || "https://www.aloraradiance.com/cart",
        user_data: userData,
        custom_data: {
            currency: order.currency || "INR",
            value: Number(order.totalAmount) || 0,
            content_type: "product",
            payment_method: "cod",
            content_ids: (order.items || []).map((item) => String(item.productId || item.name)),
            contents: (order.items || []).map((item) => ({ id: String(item.productId || item.name), quantity: Number(item.quantity) || 1, item_price: Number(item.unitPrice) || 0 })),
            num_items: (order.items || []).reduce((total, item) => total + (Number(item.quantity) || 0), 0)
        }
    };
    const version = String(process.env.META_GRAPH_API_VERSION || "v25.0").trim();
    const endpoint = new URL(`https://graph.facebook.com/${version}/${encodeURIComponent(pixelId)}/events`);
    endpoint.searchParams.set("access_token", accessToken);
    const testEventCode = String(process.env.META_TEST_EVENT_CODE || "").trim();
    const payload = { data: [event], ...(testEventCode ? { test_event_code: testEventCode } : {}) };
    try {
        const response = await fetch(endpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(3000)
        });
        if (!response.ok) console.warn("Meta CAPI COD purchase event rejected (HTTP %s).", response.status);
    } catch (error) {
        console.warn("Meta CAPI COD purchase event could not be sent:", error.message);
    }
};

const sendMetaPurchase = async (order, paymentAttempt) => {
    const event = buildMetaPurchaseEvent(order, paymentAttempt);
    const pixelId = String(process.env.META_PIXEL_ID || "").trim();
    const accessToken = String(process.env.META_CAPI_ACCESS_TOKEN || "").trim();
    if (!event || !pixelId || !accessToken || typeof fetch !== "function") return;
    const version = String(process.env.META_GRAPH_API_VERSION || "v25.0").trim();
    const endpoint = new URL(`https://graph.facebook.com/${version}/${encodeURIComponent(pixelId)}/events`);
    endpoint.searchParams.set("access_token", accessToken);
    const testEventCode = String(process.env.META_TEST_EVENT_CODE || "").trim();
    const payload = { data: [event], ...(testEventCode ? { test_event_code: testEventCode } : {}) };

    try {
        const response = await fetch(endpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(3000)
        });
        if (!response.ok) console.warn("Meta CAPI purchase event was rejected (HTTP %s).", response.status);
    } catch (error) {
        console.warn("Meta CAPI purchase event could not be sent:", error.message);
    }
};

// Used by both the signed browser callback and the signed Razorpay webhook.
// The unique Razorpay payment ID makes concurrent delivery idempotent.
const finalizeCapturedPayment = async ({ razorpayOrderId, razorpayPaymentId, customer }) => {
    const existingOrder = await Order.findOne({ razorpayPaymentId });
    if (existingOrder) return { order: existingOrder, created: false };

    const paymentAttempt = await PaymentAttempt.findOne({ razorpayOrderId }).lean();
    if (!paymentAttempt) throw new Error("Checkout session expired or was not found.");

    const savedCustomer = normalizeCustomer(customer || paymentAttempt.customer);
    if (!isValidCustomer(savedCustomer)) throw new Error("Valid customer details are unavailable for this payment.");

    // Razorpay remains the source of truth for the amount actually charged.
    const razorpayOrder = await getRazorpay().orders.fetch(razorpayOrderId);
    const razorpayPayment = await getRazorpay().payments.fetch(razorpayPaymentId);
    const totalAmount = Number(razorpayOrder.amount || 0) / 100;
    if (!Number.isFinite(totalAmount) || totalAmount !== paymentAttempt.totalAmount) {
        throw new Error("Paid amount does not match the secure checkout total.");
    }
    if (razorpayPayment.order_id !== razorpayOrderId || razorpayPayment.status !== "captured"
        || Number(razorpayPayment.amount || 0) !== Number(razorpayOrder.amount || 0)
        || String(razorpayPayment.currency || "").toUpperCase() !== String(razorpayOrder.currency || "INR").toUpperCase()) {
        throw new Error("Razorpay does not confirm a captured payment for this order.");
    }

    await reservePaidOrderStock(paymentAttempt.items);
    let savedOrder;
    try {
        savedOrder = await Order.create({
            razorpayOrderId,
            razorpayPaymentId,
            userId: paymentAttempt.userId || null,
            customer: savedCustomer,
            items: paymentAttempt.items,
            subtotal: paymentAttempt.subtotal,
            affiliateDiscount: paymentAttempt.affiliateDiscount || 0,
            deliveryCharge: paymentAttempt.deliveryCharge || 0,
            founderDeliveryCharge: paymentAttempt.founderDeliveryCharge || 0,
            appliedCoupons: paymentAttempt.appliedCoupons || [],
            referral: paymentAttempt.referral || {},
            totalAmount,
            inventoryTracked: inventoryTrackingEnabled(),
            currency: razorpayOrder.currency || "INR",
            paymentStatus: "paid",
            orderStatus: "paid"
        });
    } catch (error) {
        if (inventoryTrackingEnabled()) await restoreStock(paymentAttempt.items);
        if (error?.code === 11000) {
            const concurrentOrder = await Order.findOne({ razorpayPaymentId });
            if (concurrentOrder) return { order: concurrentOrder, created: false };
        }
        throw error;
    }

    if (paymentAttempt.repeatOrderOfferCode) {
        try {
            const markedUsed = await markRepeatOrderOfferUsed({
                code: paymentAttempt.repeatOrderOfferCode,
                email: savedCustomer.email,
                razorpayOrderId,
                redeemedOrderId: savedOrder._id
            });
            if (!markedUsed) {
                console.error(`Repeat-order offer could not be marked used for order ${razorpayOrderId}.`);
            }
        } catch (error) {
            console.error(`Repeat-order offer usage could not be saved for order ${razorpayOrderId}:`, error.message);
        }
    }

    const repeatOrderOffer = await issueOfferAfterOrder(savedCustomer, savedOrder);
    await PaymentAttempt.deleteOne({ _id: paymentAttempt._id });
    const postOrderResults = await Promise.allSettled([
        sendOrderSideEffects(savedOrder, repeatOrderOffer),
        sendMetaPurchase(savedOrder, paymentAttempt)
    ]);
    postOrderResults.forEach((result, idx) => {
        if (result.status === "rejected") {
            const label = idx === 0 ? "Order side effects" : "Meta CAPI Purchase";
            console.warn(`${label} failed (order ${savedOrder.razorpayOrderId}):`, result.reason?.message || "Unknown error");
        }
    });
    return { order: savedOrder, created: true };
};

export const evaluateCheckoutCoupons = async ({ body, subtotal, customerEmail, userId }) => {
    const referral = body?.referral || {};
    let discountPercent = 0;
    let flatDiscount = 0;
    let referralCode = null;
    const clickId = referral?.clickId ? String(referral.clickId) : null;
    const appliedCoupons = [];
    const skippedCoupons = [];
    const skippedCouponDetails = [];
    const candidateCodes = getRequestedCouponCodes(body || {});

    for (const candidateCode of candidateCodes) {
        if (candidateCode !== "WINTER30" && candidateCode !== "ALORA15") {
            skippedCoupons.push(candidateCode);
            skippedCouponDetails.push({ code: candidateCode, reason: "unavailable", message: `Coupon '${candidateCode}' is not currently available.` });
            continue;
        }

        // Strict Single-Use Per Account/Email Check
        if (customerEmail) {
            const usedOrder = await Order.findOne(buildCouponUsageQuery(customerEmail, candidateCode, userId)).lean();

            if (usedOrder) {
                skippedCoupons.push(candidateCode);
                skippedCouponDetails.push({ code: candidateCode, reason: "already_used", message: `Coupon '${candidateCode}' has already been used with this email.` });
                continue;
            }
        }

        if (candidateCode === "WINTER30") {
            discountPercent += 30;
            appliedCoupons.push(candidateCode);
            continue;
        }

        if (candidateCode === "ALORA15") {
            if (!isAlora15CouponEligible(subtotal)) {
                skippedCoupons.push(candidateCode);
                skippedCouponDetails.push({ code: candidateCode, reason: "minimum_not_met", message: "ALORA15 requires a cart subtotal above ₹2,000." });
                continue;
            }
            discountPercent += 15;
            appliedCoupons.push(candidateCode);
            continue;
        }

    }

    discountPercent = Math.min(MAX_COUPON_DISCOUNT_PERCENT, discountPercent);
    return {
        discountPercent,
        flatDiscount,
        referralCode,
        clickId,
        appliedCoupons,
        repeatOrderOfferCode: null,
        skippedCoupons,
        skippedCouponDetails
    };
};

export const validateRepeatOrderOffer = async (req, res) => {
    return res.status(410).json({ success: false, message: "Repeat-order coupon offers are no longer available." });
};

export const createOrder = async (req, res) => {
    try {
        const customer = normalizeCustomer(req.body.customer || { email: req.body.customerEmail });
        let customerEmail = customer.email;

        if (!isValidCustomer(customer)) {
            throw new Error("Enter your name, email, 10-digit mobile number, address, city, state, and a valid 6-digit Indian pincode.");
        }

        const items = await resolveCatalogItems(req.body.cart);
        const subtotal = items.reduce((sum, item) => sum + item.lineTotal, 0);

        if (!customerEmail && req.user?.id && /^[0-9a-fA-F]{24}$/.test(req.user.id)) {
            const user = await User.findById(req.user.id).select("email").lean();
            customerEmail = user?.email || "";
        }

        const {
            discountPercent,
            flatDiscount,
            referralCode,
            clickId,
            appliedCoupons,
            repeatOrderOfferCode,
            skippedCoupons,
            skippedCouponDetails
        } = await evaluateCheckoutCoupons({ body: req.body, subtotal, customerEmail, userId: req.user?.id });

        const { affiliateDiscount, deliveryCharge, founderDeliveryCharge, totalAmount } = calculateCheckoutTotals({
            subtotal,
            discountPercent,
            flatDiscount
        });

        if (totalAmount <= 0) throw new Error("The payable amount must be greater than zero.");

        const order = await getRazorpay().orders.create({
            amount: Math.round(totalAmount * 100),
            currency: "INR",
            receipt: `receipt_${Date.now()}`
        });

        if (repeatOrderOfferCode) {
            const reserved = await reserveRepeatOrderOffer({ code: repeatOrderOfferCode, email: customer.email, razorpayOrderId: order.id });
            if (!reserved) throw new Error("This offer is already being redeemed or is no longer available.");
        }

        try {
            await PaymentAttempt.create({
                userId: req.user?.id && /^[0-9a-fA-F]{24}$/.test(req.user.id) ? req.user.id : null,
                razorpayOrderId: order.id,
                customer,
                marketingAttribution: {
                    consent: req.body.marketingConsent === true,
                    fbp: req.body.marketingConsent === true ? String(req.body.fbp || "").slice(0, 512) : "",
                    fbc: req.body.marketingConsent === true ? String(req.body.fbc || "").slice(0, 512) : "",
                    clientIp: req.body.marketingConsent === true ? String(req.ip || "").slice(0, 128) : "",
                    clientUserAgent: req.body.marketingConsent === true ? String(req.get("user-agent") || "").slice(0, 1000) : "",
                    eventSourceUrl: "https://www.aloraradiance.com/cart"
                },
                items,
                subtotal,
                affiliateDiscount,
                deliveryCharge,
                founderDeliveryCharge,
                appliedCoupons,
                repeatOrderOfferCode,
                referral: { code: referralCode, clickId, discountPercent },
                totalAmount,
                currency: order.currency || "INR"
            });
        } catch (error) {
            if (repeatOrderOfferCode) {
                try {
                    await releaseRepeatOrderOffer({ code: repeatOrderOfferCode, email: customer.email, razorpayOrderId: order.id });
                } catch (releaseError) {
                    console.error(`Could not release offer reservation for checkout ${order.id}:`, releaseError.message);
                }
            }
            throw error;
        }

        return res.status(200).json({
            order,
            razorpay_key_id: process.env.RAZORPAY_KEY_ID,
            amount: totalAmount,
            subtotal,
            affiliateDiscount,
            deliveryCharge,
            founderDeliveryCharge,
            appliedCoupons,
            skippedCoupons,
            skippedCouponDetails,
            customerEmail
        });
    } catch (error) {
        console.error("Create Razorpay order error:", error);
        return res.status(400).json({ error: error.message || "Could not validate your cart." });
    }
};

export const sendCodOtp = async (req, res) => {
    let reservedOffer = null;
    let order = null;
    try {
        if (String(process.env.ENABLE_COD_CHECKOUT || "false").trim().toLowerCase() !== "true") {
            return res.status(403).json({ error: "Cash on Delivery is currently unavailable." });
        }
        if (!String(process.env.EMAIL_USER || "").trim()
            || !String(process.env.EMAIL_PASS || "").replace(/\s+/g, "").trim()
            || !String(process.env.OTP_SECRET || "").trim()) {
            return res.status(503).json({
                success: false,
                error: "Email OTP is not configured. Please contact support."
            });
        }
        const orderRef = String(req.body.orderId || "").trim();
        let customer;
        let skippedCoupons = [];
        let skippedCouponDetails = [];

        if (orderRef) {
            const submittedPhone = normalizeIndianPhone(req.body.customer?.phone || req.body.phone);
            const submittedEmail = String(req.body.customer?.email || req.body.email || "").trim().toLowerCase();
            if (!submittedPhone || !/^\S+@\S+\.\S+$/.test(submittedEmail)) {
                return res.status(400).json({ error: "Enter the email address and phone number used for this COD order." });
            }
            order = await Order.findOne({
                razorpayOrderId: orderRef,
                paymentMethod: "cod",
                orderStatus: "pending_verification"
            });
            if (!order) return res.status(404).json({ error: "Pending COD order not found. Please place the order again." });
            if (order.customer.phone !== submittedPhone || order.customer.email.toLowerCase() !== submittedEmail) {
                return res.status(403).json({ error: "Contact details do not match the pending COD order." });
            }
            customer = order.customer;
        } else {
            customer = normalizeCustomer(req.body.customer || { email: req.body.customerEmail });
            const normalizedPhone = normalizeIndianPhone(customer.phone);
            if (!isValidCustomer({ ...customer, phone: normalizedPhone })) {
                return res.status(400).json({
                    error: "A valid name, email, Indian mobile number, and delivery address with 6-digit pincode are required."
                });
            }
            customer.phone = normalizedPhone;

            const items = await resolveCatalogItems(req.body.cart);
            const subtotal = items.reduce((sum, item) => sum + item.lineTotal, 0);
            const checkout = await evaluateCheckoutCoupons({
                body: req.body,
                subtotal,
                customerEmail: customer.email,
                userId: req.user?.id
            });
            const {
                discountPercent,
                flatDiscount,
                referralCode,
                clickId,
                appliedCoupons,
                repeatOrderOfferCode
            } = checkout;
            skippedCoupons = checkout.skippedCoupons;
            skippedCouponDetails = checkout.skippedCouponDetails;

            const codFee = Math.max(0, Number(process.env.COD_FEE_INR || 0) || 0);
            const { affiliateDiscount, deliveryCharge, founderDeliveryCharge, totalAmount: baseTotal } = calculateCheckoutTotals({
                subtotal,
                discountPercent,
                flatDiscount,
                founderHandDelivery: false
            });
            const totalAmount = roundCurrency(baseTotal + codFee);
            const maxCodInr = Number(process.env.COD_MAX_ORDER_INR || 0);
            if (maxCodInr > 0 && totalAmount > maxCodInr) {
                return res.status(400).json({
                    error: `Cash on Delivery is available only for orders up to ₹${maxCodInr}. Please pay online via UPI or card.`
                });
            }

            const requestLimit = await consumeCodOtpRateLimit(customer.phone);
            if (!requestLimit.allowed) {
                res.setHeader("Retry-After", String(requestLimit.retryAfterSeconds));
                return res.status(429).json({
                    success: false,
                    error: "Email OTP request limit reached. Please try again after the waiting period.",
                    retryAfterSeconds: requestLimit.retryAfterSeconds
                });
            }

            const codOrderRef = `cod_${crypto.randomBytes(16).toString("hex")}`;
            if (repeatOrderOfferCode) {
                reservedOffer = await reserveRepeatOrderOffer({
                    code: repeatOrderOfferCode,
                    email: customer.email,
                    razorpayOrderId: codOrderRef
                });
                if (!reservedOffer) {
                    return res.status(409).json({ error: "This offer is already being redeemed or is no longer available." });
                }
            }

            try {
                order = await Order.create({
                    userId: req.user?.id && /^[0-9a-fA-F]{24}$/.test(req.user.id) ? req.user.id : null,
                    paymentMethod: "cod",
                    razorpayOrderId: codOrderRef,
                    razorpayPaymentId: `cod_pay_${codOrderRef}`,
                    customer,
                    items,
                    subtotal,
                    affiliateDiscount,
                    deliveryCharge: roundCurrency(deliveryCharge + codFee),
                    founderDeliveryCharge,
                    appliedCoupons,
                    repeatOrderOfferCode: repeatOrderOfferCode || null,
                    referral: { code: referralCode, clickId, discountPercent },
                    totalAmount,
                    inventoryTracked: false,
                    currency: "INR",
                    paymentStatus: "cod_pending",
                    orderStatus: "pending_verification",
                    codMarketingAttribution: {
                        consent: req.body.marketingConsent === true,
                        fbp: req.body.marketingConsent === true ? String(req.body.fbp || "").slice(0, 512) : "",
                        fbc: req.body.marketingConsent === true ? String(req.body.fbc || "").slice(0, 512) : "",
                        clientIp: req.body.marketingConsent === true ? String(req.ip || "").slice(0, 128) : "",
                        clientUserAgent: req.body.marketingConsent === true ? String(req.get("user-agent") || "").slice(0, 1000) : "",
                        eventSourceUrl: "https://www.aloraradiance.com/cart"
                    }
                });
                reservedOffer = null;
            } catch (error) {
                if (reservedOffer) {
                    await releaseRepeatOrderOffer({
                        code: repeatOrderOfferCode,
                        email: customer.email,
                        razorpayOrderId: codOrderRef
                    });
                    reservedOffer = null;
                }
                throw error;
            }
        }

        if (orderRef) {
            const requestLimit = await consumeCodOtpRateLimit(customer.phone);
            if (!requestLimit.allowed) {
                res.setHeader("Retry-After", String(requestLimit.retryAfterSeconds));
                return res.status(429).json({
                    success: false,
                    pending: true,
                    orderId: order.razorpayOrderId,
                    error: "Email OTP request limit reached. Please try again after the waiting period.",
                    retryAfterSeconds: requestLimit.retryAfterSeconds
                });
            }
        }

        const otp = String(crypto.randomInt(100000, 1000000));
        const otpHash = hashCodOtp({ orderId: order.razorpayOrderId, phone: customer.phone, otp });
        const expiresAt = new Date(Date.now() + COD_OTP_TTL_MS);
        const otpUpdate = await Order.updateOne(
            { _id: order._id, orderStatus: "pending_verification" },
            { $set: { codOtpHash: otpHash, codOtpExpiresAt: expiresAt, codOtpAttempts: 0 } }
        );
        if (!otpUpdate.modifiedCount) {
            return res.status(409).json({ error: "This COD order can no longer be verified." });
        }

        const emailResult = await sendCodVerificationEmail({
            email: customer.email,
            name: customer.name,
            orderId: order.razorpayOrderId,
            otp
        });
        if (!emailResult.sent) {
            await Order.updateOne(
                { _id: order._id, codOtpHash: otpHash },
                { $unset: { codOtpHash: 1, codOtpExpiresAt: 1 } }
            );
            console.error("COD email OTP delivery failed:", emailResult.error || "Unknown email delivery error.");
            return res.status(502).json({
                success: false,
                pending: true,
                orderId: order.razorpayOrderId,
                error: "We couldn't send the verification email. Please try again or contact support."
            });
        }

        return res.status(200).json({
            success: true,
            pending: true,
            orderId: order.razorpayOrderId,
            expiresInSeconds: COD_OTP_TTL_MS / 1000,
            message: `A 6-digit verification code was sent to ${customer.email}.`,
            skippedCoupons,
            skippedCouponDetails,
            orderData: {
                id: order._id,
                orderId: order.razorpayOrderId,
                paymentMethod: "cod",
                paymentStatus: order.paymentStatus,
                orderStatus: order.orderStatus,
                amount: order.totalAmount,
                subtotal: order.subtotal,
                affiliateDiscount: order.affiliateDiscount,
                deliveryCharge: order.deliveryCharge,
                appliedCoupons: order.appliedCoupons,
                customer: order.customer,
                cart: order.items
            }
        });
    } catch (error) {
        if (reservedOffer) {
            try {
                await releaseRepeatOrderOffer({
                    code: order?.repeatOrderOfferCode || "",
                    email: order?.customer?.email || "",
                    razorpayOrderId: order?.razorpayOrderId || ""
                });
            } catch (releaseError) {
                console.error("COD order failed and its repeat-order offer could not be released:", releaseError.message);
            }
        }
        console.error("Send COD email OTP error:", error);
        return res.status(500).json({ error: error.message || "Could not send the COD email OTP." });
    }
};

export const verifyCodOtp = async (req, res) => {
    try {
        if (String(process.env.ENABLE_COD_CHECKOUT || "false").trim().toLowerCase() !== "true") {
            return res.status(403).json({ error: "Cash on Delivery is currently unavailable." });
        }
        const orderId = String(req.body.orderId || "").trim();
        const otp = String(req.body.otp || "").trim();
        if (!orderId || !/^\d{6}$/.test(otp)) {
            return res.status(400).json({ error: "Enter the 6-digit email OTP for your COD order." });
        }

        const order = await Order.findOne({
            razorpayOrderId: orderId,
            paymentMethod: "cod"
        }).select("+codOtpHash +codOtpExpiresAt");
        if (!order) return res.status(404).json({ error: "COD order not found." });
        if (order.orderStatus === "confirmed") {
            return res.status(200).json({
                success: true,
                orderId: order.razorpayOrderId,
                message: "Cash on Delivery order is already confirmed.",
                orderData: {
                    amount: order.totalAmount,
                    subtotal: order.subtotal,
                    affiliateDiscount: order.affiliateDiscount,
                    deliveryCharge: order.deliveryCharge,
                    customer: order.customer,
                    cart: order.items
                }
            });
        }
        if (order.orderStatus !== "pending_verification") {
            return res.status(409).json({ error: "This COD order can no longer be verified." });
        }
        if (!order.codOtpHash || !order.codOtpExpiresAt || order.codOtpExpiresAt <= new Date()) {
            await Order.updateOne({ _id: order._id }, { $unset: { codOtpHash: 1, codOtpExpiresAt: 1 } });
            return res.status(400).json({ error: "OTP has expired or is no longer active. Request a new OTP." });
        }
        if (order.codOtpAttempts >= 3) {
            return res.status(429).json({ error: "Three incorrect attempts used. Request a new OTP to continue." });
        }

        if (!isCodOtpHashMatch({
            orderId: order.razorpayOrderId,
            phone: order.customer.phone,
            otp,
            otpHash: order.codOtpHash
        })) {
            const attemptUpdate = await Order.updateOne(
                {
                    _id: order._id,
                    orderStatus: "pending_verification",
                    codOtpHash: order.codOtpHash,
                    codOtpExpiresAt: { $gt: new Date() },
                    codOtpAttempts: { $lt: 3 }
                },
                { $inc: { codOtpAttempts: 1 } }
            );
            if (!attemptUpdate.modifiedCount) {
                return res.status(409).json({ error: "OTP changed or expired. Request a new OTP." });
            }
            const updated = await Order.findById(order._id).select("codOtpAttempts").lean();
            if (updated?.codOtpAttempts >= 3) {
                await Order.updateOne(
                    { _id: order._id, codOtpAttempts: { $gte: 3 } },
                    { $unset: { codOtpHash: 1, codOtpExpiresAt: 1 } }
                );
                return res.status(429).json({ error: "Three incorrect attempts used. Request a new OTP to continue." });
            }
            return res.status(400).json({
                error: "Incorrect OTP. Please check the email message and try again.",
                attemptsRemaining: Math.max(0, 3 - Number(updated?.codOtpAttempts || 0))
            });
        }

        await reservePaidOrderStock(order.items);
        const savedOrder = await Order.findOneAndUpdate(
            {
                _id: order._id,
                orderStatus: "pending_verification",
                codOtpHash: order.codOtpHash,
                codOtpExpiresAt: { $gt: new Date() },
                codOtpAttempts: { $lt: 3 }
            },
            {
                $set: { orderStatus: "confirmed", inventoryTracked: inventoryTrackingEnabled() },
                $unset: { codOtpHash: 1, codOtpExpiresAt: 1 }
            },
            { new: true }
        );
        if (!savedOrder) {
            if (inventoryTrackingEnabled()) await restoreStock(order.items);
            return res.status(409).json({ error: "OTP has already been used or expired. Request a new OTP if the order is still pending." });
        }

        if (savedOrder.repeatOrderOfferCode) {
            try {
                const markedUsed = await markRepeatOrderOfferUsed({
                    code: savedOrder.repeatOrderOfferCode,
                    email: savedOrder.customer.email,
                    razorpayOrderId: savedOrder.razorpayOrderId,
                    redeemedOrderId: savedOrder._id
                });
                if (!markedUsed) console.error(`Repeat-order offer could not be marked used for COD order ${savedOrder.razorpayOrderId}.`);
            } catch (error) {
                console.error(`Repeat-order offer usage could not be saved for COD order ${savedOrder.razorpayOrderId}:`, error.message);
            }
        }

        const repeatOrderOffer = await issueOfferAfterOrder(savedOrder.customer, savedOrder);
        const codSideEffects = [sendOrderSideEffects(savedOrder, repeatOrderOffer)];
        if (getMetaCodPurchaseMode() === "placed") {
            codSideEffects.push(sendMetaCodPurchase(savedOrder, savedOrder.codMarketingAttribution));
        }
        await Promise.allSettled(codSideEffects);

        return res.status(200).json({
            success: true,
            orderId: savedOrder.razorpayOrderId,
            message: "Cash on Delivery order confirmed.",
            orderData: {
                id: savedOrder._id,
                orderId: savedOrder.razorpayOrderId,
                paymentMethod: "cod",
                paymentStatus: savedOrder.paymentStatus,
                orderStatus: savedOrder.orderStatus,
                amount: savedOrder.totalAmount,
                subtotal: savedOrder.subtotal,
                affiliateDiscount: savedOrder.affiliateDiscount,
                deliveryCharge: savedOrder.deliveryCharge,
                appliedCoupons: savedOrder.appliedCoupons,
                customer: savedOrder.customer,
                cart: savedOrder.items
            }
        });
    } catch (error) {
        console.error("Verify COD email OTP error:", error);
        return res.status(500).json({ error: error.message || "Could not verify the COD order OTP." });
    }
};

export const verifyPayment = async (req, res) => {
    try {
        const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;
        if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature || !process.env.RAZORPAY_KEY_SECRET) {
            return res.status(400).json({ status: "failure", message: "Missing payment verification parameters." });
        }

        const expectedSignature = crypto
            .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
            .update(`${razorpay_order_id}|${razorpay_payment_id}`)
            .digest("hex");

        if (expectedSignature !== razorpay_signature) {
            return res.status(400).json({ status: "failure", message: "Invalid payment signature." });
        }

        const result = await finalizeCapturedPayment({
            razorpayOrderId: razorpay_order_id,
            razorpayPaymentId: razorpay_payment_id
        });
        return res.status(200).json({
            status: "success",
            message: result.created ? "Payment verified and order saved." : "Payment was already verified.",
            orderData: buildOrderResponse(result.order)
        });
    } catch (error) {
        // A duplicate Razorpay callback can race; return the already-created order when possible.
        if (error?.code === 11000 && req.body?.razorpay_payment_id) {
            const existingOrder = await Order.findOne({ razorpayPaymentId: req.body.razorpay_payment_id });
            if (existingOrder) {
                return res.status(200).json({ status: "success", message: "Payment was already verified.", orderData: buildOrderResponse(existingOrder) });
            }
        }

        console.error("Payment verification error:", error);
        return res.status(500).json({ status: "failure", message: "Payment was verified but the order could not be saved. Contact support with your payment ID." });
    }
};

export const handleRazorpayWebhook = async (req, res) => {
    try {
        const signature = req.headers["x-razorpay-signature"];
        const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
        if (!signature || !webhookSecret || !Buffer.isBuffer(req.body)) {
            return res.status(400).json({ success: false, message: "Invalid webhook configuration or payload." });
        }

        const expected = crypto.createHmac("sha256", webhookSecret).update(req.body).digest("hex");
        const expectedBuffer = Buffer.from(expected, "utf8");
        const signatureBuffer = Buffer.from(String(signature), "utf8");
        if (expectedBuffer.length !== signatureBuffer.length || !crypto.timingSafeEqual(expectedBuffer, signatureBuffer)) {
            return res.status(400).json({ success: false, message: "Invalid webhook signature." });
        }

        const payload = JSON.parse(req.body.toString("utf8"));
        // Razorpay delivers an event-id header. The hash fallback preserves idempotency
        // if a proxy strips that header before it reaches this server.
        const eventId = req.headers["x-razorpay-event-id"]
            || payload?.event_id
            || crypto.createHash("sha256").update(req.body).digest("hex");

        let webhookEvent;
        try {
            webhookEvent = await WebhookEvent.create({
                eventId: String(eventId),
                event: payload.event || "unknown",
                status: "processing"
            });
        } catch (error) {
            if (error?.code !== 11000) throw error;
            webhookEvent = await WebhookEvent.findOne({ eventId: String(eventId) });
            if (webhookEvent?.status === "completed") {
                return res.status(200).json({ success: true, duplicate: true });
            }
            await WebhookEvent.updateOne(
                { _id: webhookEvent._id },
                { $set: { event: payload.event || "unknown", status: "processing", lastError: "" } }
            );
        }

        try {
            const payment = payload?.payload?.payment?.entity;
            if (payment?.id && payment?.order_id && payload.event === "payment.captured") {
                await finalizeCapturedPayment({
                    razorpayOrderId: payment.order_id,
                    razorpayPaymentId: payment.id
                });
            }
            await WebhookEvent.updateOne(
                { eventId: String(eventId) },
                { $set: { status: "completed", processedAt: new Date(), lastError: "" } }
            );
            return res.status(200).json({ success: true });
        } catch (error) {
            await WebhookEvent.updateOne(
                { eventId: String(eventId) },
                { $set: { status: "failed", lastError: String(error.message || "Webhook processing failed.").slice(0, 1000) } }
            );
            throw error;
        }
    } catch (error) {
        console.error("Razorpay webhook error:", error.message);
        return res.status(500).json({ success: false, message: "Webhook processing failed." });
    }
};

export const testConnection = async (req, res) => {
    const emailStatus = await verifyEmailConnection();
    res.json({
        message: "Backend connection is working.",
        email: emailStatus
    });
};
