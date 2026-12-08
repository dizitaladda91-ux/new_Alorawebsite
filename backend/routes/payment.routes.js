import express from "express";
import { createCodOrder, createOrder, handleRazorpayWebhook, verifyPayment, testConnection } from "../controllers/payment.controllers.js";
import { optionalAuth } from "../middlewares/auth.middleware.js";

const router = express.Router();

// 1. Razorpay & COD Order Creation Routes
router.post("/create-order", optionalAuth, createOrder);
router.post("/create-cod-order", optionalAuth, createCodOrder);

// 2. Razorpay Signature Verification & WhatsApp Notification Route
router.post("/verify-payment", verifyPayment);
router.post("/webhook", handleRazorpayWebhook);
router.get("/webhook", (req, res) => res.status(200).json({ success: true, message: "Razorpay Webhook endpoint is active." }));

// 3. Server Health Check / Connection Test Route
router.get("/test-connect", testConnection);

export default router;
