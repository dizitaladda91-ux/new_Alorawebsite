import mongoose from "mongoose";

// WhatsApp COD OTP records — plain text OTP kabhi store nahi hota, sirf SHA-256 HMAC hash store hota hai
const codOtpSchema = new mongoose.Schema({
  order_id: {
    type: String,
    required: true,
    trim: true,
    index: true
  },
  phone: {
    type: String,
    required: true,
    trim: true,
    index: true
  },
  otp_hash: {
    type: String,
    required: true
  },
  expires_at: {
    type: Date,
    required: true,
    index: true
  },
  attempts: {
    type: Number,
    default: 0,
    min: 0
  },
  created_at: {
    type: Date,
    default: Date.now,
    index: true
  }
});

const CodOtp = mongoose.models.CodOtp || mongoose.model("CodOtp", codOtpSchema);
export default CodOtp;
