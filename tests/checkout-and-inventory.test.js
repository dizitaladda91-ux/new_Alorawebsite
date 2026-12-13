import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCouponUsageQuery,
  calculateCheckoutTotals,
  buildMetaPurchaseEventId,
  buildMetaPurchaseEvent,
  createCodOtpChallenge,
  evaluateCheckoutCoupons,
  findCheckoutVariant,
  getRequestedCouponCodes,
  isAlora15CouponEligible,
  normalizeCheckoutItems,
  normalizeCustomer,
  isValidCustomer,
  verifyCodOtpChallenge
} from "../backend/controllers/payment.controllers.js";
import { isValidTrackingIdentifier } from "../backend/controllers/customerOrder.controllers.js";
import { refundAdminOrder } from "../backend/controllers/order.controllers.js";
import Order from "../backend/models/order.models.js";
import RepeatOrderOffer from "../backend/models/repeatOrderOffer.models.js";
import { generateRepeatOrderOfferCode, normalizeOfferEmail } from "../backend/services/repeatOrderOffer.service.js";
import { inventoryTrackingEnabled } from "../backend/config/inventory.js";

test("coupon usage query isolates coupons per customer email and does not block other users", () => {
  const queryAlice = buildCouponUsageQuery("alice@example.com", "WINTER20");
  const queryBob = buildCouponUsageQuery("bob@example.com", "WINTER20");

  assert.ok(queryAlice.$and, "Query must use $and to avoid overwriting $or keys");
  assert.equal(queryAlice.$and.length, 2);

  // Check that Alice's query matches Alice (case-insensitive) but not Bob
  const aliceEmailRegex = queryAlice.$and[0].$or[0]["customer.email"].$regex;
  assert.ok(aliceEmailRegex.test("alice@example.com"));
  assert.ok(aliceEmailRegex.test("ALICE@EXAMPLE.COM"));
  assert.equal(aliceEmailRegex.test("bob@example.com"), false);

  // Check that Bob's query matches Bob, not Alice
  const bobEmailRegex = queryBob.$and[0].$or[0]["customer.email"].$regex;
  assert.ok(bobEmailRegex.test("bob@example.com"));
  assert.equal(bobEmailRegex.test("alice@example.com"), false);

  // Check coupon candidates
  assert.deepEqual(queryAlice.$and[1].$or, [
    { appliedCoupons: "WINTER20" },
    { "referral.code": "WINTER20" }
  ]);
});

test("checkout totals are calculated on the server with delivery rules", () => {
  assert.deepEqual(
    calculateCheckoutTotals({ subtotal: 400, discountPercent: 10, founderHandDelivery: false }),
    { affiliateDiscount: 40, deliveryCharge: 40, founderDeliveryCharge: 0, totalAmount: 400 }
  );
  assert.deepEqual(
    calculateCheckoutTotals({ subtotal: 600, discountPercent: 10, founderHandDelivery: true }),
    { affiliateDiscount: 60, deliveryCharge: 0, founderDeliveryCharge: 0, totalAmount: 540 }
  );
});

test("guest checkout validates separate Indian delivery address fields", () => {
  const customer = normalizeCustomer({
    name: "Guest Buyer", email: "guest@example.com", phone: "9876543210",
    address: "12 Example Road", pincode: "110001", city: "New Delhi", state: "Delhi"
  });
  assert.equal(isValidCustomer(customer), true);
  assert.equal(isValidCustomer({ ...customer, pincode: "11001" }), false);
  assert.equal(isValidCustomer({ ...customer, city: "" }), false);
});

test("Meta browser and server purchase events can use one deduplication ID", () => {
  const order = {
    razorpayPaymentId: "pay_test_123", totalAmount: 499, currency: "INR",
    customer: { email: "buyer@example.com", phone: "9876543210" },
    items: [{ productId: "product-1", quantity: 1, unitPrice: 499 }]
  };
  const paymentAttempt = { marketingAttribution: { consent: true, fbp: "fb.1.test", clientIp: "203.0.113.1" } };
  const event = buildMetaPurchaseEvent(order, paymentAttempt);
  assert.equal(event.event_id, buildMetaPurchaseEventId("pay_test_123"));
  assert.equal(event.event_name, "Purchase");
  assert.equal(event.custom_data.value, 499);
  assert.equal(event.user_data.em[0].length, 64);
  assert.equal(event.user_data.fbp, "fb.1.test");
  assert.equal(buildMetaPurchaseEvent(order, { marketingAttribution: { consent: false } }), null);
});

test("coupon codes are normalised, deduplicated, and validated", () => {
  assert.deepEqual(
    getRequestedCouponCodes({ couponCodes: [" winter20 ", "WINTER20"], referral: { code: "ref-123" } }),
    ["WINTER20", "REF-123"]
  );
  assert.throws(() => getRequestedCouponCodes({ couponCode: "not valid!" }), /invalid/);
});

test("ALORA15 requires a subtotal strictly above ₹2,000", () => {
  assert.equal(isAlora15CouponEligible(2000), false);
  assert.equal(isAlora15CouponEligible(2000.01), true);
});

test("ALORA398 applies a ₹398 flat discount", () => {
  assert.deepEqual(
    calculateCheckoutTotals({ subtotal: 600, discountPercent: 0, flatDiscount: 398, founderHandDelivery: false }),
    { affiliateDiscount: 398, deliveryCharge: 0, founderDeliveryCharge: 0, totalAmount: 202 }
  );
  assert.equal(
    calculateCheckoutTotals({ subtotal: 300, discountPercent: 0, flatDiscount: 398, founderHandDelivery: false }).affiliateDiscount,
    300
  );
});

test("checkout item normalisation rejects invalid quantities", () => {
  assert.deepEqual(
    normalizeCheckoutItems([
      { id: "product-one__100ml", size: "100ml", qty: 2 },
      { productId: "product-two", size: "50ml", qty: 1.5 }
    ]),
    [{ productId: "product-one", variant: "100ml", quantity: 2 }]
  );
});

test("checkout item normalisation preserves underscores in product IDs", () => {
  assert.deepEqual(
    normalizeCheckoutItems([{ id: "product_with_underscore__50ml", size: "50ml", qty: 1 }]),
    [{ productId: "product_with_underscore", variant: "50ml", quantity: 1 }]
  );
});

test("checkout item normalisation recovers a variant from a legacy composite cart key", () => {
  assert.deepEqual(
    normalizeCheckoutItems([
      { id: "product_with_underscore__200ml", size: "Standard", qty: 1 },
      { productId: "product-two", id: "product-two__50ml", size: "30ml", qty: 2 }
    ]),
    [
      { productId: "product_with_underscore", variant: "200ml", quantity: 1 },
      { productId: "product-two", variant: "30ml", quantity: 2 }
    ]
  );
});

test("checkout resolves legacy Standard carts to the catalog's default variant", () => {
  const defaultVariant = { volume: "30ml", price: 599 };
  const secondVariant = { volume: "50ml", price: 799 };
  assert.equal(findCheckoutVariant([defaultVariant], "Standard"), defaultVariant);
  assert.equal(findCheckoutVariant([defaultVariant, secondVariant], "Standard"), defaultVariant);
  assert.equal(findCheckoutVariant([defaultVariant, secondVariant], "50ml"), secondVariant);
  assert.equal(findCheckoutVariant([], "Standard"), null);
});

test("inventory tracking remains disabled unless explicitly enabled", () => {
  const original = process.env.INVENTORY_TRACKING_ENABLED;
  delete process.env.INVENTORY_TRACKING_ENABLED;
  assert.equal(inventoryTrackingEnabled(), false);
  process.env.INVENTORY_TRACKING_ENABLED = "true";
  assert.equal(inventoryTrackingEnabled(), true);
  if (original === undefined) delete process.env.INVENTORY_TRACKING_ENABLED;
  else process.env.INVENTORY_TRACKING_ENABLED = original;
});

test("order tracking identifier accepts Razorpay and COD IDs with exact match only", () => {
  assert.equal(isValidTrackingIdentifier("order_P1a2b3C4d5"), true);
  assert.equal(isValidTrackingIdentifier("pay_Q9x8y7Z6w5"), true);
  assert.equal(isValidTrackingIdentifier("cod_1a2b3c4d5e6f"), true);
  assert.equal(isValidTrackingIdentifier("cod_pay_cod_1a2b3c4d5e6f"), true);
  assert.equal(isValidTrackingIdentifier(""), false);
  assert.equal(isValidTrackingIdentifier("invalid_123"), false);
  assert.equal(isValidTrackingIdentifier("cod_123 extra"), false);
  assert.equal(isValidTrackingIdentifier("prefix_cod_123"), false);
});

test("shared coupon evaluator returns structured skippedCouponDetails when ALORA15 minimum is not met", async () => {
  const result = await evaluateCheckoutCoupons({
    body: { couponCodes: ["ALORA15"] },
    subtotal: 1200,
    customerEmail: "",
    userId: null
  });
  assert.deepEqual(result.appliedCoupons, []);
  assert.deepEqual(result.skippedCoupons, ["ALORA15"]);
  assert.equal(result.skippedCouponDetails.length, 1);
  assert.equal(result.skippedCouponDetails[0].code, "ALORA15");
  assert.equal(result.skippedCouponDetails[0].reason, "minimum_not_met");
});

test("repeat-order offer codes are unique-format and emails are normalized", () => {
  const firstCode = generateRepeatOrderOfferCode();
  const secondCode = generateRepeatOrderOfferCode();
  assert.match(firstCode, /^ALORA40[A-F0-9]{12}$/);
  assert.match(secondCode, /^ALORA40[A-F0-9]{12}$/);
  assert.notEqual(firstCode, secondCode);
  assert.equal(normalizeOfferEmail("  Alice@Example.COM "), "alice@example.com");
});

test("repeat-order offer gives 40% only to the issued email and only while available", async () => {
  const originalFindOne = RepeatOrderOffer.findOne;
  const originalOrderFindOne = Order.findOne;
  const code = "ALORA40ABCDEF123456";
  let redeemedOrder = null;
  let offer = {
    code,
    email: "alice@example.com",
    usedAt: null,
    reservedOrderId: null,
    reservationExpiresAt: null
  };
  RepeatOrderOffer.findOne = () => ({ lean: async () => offer });
  Order.findOne = () => ({ lean: async () => redeemedOrder });

  try {
    const eligible = await evaluateCheckoutCoupons({
      body: { couponCode: code },
      subtotal: 1000,
      customerEmail: "ALICE@example.com",
      userId: null
    });
    assert.equal(eligible.discountPercent, 40);
    assert.deepEqual(eligible.appliedCoupons, [code]);
    assert.equal(eligible.repeatOrderOfferCode, code);

    const wrongEmail = await evaluateCheckoutCoupons({
      body: { couponCode: code },
      subtotal: 1000,
      customerEmail: "bob@example.com",
      userId: null
    });
    assert.deepEqual(wrongEmail.appliedCoupons, []);
    assert.equal(wrongEmail.skippedCouponDetails[0].reason, "invalid");

    offer = { ...offer, usedAt: new Date() };
    const alreadyUsed = await evaluateCheckoutCoupons({
      body: { couponCode: code },
      subtotal: 1000,
      customerEmail: "alice@example.com",
      userId: null
    });
    assert.deepEqual(alreadyUsed.appliedCoupons, []);
    assert.equal(alreadyUsed.skippedCouponDetails[0].reason, "already_used");

    offer = { ...offer, usedAt: null };
    redeemedOrder = { _id: "65f000000000000000000002" };
    const persistedRedemption = await evaluateCheckoutCoupons({
      body: { couponCode: code },
      subtotal: 1000,
      customerEmail: "alice@example.com",
      userId: null
    });
    assert.deepEqual(persistedRedemption.appliedCoupons, []);
    assert.equal(persistedRedemption.skippedCouponDetails[0].reason, "already_used");
  } finally {
    RepeatOrderOffer.findOne = originalFindOne;
    Order.findOne = originalOrderFindOne;
  }
});

test("COD refund guard marks manual refund required without calling Razorpay", async () => {
  const origFindById = Order.findById;
  const origFindByIdAndUpdate = Order.findByIdAndUpdate;
  let updatedPayload = null;
  const mockOrder = {
    _id: "65f000000000000000000001",
    paymentMethod: "cod",
    paymentStatus: "cod_pending",
    orderStatus: "placed",
    razorpayOrderId: "cod_abc123",
    razorpayPaymentId: "cod_pay_cod_abc123",
    totalAmount: 599
  };
  Order.findById = () => ({ lean: async () => mockOrder });
  Order.findByIdAndUpdate = (_id, update) => {
    updatedPayload = update;
    return {
      lean: async () => ({
        ...mockOrder,
        paymentStatus: update.$set.paymentStatus,
        orderStatus: update.$set.orderStatus
      })
    };
  };

  let statusCode = null;
  let jsonBody = null;
  const res = {
    status(code) { statusCode = code; return this; },
    json(payload) { jsonBody = payload; return this; }
  };

  try {
    await refundAdminOrder(
      { params: { id: mockOrder._id }, body: { reason: "Customer cancelled" }, user: { email: "admin@aloraradiance.com" } },
      res
    );
    assert.equal(statusCode, 200);
    assert.equal(jsonBody.success, true);
    assert.equal(jsonBody.manualRefundRequired, true);
    assert.equal(updatedPayload.$set.paymentStatus, "refunded");
    assert.equal(updatedPayload.$set.orderStatus, "cancelled");
  } finally {
    Order.findById = origFindById;
    Order.findByIdAndUpdate = origFindByIdAndUpdate;
  }
});

test("COD email OTP challenge validates 6-digit OTP, binds email, and rejects expired or wrong codes", () => {
  const token = createCodOtpChallenge({ email: "Buyer@Example.com", otp: "482913", ttlMs: 60000 });
  assert.equal(verifyCodOtpChallenge({ email: "buyer@example.com", otp: "482913", token }).ok, true);
  assert.equal(verifyCodOtpChallenge({ email: "buyer@example.com", otp: "111111", token }).ok, false);
  assert.equal(verifyCodOtpChallenge({ email: "other@example.com", otp: "482913", token }).ok, false);

  const expiredToken = createCodOtpChallenge({ email: "buyer@example.com", otp: "482913", ttlMs: -1000 });
  assert.equal(verifyCodOtpChallenge({ email: "buyer@example.com", otp: "482913", token: expiredToken }).ok, false);
});
