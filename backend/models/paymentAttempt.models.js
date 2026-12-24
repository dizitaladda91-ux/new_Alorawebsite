import mongoose from "mongoose";

const PAYMENT_ATTEMPT_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours TTL

const paymentAttemptItemSchema = new mongoose.Schema({
  productId: { type: String, required: true },
  name: { type: String, required: true },
  variant: { type: String, required: true },
  quantity: { type: Number, required: true, min: 1 },
  unitPrice: { type: Number, required: true, min: 0 },
  lineTotal: { type: Number, required: true, min: 0 },
  image: { type: String, default: "" }
}, { _id: false });

const paymentAttemptSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null, index: true },
  razorpayOrderId: { type: String, required: true, unique: true, index: true },
  // Saved before Razorpay opens so a captured-payment webhook can complete an
  // order even when the customer closes the browser before its callback runs.
  customer: {
    name: { type: String, trim: true },
    email: { type: String, lowercase: true, trim: true },
    phone: { type: String, trim: true },
    address: { type: String, trim: true },
    pincode: { type: String, trim: true },
    city: { type: String, trim: true },
    state: { type: String, trim: true }
  },
  marketingAttribution: {
    consent: { type: Boolean, default: false },
    fbp: { type: String, default: "", maxlength: 512 },
    fbc: { type: String, default: "", maxlength: 512 },
    clientIp: { type: String, default: "", maxlength: 128 },
    clientUserAgent: { type: String, default: "", maxlength: 1000 },
    eventSourceUrl: { type: String, default: "", maxlength: 2048 }
  },
  items: { type: [paymentAttemptItemSchema], required: true },
  subtotal: { type: Number, required: true, min: 0 },
  affiliateDiscount: { type: Number, default: 0, min: 0 },
  deliveryCharge: { type: Number, default: 0, min: 0 },
  founderDeliveryCharge: { type: Number, default: 0, min: 0 },
  appliedCoupons: { type: [String], default: [] },
  repeatOrderOfferCode: { type: String, default: null, uppercase: true, trim: true },
  referral: {
    code: { type: String, default: null },
    clickId: { type: String, default: null },
    discountPercent: { type: Number, default: 0, min: 0, max: 100 }
  },
  totalAmount: { type: Number, required: true, min: 0 },
  currency: { type: String, default: "INR" },
  // Keep pending checkout data long enough for delayed UPI captures and webhooks.
  expiresAt: { type: Date, default: () => new Date(Date.now() + PAYMENT_ATTEMPT_TTL_MS), expires: 0 }
}, { timestamps: true });

const PaymentAttempt = mongoose.models.PaymentAttempt || mongoose.model("PaymentAttempt", paymentAttemptSchema);
export default PaymentAttempt;
