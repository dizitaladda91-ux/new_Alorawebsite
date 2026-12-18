import express from "express";
import { sendCodWhatsAppOtp, verifyCodWhatsAppOtp } from "../controllers/codOtp.controllers.js";
import { optionalAuth } from "../middlewares/auth.middleware.js";
import { codIpRateLimiter, codPhoneRateLimiter, codVerifyRateLimiter } from "../middlewares/codRateLimit.middleware.js";

const router = express.Router();

// POST /api/cod/send-otp — IP + Phone rate limited
router.post("/send-otp", codIpRateLimiter, optionalAuth, codPhoneRateLimiter, sendCodWhatsAppOtp);

// POST /api/cod/verify-otp — Verify OTP & confirm COD order
router.post("/verify-otp", codVerifyRateLimiter, optionalAuth, verifyCodWhatsAppOtp);

export default router;
