import express from "express";
import { createOrder, handleRazorpayWebhook, sendCodOtp, validateRepeatOrderOffer, verifyCodOtp, verifyPayment, testConnection } from "../controllers/payment.controllers.js";
import { optionalAuth } from "../middlewares/auth.middleware.js";
import { createRateLimiter } from "../middlewares/security.middleware.js";

const router = express.Router();

const codLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: "Too many Cash on Delivery attempts. Please wait a few minutes before trying again."
});

const offerValidationLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: "Too many offer validation attempts. Please wait a few minutes before trying again."
});

// 1. Razorpay & COD Order Creation Routes
router.post("/create-order", optionalAuth, createOrder);
router.post("/validate-repeat-order-offer", offerValidationLimiter, validateRepeatOrderOffer);
router.post("/send-otp", codLimiter, optionalAuth, sendCodOtp);
router.post("/verify-otp", codLimiter, verifyCodOtp);

// 2. Razorpay Signature Verification & Webhook Routes
router.post("/verify-payment", verifyPayment);
router.post("/webhook", handleRazorpayWebhook);
router.get("/webhook", (req, res) => res.status(200).json({ success: true, message: "Razorpay Webhook endpoint is active." }));

// 3. Server Health Check / Connection Test Route
router.get("/test-connect", testConnection);

export default router;
