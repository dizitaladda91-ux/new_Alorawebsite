import assert from "node:assert/strict";
import test from "node:test";
import {
  generateSecureOtp,
  hashCodOtp,
  normalizeIndianWhatsAppPhone,
  verifyCodOtpHash
} from "../backend/services/whatsappOtp.service.js";
import { codPhoneRateLimiter } from "../backend/middlewares/codRateLimit.middleware.js";
import { verifyCodWhatsAppOtp } from "../backend/controllers/codOtp.controllers.js";
import Order from "../backend/models/order.models.js";
import CodOtp from "../backend/models/codOtp.models.js";

test("Indian phone normalizer accepts valid 6-9 10-digit numbers and formats as 91XXXXXXXXXX", () => {
  assert.equal(normalizeIndianWhatsAppPhone("9876543210"), "919876543210");
  assert.equal(normalizeIndianWhatsAppPhone("+91 89204 34560"), "918920434560");
  assert.equal(normalizeIndianWhatsAppPhone("07011223344"), "917011223344");
  assert.equal(normalizeIndianWhatsAppPhone("5876543210"), null);
  assert.equal(normalizeIndianWhatsAppPhone("98765"), null);
});

test("WhatsApp COD OTP generator and HMAC-SHA256 hash verification work securely", () => {
  const otp = generateSecureOtp();
  assert.match(otp, /^\d{6}$/);
  const hash = hashCodOtp({ orderId: "cod_abc123", phone: "919876543210", otp });
  assert.equal(hash.length, 64);
  assert.notEqual(hash, otp);
  assert.equal(verifyCodOtpHash({ orderId: "cod_abc123", phone: "919876543210", otp, expectedHash: hash }), true);
  assert.equal(verifyCodOtpHash({ orderId: "cod_abc123", phone: "919876543210", otp: "000000", expectedHash: hash }), false);
  assert.equal(verifyCodOtpHash({ orderId: "cod_other", phone: "919876543210", otp, expectedHash: hash }), false);
});

test("Phone rate limiter allows 3 OTP requests in 10 minutes and blocks the 4th with 429", () => {
  const makeRes = () => {
    const headers = {};
    return {
      statusCode: 200,
      body: null,
      setHeader(k, v) { headers[k] = v; },
      status(c) { this.statusCode = c; return this; },
      json(p) { this.body = p; return this; },
      headers
    };
  };

  const testPhone = "9876501234";
  for (let i = 0; i < 3; i++) {
    let nextCalled = false;
    codPhoneRateLimiter({ body: { phone: testPhone } }, makeRes(), () => { nextCalled = true; });
    assert.equal(nextCalled, true);
  }

  let fourthNext = false;
  const res4 = makeRes();
  codPhoneRateLimiter({ body: { phone: testPhone } }, res4, () => { fourthNext = true; });
  assert.equal(fourthNext, false);
  assert.equal(res4.statusCode, 429);
  assert.ok(res4.headers["Retry-After"]);
});

test("verifyCodWhatsAppOtp blocks after 3 wrong attempts, rejects expired OTP, and confirms on valid OTP", async () => {
  const origOrderFindOne = Order.findOne;
  const origOrderUpdate = Order.findByIdAndUpdate;
  const origOtpFindOne = CodOtp.findOne;
  const origOtpUpdateOne = CodOtp.updateOne;
  const origOtpDeleteMany = CodOtp.deleteMany;

  const makeRes = () => ({
    statusCode: 200,
    body: null,
    status(c) { this.statusCode = c; return this; },
    json(p) { this.body = p; return this; }
  });

  try {
    const orderId = "cod_wa_test_1";
    const phone = "919876543210";
    const realOtp = "654321";
    const otpHash = hashCodOtp({ orderId, phone, otp: realOtp });

    let currentOtp = { _id: "otp1", order_id: orderId, phone, otp_hash: otpHash, expires_at: new Date(Date.now() + 300000), attempts: 0 };
    let deletedCount = 0;

    Order.findOne = async () => ({
      _id: "ord1",
      razorpayOrderId: orderId,
      paymentMethod: "cod",
      orderStatus: "pending_verification",
      paymentStatus: "cod_pending",
      customer: { name: "Test", email: "test@example.com", phone: "9876543210", address: "Delhi" },
      items: [],
      totalAmount: 499
    });
    CodOtp.findOne = async () => currentOtp;
    CodOtp.updateOne = async (_q, u) => {
      if (currentOtp && u.$set?.attempts !== undefined) currentOtp.attempts = u.$set.attempts;
    };
    CodOtp.deleteMany = async () => { deletedCount += 1; currentOtp = null; };

    // Wrong attempts 1, 2, 3
    const r1 = makeRes();
    await verifyCodWhatsAppOtp({ body: { orderId, otp: "111111" } }, r1);
    assert.equal(r1.statusCode, 400);
    assert.equal(r1.body.attemptsRemaining, 2);

    const r2 = makeRes();
    await verifyCodWhatsAppOtp({ body: { orderId, otp: "222222" } }, r2);
    assert.equal(r2.statusCode, 400);
    assert.equal(r2.body.attemptsRemaining, 1);

    const r3 = makeRes();
    await verifyCodWhatsAppOtp({ body: { orderId, otp: "333333" } }, r3);
    assert.equal(r3.statusCode, 429);
    assert.equal(r3.body.blocked, true);
    assert.equal(deletedCount, 1);

    // Expired OTP
    currentOtp = { _id: "otp2", order_id: orderId, phone, otp_hash: otpHash, expires_at: new Date(Date.now() - 1000), attempts: 0 };
    const rExp = makeRes();
    await verifyCodWhatsAppOtp({ body: { orderId, otp: realOtp } }, rExp);
    assert.equal(rExp.statusCode, 400);
    assert.equal(rExp.body.expired, true);

    // Valid OTP confirms order & deletes OTP record
    currentOtp = { _id: "otp3", order_id: orderId, phone, otp_hash: otpHash, expires_at: new Date(Date.now() + 300000), attempts: 0 };
    let updatedStatus = null;
    Order.findByIdAndUpdate = async (_id, update) => {
      updatedStatus = update.$set.orderStatus;
      return {
        _id: "ord1",
        razorpayOrderId: orderId,
        paymentMethod: "cod",
        paymentStatus: "cod_pending",
        orderStatus: updatedStatus,
        customer: { name: "Test", email: "", phone: "9876543210", address: "Delhi" },
        items: [],
        totalAmount: 499,
        subtotal: 499,
        affiliateDiscount: 0,
        deliveryCharge: 0,
        appliedCoupons: []
      };
    };

    const rOk = makeRes();
    await verifyCodWhatsAppOtp({ body: { orderId, otp: realOtp } }, rOk);
    assert.equal(rOk.statusCode, 200);
    assert.equal(rOk.body.success, true);
    assert.equal(updatedStatus, "confirmed");
    assert.equal(currentOtp, null);
  } finally {
    Order.findOne = origOrderFindOne;
    Order.findByIdAndUpdate = origOrderUpdate;
    CodOtp.findOne = origOtpFindOne;
    CodOtp.updateOne = origOtpUpdateOne;
    CodOtp.deleteMany = origOtpDeleteMany;
  }
});
