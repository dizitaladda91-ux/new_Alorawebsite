import nodemailer from "nodemailer";
import { sendWhatsAppOrderMessage } from "./whatsappOtp.service.js";

// A single shared transporter, created lazily and cached, instead of building
// a new one on every email send. Reused by order-confirmation and shipping emails.
let cachedTransporter = null;

const getTransporter = () => {
    const senderEmail = String(process.env.EMAIL_USER || "").trim();
    const smtpHost = String(process.env.SMTP_HOST || "").trim();
    const senderPassword = smtpHost
        ? String(process.env.EMAIL_PASS || "").trim()
        : String(process.env.EMAIL_PASS || "").replace(/\s+/g, "").trim();
    if (!senderEmail || !senderPassword) {
        console.warn("❌ Email config missing - EMAIL_USER:", senderEmail ? "✓" : "✗", "EMAIL_PASS:", senderPassword ? "✓" : "✗");
        return null;
    }

    if (!cachedTransporter) {
        if (smtpHost) {
            const port = Number.parseInt(process.env.SMTP_PORT || "587", 10) || 587;
            const secure = String(process.env.SMTP_SECURE || (port === 465 ? "true" : "false")).trim().toLowerCase() === "true";
            cachedTransporter = nodemailer.createTransport({
                host: smtpHost,
                port,
                secure,
                auth: { user: senderEmail, pass: senderPassword }
            });
            console.log("✓ Custom SMTP transporter initialized for:", smtpHost);
        } else {
            cachedTransporter = nodemailer.createTransport({
                service: "gmail",
                auth: { user: senderEmail, pass: senderPassword }
            });
            console.log("✓ Email transporter initialized for:", senderEmail);
        }
    }
    return cachedTransporter;
};

const htmlToPlainText = (html) => String(html || "")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|h1|h2|h3|li|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;/gi, "'")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

export const escapeHtml = (value) => String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\"/g, "&quot;")
    .replace(/'/g, "&#039;");

// Generic send used by every email in the app. Never throws — a failed email
// must never undo a successfully saved order or a successful status update.
export const sendMail = async (mailOptions) => {
    const transporter = getTransporter();
    if (!transporter) {
        console.warn("⚠️ Email skipped: EMAIL_USER or EMAIL_PASS is not configured.");
        return { sent: false, error: "EMAIL_USER or EMAIL_PASS is not configured." };
    }
    try {
        const smtpHost = String(process.env.SMTP_HOST || "").trim();
        const fromAddress = String(
            process.env.EMAIL_FROM || (smtpHost ? "no-reply@aloraradiance.com" : process.env.EMAIL_USER) || ""
        ).trim();
        const replyToAddress = String(process.env.EMAIL_REPLY_TO || "info@aloraradiance.com").trim();
        const plainText = mailOptions.text || (mailOptions.html ? htmlToPlainText(mailOptions.html) : undefined);

        const info = await transporter.sendMail({
            from: `"Alora Radiance" <${fromAddress}>`,
            ...(replyToAddress ? { replyTo: replyToAddress } : {}),
            ...(plainText ? { text: plainText } : {}),
            ...mailOptions
        });
        console.log("✅ Email sent successfully:", {
            to: mailOptions.to,
            subject: mailOptions.subject?.substring(0, 50),
            messageId: info.messageId
        });
        return { sent: true, messageId: info.messageId };
    } catch (error) {
        console.error("❌ Email send failed:", {
            to: mailOptions.to,
            subject: mailOptions.subject?.substring(0, 50),
            error: error.message,
            code: error.code
        });
        return { sent: false, error: error.message, code: error.code };
    }
};

export const buildCodVerificationEmailOptions = ({ email, name, orderId, otp }) => ({
    to: email,
    subject: `Your Alora Radiance order OTP: ${otp}`,
    text: `Hi ${name || "Customer"},\n\nYour Alora Radiance order OTP is: ${otp}\nOrder ID: ${orderId}\nValid for 5 minutes.\n\nIf you did not place this order, please ignore this email.\n\nAlora Radiance`,
    html: `<div style="font-family:Arial,sans-serif;color:#16233A;font-size:15px;line-height:1.6;"><p>Hi ${escapeHtml(name || "Customer")},</p><p>Your Alora Radiance order OTP is: <strong style="font-size:20px;letter-spacing:3px;">${escapeHtml(otp)}</strong></p><p>Order ID: <strong>${escapeHtml(orderId)}</strong><br>Valid for 5 minutes.</p><p style="color:#555;font-size:13px;">If you did not place this order, please ignore this email.</p><p style="color:#555;font-size:13px;">Alora Radiance</p></div>`
});

export const sendCodVerificationEmail = (details) => sendMail(buildCodVerificationEmailOptions(details));

export const verifyEmailConnection = async () => {
    const transporter = getTransporter();
    if (!transporter) {
        return { configured: false, connected: false, error: "EMAIL_USER or EMAIL_PASS is not configured." };
    }
    try {
        await transporter.verify();
        return { configured: true, connected: true };
    } catch (error) {
        return {
            configured: true,
            connected: false,
            code: error.code || null,
            error: error.code === "EAUTH"
                ? "Gmail rejected EMAIL_USER/EMAIL_PASS. Use a valid Gmail App Password."
                : error.message
        };
    }
};

// Shipping/tracking email, sent once when an order transitions into "shipped".
export const sendShippingEmail = async (order) => {
    const { customer, trackingNumber, courierLink, razorpayOrderId } = order;
    if (!customer?.email) return;

    const trackingLine = trackingNumber
        ? `Tracking Number: ${trackingNumber}`
        : "Your courier partner will share tracking details shortly.";
    const linkHtml = courierLink
        ? `<p><a href="${escapeHtml(courierLink)}" style="color:#205D96;font-weight:600;">Track your shipment</a></p>`
        : "";
    const linkText = courierLink ? `Track your shipment: ${courierLink}` : "";

    const trackPageUrl = `https://www.aloraradiance.com/track-order?orderId=${encodeURIComponent(razorpayOrderId)}`;

    await Promise.allSettled([
        sendMail({
            to: customer.email,
            subject: `Your order has shipped — ${razorpayOrderId}`,
            text: `Hi ${customer.name},\n\nGreat news — your Alora Radiance order is on its way!\n\nOrder ID: ${razorpayOrderId}\n${trackingLine}\n${linkText}\nTrack on Alora Radiance: ${trackPageUrl}\n\nDelivery address: ${customer.address}`,
            html: `
            <div style="font-family:Arial,sans-serif;color:#16233A;background-color:#F3EDE0;line-height:1.5;padding:20px">
                <h2 style="margin-top:0;padding:14px;background-color:#16233A;color:#F3EDE0">Your order is on its way</h2>
                <p>Hi ${escapeHtml(customer.name)},</p>
                <p>Great news — your Alora Radiance order has shipped.</p>
                <p><strong>Order ID:</strong> ${escapeHtml(razorpayOrderId)}<br>
                <strong>${escapeHtml(trackingLine)}</strong></p>
                ${linkHtml}
                <p><a href="${trackPageUrl}" style="color:#1F4E8C;font-weight:600;">Track your order on Alora Radiance</a></p>
                <p><strong>Delivery address:</strong><br>${escapeHtml(customer.address).replace(/\n/g, "<br>")}</p>
            </div>
        `
        }),
        sendWhatsAppOrderMessage({
            phone: customer.phone,
            text: `Hi ${customer.name}, your Alora Radiance order (${razorpayOrderId}) has shipped! ${trackingLine} ${linkText} Track here: ${trackPageUrl}`
        })
    ]);
};

const STATUS_EMAIL_META = {
    paid: {
        subject: "Order Confirmed",
        heading: "Order Confirmed",
        message: "Your payment is confirmed and we are getting your order ready."
    },
    cod_pending: {
        subject: "COD Order Confirmed",
        heading: "Cash on Delivery Order Confirmed",
        message: "Your Cash on Delivery order is confirmed and queued for processing."
    },
    confirmed: {
        subject: "COD Order Confirmed",
        heading: "Cash on Delivery Order Confirmed",
        message: "Your Cash on Delivery order is confirmed and queued for processing."
    },
    pending_verification: {
        subject: "COD Order Confirmation Pending",
        heading: "Cash on Delivery Confirmation Pending",
        message: "Your Cash on Delivery order is awaiting confirmation."
    },
    processing: {
        subject: "Your Order is Being Processed",
        heading: "Your Order is Being Processed",
        message: "We are preparing and quality-checking your skincare items for dispatch."
    },
    packed: {
        subject: "Your Order Has Been Packed",
        heading: "Your Order is Packed & Ready for Dispatch",
        message: "Your items have been securely packed and will be handed over to our courier partner soon."
    },
    delivered: {
        subject: "Your Order Has Been Delivered",
        heading: "Order Delivered",
        message: "Your Alora Radiance order has been delivered. Thank you for shopping with us!"
    },
    cancelled: {
        subject: "Your Order Has Been Cancelled",
        heading: "Order Cancelled",
        message: "Your order has been cancelled. Contact info@aloraradiance.com if you need any help."
    },
    refunded: {
        subject: "Order Refund Update",
        heading: "Order Refund Initiated",
        message: "A refund has been initiated for your order."
    }
};

export const sendOrderStatusEmail = async (order) => {
    const { customer, orderStatus, razorpayOrderId, paymentMethod, totalAmount } = order || {};
    if (!customer?.email || !orderStatus) return;

    const meta = STATUS_EMAIL_META[orderStatus] || {
        subject: `Order Status Update (${orderStatus})`,
        heading: `Order Status: ${orderStatus}`,
        message: `Your order status has been updated to "${orderStatus}".`
    };
    const trackPageUrl = `https://www.aloraradiance.com/track-order?orderId=${encodeURIComponent(razorpayOrderId)}`;
    const amountLabel = paymentMethod === "cod" ? "Amount payable on delivery" : "Total amount";
    const formattedTotal = `₹${Number(totalAmount || 0).toFixed(2)}`;

    await Promise.allSettled([
        sendMail({
            to: customer.email,
            subject: `${meta.subject} — ${razorpayOrderId}`,
            text: `Hi ${customer.name},\n\n${meta.message}\n\nOrder ID: ${razorpayOrderId}\nCurrent Status: ${orderStatus}\n${amountLabel}: ${formattedTotal}\nTrack your order: ${trackPageUrl}\n\nThank you,\nAlora Radiance`,
            html: `
            <div style="font-family:Arial,sans-serif;color:#16233A;background-color:#F3EDE0;line-height:1.5;padding:20px">
                <h2 style="margin-top:0;padding:14px;background-color:#16233A;color:#F3EDE0">${escapeHtml(meta.heading)}</h2>
                <p>Hi ${escapeHtml(customer.name)},</p>
                <p>${escapeHtml(meta.message)}</p>
                <p>
                    <strong>Order ID:</strong> ${escapeHtml(razorpayOrderId)}<br>
                    <strong>Current Status:</strong> ${escapeHtml(orderStatus.toUpperCase())}<br>
                    <strong>${amountLabel}:</strong> ${formattedTotal}
                </p>
                <p><a href="${trackPageUrl}" style="display:inline-block;padding:10px 16px;background-color:#1F4E8C;color:#FFFFFF;text-decoration:none;border-radius:6px;font-weight:600;">Track Order Progress</a></p>
                <p style="font-size:12px;color:#6B6F78;">Need help? Reply or write to <a href="mailto:info@aloraradiance.com">info@aloraradiance.com</a>.</p>
            </div>
        `
        }),
        sendWhatsAppOrderMessage({
            phone: customer.phone,
            text: `Hi ${customer.name}, ${meta.heading} (${razorpayOrderId}). ${meta.message} Current Status: ${orderStatus.toUpperCase()}. Track: ${trackPageUrl}`
        })
    ]);
};
