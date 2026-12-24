import crypto from "node:crypto";

// Indian mobile number ko normalize karke 91XXXXXXXXXX format me convert karta hai (bina + ke)
export const normalizeIndianWhatsAppPhone = (rawPhone) => {
  let digits = String(rawPhone || "").replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) {
    digits = digits.slice(2);
  } else if (digits.length === 11 && digits.startsWith("0")) {
    digits = digits.slice(1);
  }
  // Sirf valid 10-digit Indian number jo 6-9 se shuru ho
  if (!/^[6-9]\d{9}$/.test(digits)) {
    return null;
  }
  return `91${digits}`;
};

// 6-digit secure random OTP crypto.randomInt se (Math.random kabhi use nahi karte)
export const generateSecureOtp = () => String(crypto.randomInt(100000, 1000000));

const getOtpSecret = () => {
  const secret = String(process.env.OTP_SECRET || process.env.JWT_SECRET || "").trim();
  if (!secret && process.env.NODE_ENV === "test") return "alora_test_otp_secret";
  if (!secret) throw new Error("OTP_SECRET .env me configured nahi hai.");
  return secret;
};

// OTP ko order_id + phone + OTP_SECRET ke saath SHA-256 HMAC se hash karta hai
export const hashCodOtp = ({ orderId, phone, otp }) => {
  const secret = getOtpSecret();
  return crypto
    .createHmac("sha256", secret)
    .update(`${String(orderId).trim()}:${String(phone).trim()}:${String(otp).trim()}`)
    .digest("hex");
};

// Timing-safe hash comparison taaki timing attacks na ho sakein
export const verifyCodOtpHash = ({ orderId, phone, otp, expectedHash }) => {
  if (!/^\d{6}$/.test(String(otp || "").trim())) return false;
  const candidateHash = hashCodOtp({ orderId, phone, otp });
  const a = Buffer.from(candidateHash, "hex");
  const b = Buffer.from(String(expectedHash || ""), "hex");
  return a.length === b.length && a.length > 0 && crypto.timingSafeEqual(a, b);
};

// Meta WhatsApp Business Cloud API (v20.0) se authentication template (cod_otp) bhejta hai
export const sendWhatsAppCodOtp = async ({ phone, otp }) => {
  const waToken = String(process.env.WA_TOKEN || "").trim();
  const phoneNumberId = String(process.env.PHONE_NUMBER_ID || "").trim();
  const templateName = String(process.env.WA_TEMPLATE_NAME || "cod_otp").trim();
  const templateLang = String(process.env.WA_TEMPLATE_LANG || "en").trim();
  const apiVersion = String(process.env.WA_API_VERSION || "v20.0").trim();

  if (!waToken || !phoneNumberId) {
    throw new Error("WhatsApp API credentials (WA_TOKEN / PHONE_NUMBER_ID) .env me configured nahi hain.");
  }

  const endpoint = `https://graph.facebook.com/${encodeURIComponent(apiVersion)}/${encodeURIComponent(phoneNumberId)}/messages`;

  const postTemplate = async (langCode, includeButton) => {
    const components = [
      {
        type: "body",
        parameters: [{ type: "text", text: String(otp) }]
      }
    ];
    if (includeButton) {
      components.push({
        type: "button",
        sub_type: "url",
        index: "0",
        parameters: [{ type: "text", text: String(otp) }]
      });
    }

    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${waToken}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: phone, // Format: 919876543210 (bina + ke)
        type: "template",
        template: {
          name: templateName,
          language: { code: langCode },
          components
        }
      }),
      signal: AbortSignal.timeout(8000)
    });

    if (response.ok) return { ok: true };

    let errCode = null;
    let errMsg = `WhatsApp OTP send failed (HTTP ${response.status}).`;
    try {
      const errBody = await response.json();
      errCode = errBody?.error?.code || null;
      if (errBody?.error?.message) {
        errMsg = `WhatsApp delivery failed${errCode ? ` (#${errCode})` : ""}: ${errBody.error.message}`;
      }
    } catch (_) {}
    return { ok: false, status: response.status, errCode, errMsg };
  };

  // Attempt 1: configured language + body + copy-code url button
  let attempt = await postTemplate(templateLang, true);
  // Attempt 2: agar button component parameter mismatch ho (#132000/#132012/#131009), toh body-only retry karo
  if (!attempt.ok && [132000, 132012, 131009].includes(Number(attempt.errCode))) {
    attempt = await postTemplate(templateLang, false);
  }
  // Attempt 3: agar translation (#132001) fail ho aur lang "en" thi, toh "en_US" try karo
  if (!attempt.ok && Number(attempt.errCode) === 132001 && templateLang === "en") {
    attempt = await postTemplate("en_US", true);
    if (!attempt.ok && [132000, 132012, 131009].includes(Number(attempt.errCode))) {
      attempt = await postTemplate("en_US", false);
    }
  }

  if (!attempt.ok) {
    // Token ya OTP kabhi log me print nahi karte
    console.warn("WhatsApp template error:", attempt.errMsg);
    throw new Error(attempt.errMsg);
  }

  return { sent: true };
};

// Best-effort WhatsApp order/status notification (never blocks order or email flow)
export const sendWhatsAppOrderMessage = async ({ phone, text }) => {
  const waToken = String(process.env.WA_TOKEN || "").trim();
  const phoneNumberId = String(process.env.PHONE_NUMBER_ID || "").trim();
  const apiVersion = String(process.env.WA_API_VERSION || "v20.0").trim();
  const waPhone = normalizeIndianWhatsAppPhone(phone);

  if (!waToken || !phoneNumberId || !waPhone || !text || typeof fetch !== "function") {
    return { sent: false, skipped: true };
  }

  try {
    const endpoint = `https://graph.facebook.com/${encodeURIComponent(apiVersion)}/${encodeURIComponent(phoneNumberId)}/messages`;
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${waToken}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: waPhone,
        type: "text",
        text: { body: String(text).slice(0, 1024) }
      }),
      signal: AbortSignal.timeout(5000)
    });
    if (!response.ok) {
      return { sent: false, status: response.status };
    }
    return { sent: true };
  } catch (err) {
    return { sent: false, error: err.message };
  }
};
