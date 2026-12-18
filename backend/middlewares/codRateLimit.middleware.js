import { createRateLimiter } from "./security.middleware.js";
import { normalizeIndianWhatsAppPhone } from "../services/whatsappOtp.service.js";

const PHONE_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
const MAX_OTPS_PER_PHONE = 3;
const phoneBuckets = new Map();

// IP-based rate limiter: ek IP se 10 minute me max 10 OTP requests
export const codIpRateLimiter = createRateLimiter({
  windowMs: PHONE_WINDOW_MS,
  max: 10,
  message: "Too many OTP requests from this IP. Please wait 10 minutes and try again."
});

// Verify endpoint ke liye IP rate limiter
export const codVerifyRateLimiter = createRateLimiter({
  windowMs: PHONE_WINDOW_MS,
  max: 20,
  message: "Too many verification attempts. Please wait a few minutes."
});

// Phone-number rate limiter: ek phone number se 10 minute me max 3 OTPs
export const codPhoneRateLimiter = (req, res, next) => {
  const rawPhone = req.body?.phone || req.body?.customer?.phone;
  const normalizedPhone = normalizeIndianWhatsAppPhone(rawPhone);
  if (!normalizedPhone) {
    return res.status(400).json({
      success: false,
      error: "Enter a valid 10-digit Indian mobile number starting with 6-9."
    });
  }

  const now = Date.now();
  const timestamps = (phoneBuckets.get(normalizedPhone) || []).filter((ts) => now - ts < PHONE_WINDOW_MS);

  if (timestamps.length >= MAX_OTPS_PER_PHONE) {
    const oldest = timestamps[0];
    const retryAfterSeconds = Math.max(1, Math.ceil((PHONE_WINDOW_MS - (now - oldest)) / 1000));
    res.setHeader("Retry-After", String(retryAfterSeconds));
    return res.status(429).json({
      success: false,
      retryAfterSeconds,
      error: "Maximum 3 OTP requests allowed in 10 minutes for this mobile number. Please wait before trying again."
    });
  }

  timestamps.push(now);
  phoneBuckets.set(normalizedPhone, timestamps);
  req.normalizedWhatsAppPhone = normalizedPhone;
  next();
};
