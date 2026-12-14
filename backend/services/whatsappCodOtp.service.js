import crypto from "node:crypto";
import CodOtpRateLimit from "../models/codOtpRateLimit.models.js";

export const COD_OTP_TTL_MS = 5 * 60 * 1000;
const RATE_WINDOW_MS = 10 * 60 * 1000;
const MAX_REQUESTS_PER_WINDOW = 3;

const getOtpSecret = () => String(process.env.OTP_SECRET || "").trim();

export const normalizeIndianPhone = (value) => {
  const digits = String(value || "").replace(/\D/g, "");
  const nationalNumber = digits.startsWith("91") && digits.length === 12
    ? digits.slice(2)
    : digits.startsWith("0") && digits.length === 11
      ? digits.slice(1)
      : digits;

  if (!/^[6-9]\d{9}$/.test(nationalNumber)) return "";
  return `91${nationalNumber}`;
};

const hmac = (value) => {
  const secret = getOtpSecret();
  if (!secret) throw new Error("OTP_SECRET is not configured.");
  return crypto.createHmac("sha256", secret).update(value).digest("hex");
};

export const hashCodOtp = ({ orderId, phone, otp }) => hmac(`${orderId}:${phone}:${otp}`);

export const isCodOtpHashMatch = ({ orderId, phone, otp, otpHash }) => {
  if (!/^\d{6}$/.test(String(otp || "")) || !/^[a-f\d]{64}$/i.test(String(otpHash || ""))) {
    return false;
  }
  const candidate = Buffer.from(hashCodOtp({ orderId, phone, otp }), "hex");
  const stored = Buffer.from(otpHash, "hex");
  return candidate.length === stored.length && crypto.timingSafeEqual(candidate, stored);
};

export const hashCodOtpPhone = (phone) => hmac(`rate-limit:${phone}`);

export const consumeCodOtpRateLimit = async (phone) => {
  const phoneHash = hashCodOtpPhone(phone);
  const now = new Date();
  const windowFloor = new Date(now.getTime() - RATE_WINDOW_MS);

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const recentRequests = {
        $filter: {
          input: { $ifNull: ["$requestTimes", []] },
          as: "requestTime",
          cond: { $gt: ["$$requestTime", windowFloor] }
        }
      };
      const updated = await CodOtpRateLimit.findOneAndUpdate(
        { phoneHash },
        [{
          $set: {
            phoneHash: { $ifNull: ["$phoneHash", phoneHash] },
            requestTimes: {
              $let: {
                vars: { recent: recentRequests },
                in: {
                  $cond: [
                    { $lt: [{ $size: "$$recent" }, MAX_REQUESTS_PER_WINDOW] },
                    { $concatArrays: ["$$recent", [now]] },
                    "$$recent"
                  ]
                }
              }
            },
            lastRequestAccepted: {
              $let: {
                vars: { recent: recentRequests },
                in: { $lt: [{ $size: "$$recent" }, MAX_REQUESTS_PER_WINDOW] }
              }
            }
          }
        }],
        { new: true, upsert: true, updatePipeline: true }
      ).lean();
      if (updated.lastRequestAccepted) return { allowed: true };

      const firstRequest = updated.requestTimes[0];
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil(
          (new Date(firstRequest).getTime() + RATE_WINDOW_MS - now.getTime()) / 1000
        ))
      };
    } catch (error) {
      if (error?.code !== 11000 || attempt === 2) throw error;
    }
  }

  throw new Error("Could not apply the OTP request limit. Please try again.");
};

export const sendWhatsAppCodOtp = async ({ phone, otp }) => {
  const accessToken = String(process.env.WHATSAPP_ACCESS_TOKEN || process.env.ACCESS_TOKEN || "").trim();
  const phoneNumberId = String(process.env.WHATSAPP_PHONE_NUMBER_ID || process.env.PHONE_NUMBER_ID || "").trim();
  if (!accessToken || !phoneNumberId) {
    throw new Error("WhatsApp Business API is not configured. Please contact support.");
  }

  const apiVersion = String(process.env.WHATSAPP_API_VERSION || "v25.0").trim();
  const languageCode = String(process.env.WHATSAPP_TEMPLATE_LANGUAGE || "en_US").trim();
  const response = await fetch(`https://graph.facebook.com/${apiVersion}/${encodeURIComponent(phoneNumberId)}/messages`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: phone,
      type: "template",
      template: {
        name: "cod_otp",
        language: { code: languageCode },
        components: [{
          type: "body",
          parameters: [{ type: "text", text: otp }]
        }]
      }
    }),
    signal: AbortSignal.timeout(10000)
  });

  let result = {};
  try {
    result = await response.json();
  } catch {
    result = {};
  }
  if (!response.ok) {
    const detail = String(result?.error?.message || "").trim();
    throw new Error(detail
      ? `WhatsApp could not send the OTP: ${detail}`
      : `WhatsApp could not send the OTP (HTTP ${response.status}).`);
  }
  return result;
};
