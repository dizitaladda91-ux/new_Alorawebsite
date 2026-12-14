import mongoose from "mongoose";

const orderItemSchema = new mongoose.Schema({
  productId: { type: String, default: null },
  name: { type: String, required: true, trim: true },
  variant: { type: String, default: "Standard", trim: true },
  quantity: { type: Number, required: true, min: 1 },
  unitPrice: { type: Number, required: true, min: 0 },
  lineTotal: { type: Number, required: true, min: 0 },
  image: { type: String, default: "" }
}, { _id: false });

const orderSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null, index: true },
  paymentMethod: { type: String, enum: ["razorpay", "cod"], default: "razorpay" },
  razorpayOrderId: { type: String, required: false, unique: true, sparse: true, index: true },
  razorpayPaymentId: { type: String, required: false, unique: true, sparse: true, index: true },
  customer: {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    phone: { type: String, required: true, trim: true },
    address: { type: String, required: true, trim: true },
    pincode: { type: String, default: "", trim: true },
    city: { type: String, default: "", trim: true },
    state: { type: String, default: "", trim: true }
  },
  items: { type: [orderItemSchema], required: true, validate: [items => items.length > 0, "An order needs at least one item."] },
  subtotal: { type: Number, required: true, min: 0 },
  affiliateDiscount: { type: Number, default: 0, min: 0 },
  deliveryCharge: { type: Number, default: 0, min: 0 },
  founderDeliveryCharge: { type: Number, default: 0, min: 0 },
  appliedCoupons: { type: [String], default: [] },
  repeatOrderOfferCode: { type: String, default: null, uppercase: true, trim: true },
  referral: {
    code: { type: String, default: null },
    clickId: { type: String, default: null },
    discountPercent: { type: Number, default: 0, min: 0, max: 100 },
    conversionRecordedAt: { type: Date, default: null },
    externalSyncedAt: { type: Date, default: null },
    syncAttempts: { type: Number, default: 0, min: 0 },
    lastSyncError: { type: String, default: "", trim: true, maxlength: 1000 }
  },
  totalAmount: { type: Number, required: true, min: 0 },
  // Records the checkout mode so refunds never alter stock for orders placed
  // while the catalogue was intentionally unlimited.
  inventoryTracked: { type: Boolean, default: false },
  expectedDeliveryDate: { type: Date, default: null },
   trackingNumber: { type: String, default: "", trim: true },
  courierLink: { type: String, default: "", trim: true },
  currency: { type: String, default: "INR", uppercase: true, trim: true },
  paymentStatus: { type: String, enum: ["paid", "cod_pending", "failed", "refunded"], default: "paid" },
  codOtpHash: { type: String, default: null, select: false },
  codOtpExpiresAt: { type: Date, default: null, select: false },
  codOtpAttempts: { type: Number, default: 0, min: 0, max: 3 },
  codMarketingAttribution: {
    consent: { type: Boolean, default: false },
    fbp: { type: String, default: "", maxlength: 512 },
    fbc: { type: String, default: "", maxlength: 512 },
    clientIp: { type: String, default: "", maxlength: 128 },
    clientUserAgent: { type: String, default: "", maxlength: 1000 },
    eventSourceUrl: { type: String, default: "", maxlength: 2048 }
  },
  refund: {
    processing: { type: Boolean, default: false },
    razorpayRefundId: { type: String, default: null },
    amount: { type: Number, default: 0, min: 0 },
    reason: { type: String, default: "", trim: true },
    refundedAt: { type: Date, default: null }
  },
  stockRestoredAt: { type: Date, default: null },
  orderStatus: {
    type: String,
    enum: ["paid", "cod_pending", "pending_verification", "confirmed", "processing", "packed", "shipped", "delivered", "cancelled", "refunded"],
    default: "paid"
  }
}, { timestamps: true });

const Order = mongoose.models.Order || mongoose.model("Order", orderSchema);
export default Order;
