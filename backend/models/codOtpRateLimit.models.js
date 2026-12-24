import mongoose from "mongoose";

const codOtpRateLimitSchema = new mongoose.Schema({
  phoneHash: { type: String, required: true, unique: true },
  requestTimes: { type: [Date], default: [] },
  lastRequestAccepted: { type: Boolean, default: true }
}, { timestamps: true });

const CodOtpRateLimit = mongoose.models.CodOtpRateLimit
  || mongoose.model("CodOtpRateLimit", codOtpRateLimitSchema);

export default CodOtpRateLimit;
