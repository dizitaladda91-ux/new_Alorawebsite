import mongoose from "mongoose";

const SessionSchema = new mongoose.Schema({
  sid: {
    type: String,
    required: true,
    unique: true,
    index: true
  },
  userId: {
    type: String,
    required: true,
    index: true
  },
  role: {
    type: String,
    required: true
  },
  email: {
    type: String,
    default: ""
  },
  userAgent: {
    type: String,
    default: ""
  },
  ip: {
    type: String,
    default: ""
  },
  createdAt: {
    type: Number,
    required: true
  },
  lastSeenAt: {
    type: Number,
    required: true
  },
  expiresAt: {
    type: Date,
    required: true,
    index: { expires: 0 }
  }
});

const Session = mongoose.models.Session || mongoose.model("Session", SessionSchema);
export default Session;
