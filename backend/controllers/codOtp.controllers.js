import crypto from "node:crypto";
import Order from "../models/order.models.js";
import CodOtp from "../models/codOtp.models.js";
import {
  calculateCheckoutTotals,
  evaluateCheckoutCoupons,
  getMetaCodPurchaseMode,
  isValidCustomer,
  normalizeCustomer,
  resolveCatalogItems,
  sendMetaCodPurchase,
  sendOrderSideEffects
} from "./payment.controllers.js";
import {
  generateSecureOtp,
  hashCodOtp,
  normalizeIndianWhatsAppPhone,
  sendWhatsAppCodOtp,
  verifyCodOtpHash
} from "../services/whatsappOtp.service.js";
import { escapeHtml, sendMail } from "../services/email.service.js";
import { inventoryTrackingEnabled } from "../config/inventory.js";

const getOtpExpiryMinutes = () => Math.max(1, Number.parseInt(process.env.OTP_EXPIRY_MINUTES || "5", 10) || 5);
const getOtpMaxAttempts = () => Math.max(1, Number.parseInt(process.env.OTP_MAX_ATTEMPTS || "3", 10) || 3);
const roundCurrency = (amount) => Number(Number(amount).toFixed(2));
const maskPhone = (phone91) => {
  const s = String(phone91 || "");
  return s.length >= 4 ? `+91 ******${s.slice(-4)}` : "+91 ******";
};

// POST /api/cod/send-otp
// Step 1: Order ko "pending_verification" me save karta hai (ya existing pending order par resend),
// Step 2: 6-digit secure OTP generate + SHA-256 HMAC hash karke DB me save karta hai,
// Step 3: Meta WhatsApp Cloud API (v20.0, cod_otp template) se OTP bhejta hai.
export const sendCodWhatsAppOtp = async (req, res) => {
  try {
    if (String(process.env.ENABLE_COD_CHECKOUT || "false").trim().toLowerCase() !== "true") {
      return res.status(403).json({ success: false, error: "Cash on Delivery is currently unavailable." });
    }

    const rawPhone = req.body?.phone || req.body?.customer?.phone;
    const waPhone = req.normalizedWhatsAppPhone || normalizeIndianWhatsAppPhone(rawPhone);
    if (!waPhone) {
      return res.status(400).json({
        success: false,
        error: "Enter a valid 10-digit Indian mobile number starting with 6-9."
      });
    }

    let targetOrder = null;
    let skippedCoupons = [];
    let skippedCouponDetails = [];

    if (req.body?.orderId) {
      // Resend OTP flow: existing pending_verification order fetch karo
      const requestedOrderId = String(req.body.orderId).trim();
      targetOrder = await Order.findOne({ razorpayOrderId: requestedOrderId, paymentMethod: "cod" });
      if (!targetOrder) {
        return res.status(404).json({ success: false, error: "Pending COD order not found." });
      }
      if (targetOrder.orderStatus !== "pending_verification") {
        return res.status(400).json({ success: false, error: "This COD order is already verified or no longer pending." });
      }
    } else {
      // New checkout flow: customer & cart validate karke order "pending_verification" me save karo
      const customer = normalizeCustomer(req.body?.customer || { email: req.body?.customerEmail });
      if (!isValidCustomer(customer)) {
        return res.status(400).json({
          success: false,
          error: "A valid name, email, 10-digit phone number, and valid Indian delivery address with 6-digit pincode are required."
        });
      }

      const items = await resolveCatalogItems(req.body?.cart);
      const subtotal = items.reduce((sum, item) => sum + item.lineTotal, 0);
      const couponEval = await evaluateCheckoutCoupons({
        body: req.body,
        subtotal,
        customerEmail: customer.email,
        userId: req.user?.id
      });
      skippedCoupons = couponEval.skippedCoupons;
      skippedCouponDetails = couponEval.skippedCouponDetails;

      const codFee = Math.max(0, Number(process.env.COD_FEE_INR || 0) || 0);
      const { affiliateDiscount, deliveryCharge, founderDeliveryCharge, totalAmount: baseTotal } = calculateCheckoutTotals({
        subtotal,
        discountPercent: couponEval.discountPercent,
        flatDiscount: couponEval.flatDiscount,
        founderHandDelivery: false
      });
      const totalAmount = roundCurrency(baseTotal + codFee);

      const maxCodInr = Number(process.env.COD_MAX_ORDER_INR || 0);
      if (maxCodInr > 0 && totalAmount > maxCodInr) {
        return res.status(400).json({
          success: false,
          error: `Cash on Delivery is available only for orders up to ₹${maxCodInr}. Please pay online via UPI or card.`
        });
      }

      const codOrderRef = `cod_${crypto.randomBytes(8).toString("hex")}`;
      const consent = req.body?.marketingConsent === true;
      targetOrder = await Order.create({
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
        appliedCoupons: couponEval.appliedCoupons,
        referral: {
          code: couponEval.referralCode,
          clickId: couponEval.clickId,
          discountPercent: couponEval.discountPercent
        },
        totalAmount,
        inventoryTracked: inventoryTrackingEnabled(),
        currency: "INR",
        paymentStatus: "cod_pending",
        orderStatus: "pending_verification",
        codMarketingAttribution: {
          consent,
          fbp: consent ? String(req.body?.fbp || "").slice(0, 512) : "",
          fbc: consent ? String(req.body?.fbc || "").slice(0, 512) : "",
          clientIp: consent ? String(req.ip || "").slice(0, 128) : "",
          clientUserAgent: consent ? String(req.get?.("user-agent") || "").slice(0, 1000) : "",
          eventSourceUrl: "https://www.aloraradiance.com/cart"
        }
      });
    }

    const orderId = targetOrder.razorpayOrderId;
    const otp = generateSecureOtp();
    const otpHash = hashCodOtp({ orderId, phone: waPhone, otp });
    const expiryMinutes = getOtpExpiryMinutes();
    const expiresAt = new Date(Date.now() + expiryMinutes * 60 * 1000);

    // Purana OTP replace karo aur naya hashed OTP save karo (plain OTP kabhi save nahi hota)
    await CodOtp.deleteMany({ order_id: orderId });
    await CodOtp.create({
      order_id: orderId,
      phone: waPhone,
      otp_hash: otpHash,
      expires_at: expiresAt,
      attempts: 0,
      created_at: new Date()
    });

    // WhatsApp + Email dono par same OTP bhejo (parallel, non-blocking between channels)
    const customerEmail = String(targetOrder.customer?.email || "").trim().toLowerCase();
    const customerName = String(targetOrder.customer?.name || "Customer").trim();
    const orderTotal = Number(targetOrder.totalAmount || 0).toFixed(2);

    const [waResult, emailResult] = await Promise.allSettled([
      sendWhatsAppCodOtp({ phone: waPhone, otp }),
      customerEmail
        ? sendMail({
            to: customerEmail,
            subject: "Alora Radiance — Your COD Order Verification OTP",
            html: `
              <div style="font-family: Arial, sans-serif; color: #16233A; max-width: 520px; margin: 0 auto; padding: 24px; border: 1px solid #ECE6D9; border-radius: 12px;">
                <h2 style="margin: 0 0 12px; color: #16233A;">Verify Your Cash on Delivery Order</h2>
                <p style="margin: 0 0 14px;">Hi ${escapeHtml(customerName)},</p>
                <p style="margin: 0 0 16px;">Use the 6-digit verification code below to confirm your Cash on Delivery order (<strong>${escapeHtml(orderId)}</strong>) of <strong>₹${orderTotal}</strong>:</p>
                <div style="background: #FBF0D9; color: #16233A; font-size: 28px; font-weight: 700; letter-spacing: 6px; text-align: center; padding: 14px 18px; border-radius: 10px; margin-bottom: 16px;">
                  ${otp}
                </div>
                <p style="margin: 0 0 8px; font-size: 13px; color: #6B6F78;">This code is valid for ${expiryMinutes} minutes. If you did not request this order, please ignore this email.</p>
                <p style="margin: 16px 0 0; font-size: 13px; color: #6B6F78;">— Alora Radiance</p>
              </div>
            `
          })
        : Promise.resolve({ sent: false })
    ]);

    const waSent = waResult.status === "fulfilled" && waResult.value?.sent === true;
    const emailSent = emailResult.status === "fulfilled" && emailResult.value?.sent === true;
    const waError = waResult.status === "rejected" ? (waResult.reason?.message || "WhatsApp delivery failed") : null;

    if (waError) {
      console.warn("COD WhatsApp OTP failed (orderId=%s): %s", orderId, waError);
    }

    if (!waSent && !emailSent) {
      return res.status(502).json({
        success: false,
        orderId,
        orderStatus: "pending_verification",
        waError,
        error: waError || "Could not send OTP to WhatsApp or Email. Your order is pending verification; please try again."
      });
    }

    const channels = [waSent ? `WhatsApp (${maskPhone(waPhone)})` : "", emailSent ? `Email (${customerEmail})` : ""].filter(Boolean);

    return res.status(200).json({
      success: true,
      orderId,
      orderStatus: "pending_verification",
      phone: maskPhone(waPhone),
      waSent,
      emailSent,
      ...(waError ? { waError } : {}),
      expiresInSeconds: expiryMinutes * 60,
      skippedCoupons,
      skippedCouponDetails,
      message: `A 6-digit verification OTP has been sent to ${channels.join(" and ")}.`
    });
  } catch (error) {
    console.error("COD send-otp error:", error.message);
    return res.status(400).json({
      success: false,
      error: error.message || "Could not initiate Cash on Delivery verification."
    });
  }
};

// POST /api/cod/verify-otp
// Sahi OTP par order "confirmed" hota hai aur OTP record DB se delete hota hai.
// Max 3 wrong attempts ke baad OTP block ho jata hai aur naya OTP maangna padta hai.
export const verifyCodWhatsAppOtp = async (req, res) => {
  try {
    const orderId = String(req.body?.orderId || "").trim();
    const otp = String(req.body?.otp || "").trim();

    if (!orderId) {
      return res.status(400).json({ success: false, error: "Order ID is required." });
    }
    if (!/^\d{6}$/.test(otp)) {
      return res.status(400).json({ success: false, error: "Please enter the 6-digit OTP sent to your WhatsApp." });
    }

    const order = await Order.findOne({ razorpayOrderId: orderId, paymentMethod: "cod" });
    if (!order) {
      return res.status(404).json({ success: false, error: "COD order not found." });
    }
    if (order.orderStatus === "confirmed") {
      return res.status(200).json({
        success: true,
        orderId: order.razorpayOrderId,
        message: "COD order is already confirmed.",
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
          customer: order.customer,
          cart: order.items
        }
      });
    }
    if (order.orderStatus !== "pending_verification") {
      return res.status(400).json({ success: false, error: "This order cannot be verified in its current status." });
    }

    const otpRecord = await CodOtp.findOne({ order_id: orderId });
    if (!otpRecord) {
      return res.status(400).json({
        success: false,
        error: "No active OTP found. Please request a new OTP."
      });
    }

    if (new Date(otpRecord.expires_at).getTime() < Date.now()) {
      await CodOtp.deleteMany({ order_id: orderId });
      return res.status(400).json({
        success: false,
        expired: true,
        error: "Your OTP has expired (5 minutes limit). Please request a new OTP."
      });
    }

    const maxAttempts = getOtpMaxAttempts();
    if (otpRecord.attempts >= maxAttempts) {
      await CodOtp.deleteMany({ order_id: orderId });
      return res.status(429).json({
        success: false,
        blocked: true,
        error: `Maximum ${maxAttempts} wrong attempts reached. Please request a new OTP.`
      });
    }

    const isValid = verifyCodOtpHash({
      orderId,
      phone: otpRecord.phone,
      otp,
      expectedHash: otpRecord.otp_hash
    });

    if (!isValid) {
      const nextAttempts = otpRecord.attempts + 1;
      if (nextAttempts >= maxAttempts) {
        await CodOtp.deleteMany({ order_id: orderId });
        return res.status(429).json({
          success: false,
          blocked: true,
          attemptsRemaining: 0,
          error: `Incorrect OTP. Maximum ${maxAttempts} attempts reached — please request a new OTP.`
        });
      }
      await CodOtp.updateOne({ _id: otpRecord._id }, { $set: { attempts: nextAttempts } });
      const remaining = maxAttempts - nextAttempts;
      return res.status(400).json({
        success: false,
        attemptsRemaining: remaining,
        error: `Incorrect OTP. ${remaining} attempt${remaining === 1 ? "" : "s"} remaining.`
      });
    }

    // OTP sahi hai: Order ko "confirmed" mark karo aur OTP record delete karo
    const confirmedOrder = await Order.findByIdAndUpdate(
      order._id,
      { $set: { orderStatus: "confirmed", paymentStatus: "cod_pending" } },
      { returnDocument: "after" }
    );
    await CodOtp.deleteMany({ order_id: orderId });

    const sideEffects = [sendOrderSideEffects(confirmedOrder)];
    if (getMetaCodPurchaseMode() === "placed") {
      sideEffects.push(sendMetaCodPurchase(confirmedOrder, confirmedOrder.codMarketingAttribution));
    }
    await Promise.allSettled(sideEffects);

    return res.status(200).json({
      success: true,
      orderId: confirmedOrder.razorpayOrderId,
      message: "Cash on Delivery order confirmed.",
      orderData: {
        id: confirmedOrder._id,
        orderId: confirmedOrder.razorpayOrderId,
        paymentMethod: "cod",
        paymentStatus: confirmedOrder.paymentStatus,
        orderStatus: confirmedOrder.orderStatus,
        amount: confirmedOrder.totalAmount,
        subtotal: confirmedOrder.subtotal,
        affiliateDiscount: confirmedOrder.affiliateDiscount,
        deliveryCharge: confirmedOrder.deliveryCharge,
        appliedCoupons: confirmedOrder.appliedCoupons,
        customer: confirmedOrder.customer,
        cart: confirmedOrder.items
      }
    });
  } catch (error) {
    console.error("COD verify-otp error:", error.message);
    return res.status(400).json({
      success: false,
      error: error.message || "Could not verify COD OTP."
    });
  }
};
