import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMetaPurchaseEvent, buildMetaPurchaseEventId } from '../backend/controllers/payment.controllers.js';

test('Meta Purchase is consent-gated and uses the browser deduplication ID', () => {
  const order = {
    razorpayOrderId: 'order_tracking_test',
    razorpayPaymentId: 'pay_tracking_test',
    totalAmount: 499,
    currency: 'INR',
    customer: { email: 'buyer@example.com', phone: '9876543210' },
    items: [{ productId: 'product-1', quantity: 1, unitPrice: 499 }]
  };
  const attempt = { marketingAttribution: { consent: true, fbp: 'fb.1.test' } };
  const event = buildMetaPurchaseEvent(order, attempt);
  assert.equal(event.event_name, 'Purchase');
  assert.equal(event.event_id, buildMetaPurchaseEventId(order.razorpayOrderId));
  assert.equal(event.event_id, 'order_order_tracking_test');
  assert.equal(event.custom_data.value, 499);
  assert.equal(event.user_data.em[0].length, 64);
  assert.equal(buildMetaPurchaseEvent(order, { marketingAttribution: { consent: false } }), null);
});
