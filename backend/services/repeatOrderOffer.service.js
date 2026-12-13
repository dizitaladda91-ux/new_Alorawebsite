import crypto from "crypto";
import RepeatOrderOffer from "../models/repeatOrderOffer.models.js";

const RESERVATION_TTL_MS = 24 * 60 * 60 * 1000;

export const normalizeOfferEmail = (email) => String(email || "").trim().toLowerCase();

export const generateRepeatOrderOfferCode = () => `ALORA40${crypto.randomBytes(6).toString("hex").toUpperCase()}`;

export const issueRepeatOrderOffer = async ({ email, orderId }) => {
  const normalizedEmail = normalizeOfferEmail(email);
  if (!normalizedEmail || !orderId) throw new Error("A customer email and order ID are required to issue an offer.");

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const existing = await RepeatOrderOffer.findOne({ email: normalizedEmail }).lean();
      if (existing) return null;
      return await RepeatOrderOffer.create({
        email: normalizedEmail,
        code: generateRepeatOrderOfferCode(),
        issuedOrderId: orderId
      });
    } catch (error) {
      if (error?.code !== 11000) throw error;
      const existing = await RepeatOrderOffer.findOne({ email: normalizedEmail }).lean();
      if (existing) return null;
    }
  }

  throw new Error("Could not create a unique repeat-order offer code.");
};

export const reserveRepeatOrderOffer = async ({ code, email, razorpayOrderId }) => {
  const now = new Date();
  const reserved = await RepeatOrderOffer.findOneAndUpdate({
    code: String(code || "").trim().toUpperCase(),
    email: normalizeOfferEmail(email),
    usedAt: null,
    $or: [
      { reservedOrderId: null },
      { reservedOrderId: razorpayOrderId },
      { reservationExpiresAt: { $lte: now } }
    ]
  }, {
    $set: {
      reservedOrderId: razorpayOrderId,
      reservationExpiresAt: new Date(now.getTime() + RESERVATION_TTL_MS)
    }
  }, { new: true }).lean();

  return Boolean(reserved);
};

export const markRepeatOrderOfferUsed = async ({ code, email, razorpayOrderId, redeemedOrderId }) => {
  const result = await RepeatOrderOffer.updateOne({
    code: String(code || "").trim().toUpperCase(),
    email: normalizeOfferEmail(email),
    reservedOrderId: razorpayOrderId,
    usedAt: null
  }, {
    $set: { usedAt: new Date(), redeemedOrderId },
    $unset: { reservedOrderId: 1, reservationExpiresAt: 1 }
  });

  return result.modifiedCount === 1;
};

export const releaseRepeatOrderOffer = async ({ code, email, razorpayOrderId }) => {
  await RepeatOrderOffer.updateOne({
    code: String(code || "").trim().toUpperCase(),
    email: normalizeOfferEmail(email),
    reservedOrderId: razorpayOrderId,
    usedAt: null
  }, {
    $set: { reservedOrderId: null, reservationExpiresAt: null }
  });
};
