import mongoose from "mongoose";

const repeatOrderOfferSchema = new mongoose.Schema({
  email: { type: String, required: true, lowercase: true, trim: true, unique: true, index: true },
  code: { type: String, required: true, uppercase: true, trim: true, unique: true, index: true },
  issuedOrderId: { type: mongoose.Schema.Types.ObjectId, ref: "Order", required: true },
  claimedAt: { type: Date, default: null },
  usedAt: { type: Date, default: null },
  redeemedOrderId: { type: mongoose.Schema.Types.ObjectId, ref: "Order", default: null },
  reservedOrderId: { type: String, default: null },
  reservationExpiresAt: { type: Date, default: null }
}, { timestamps: true });

const RepeatOrderOffer = mongoose.models.RepeatOrderOffer
  || mongoose.model("RepeatOrderOffer", repeatOrderOfferSchema);

export default RepeatOrderOffer;
