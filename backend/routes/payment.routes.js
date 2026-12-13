import express from "express";
import { createCodOrder, createOrder, handleRazorpayWebhook, sendCodOtp, validateRepeatOrderOffer, verifyPayment, testConnection } from "../controllers/payment.controllers.js";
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

const validateCodRequest = (req, res, next) => {
  if (!req.body || !Array.isArray(req.body.cart) || req.body.cart.length === 0) {
    return res.status(400).json({ error: "Your cart has no valid product items." });
  }
  next();
};

// 1. Razorpay & COD Order Creation Routes
router.post("/create-order", optionalAuth, createOrder);
router.post("/validate-repeat-order-offer", offerValidationLimiter, validateRepeatOrderOffer);
router.post("/send-cod-otp", codLimiter, optionalAuth, validateCodRequest, sendCodOtp);
router.post("/create-cod-order", codLimiter, optionalAuth, validateCodRequest, createCodOrder);

// 2. Razorpay Signature Verification & WhatsApp Notification Route
router.post("/verify-payment", verifyPayment);
router.post("/webhook", handleRazorpayWebhook);
router.get("/webhook", (req, res) => res.status(200).json({ success: true, message: "Razorpay Webhook endpoint is active." }));

// 3. Server Health Check / Connection Test Route
router.get("/test-connect", testConnection);

export default router;
