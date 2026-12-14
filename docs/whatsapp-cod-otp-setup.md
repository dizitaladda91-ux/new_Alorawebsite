# WhatsApp COD OTP setup

**Paused:** COD checkout currently places orders without OTP and confirms them immediately. The OTP endpoints are not registered, and the checkout no longer calls WhatsApp. Keep this guide as reference only; do not configure Meta credentials for the current COD flow.

The project is Node.js + Express + Mongoose + MongoDB. OTP helper code and order fields are retained, but checkout is not wired to use them.

## 1. Configure Meta and environment variables

1. In Meta WhatsApp Manager, create and get approval for an **Authentication** message template named `cod_otp`. Use the same language as `WHATSAPP_TEMPLATE_LANGUAGE` and include the OTP as the first text variable in the body.
2. Set `WHATSAPP_ACCESS_TOKEN` and `WHATSAPP_PHONE_NUMBER_ID` from the official WhatsApp Business Cloud API setup. Never put these values in frontend code or commit them.
3. Copy the relevant variables from [.env.example](../.env.example) to the root `.env`. Generate a unique `OTP_SECRET` with:

   ```powershell
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```

4. Ensure `.env` is not committed. COD checkout also requires `ENABLE_COD_CHECKOUT=true`.

The backend accepts `ACCESS_TOKEN` and `PHONE_NUMBER_ID` as alternate environment names, but the `WHATSAPP_` names are preferred. OTPs expire after five minutes. A phone number can request at most three OTPs in a rolling ten-minute window.

## 2. MongoDB fields

No SQL migration is required. The existing `Order` collection/model gains these fields:

```js
{
  customer.phone: "919876543210", // COD orders store India country code 91
  orderStatus: "pending_verification" | "confirmed",
  paymentStatus: "cod_pending",
  codOtpHash: String,             // HMAC-SHA256; never the OTP
  codOtpExpiresAt: Date,
  codOtpAttempts: Number,          // 0–3
  repeatOrderOfferCode: String,
  codMarketingAttribution: Object
}
```

The new `CodOtpRateLimit` collection stores only an HMAC of the phone number and the last three request timestamps; an atomic MongoDB update enforces the rolling ten-minute limit. Mongoose creates the unique phone-hash index.

## 3. Previous API endpoints (currently disabled)

The previous OTP implementation used these endpoints under `/api/payments`. They are not registered while this feature is paused:

- `POST /api/payments/send-otp`
  - First request: send the checkout payload used by the existing cart page (`cart`, `customer`, coupons/referral, optional marketing consent).
  - Resend: send `{ "orderId": "cod_...", "customer": { "phone": "9876543210" } }`.
  - Creates the order as `pending_verification` before calling Meta. On a WhatsApp delivery failure the response has an error and `orderId`; the order stays pending so the customer can retry after the resend wait.
- `POST /api/payments/verify-otp`
  - Send `{ "orderId": "cod_...", "otp": "123456" }`.
  - A valid OTP changes the order to `confirmed`; invalid attempts are counted in MongoDB, and after three attempts a new OTP is required.

The parked implementation is in [payment.controllers.js](../backend/controllers/payment.controllers.js), [payment.routes.js](../backend/routes/payment.routes.js), and [whatsappCodOtp.service.js](../backend/services/whatsappCodOtp.service.js).

## 4. Checkout UI

The current checkout has no OTP dialog and submits COD orders to `/api/payments/create-cod-order`; that endpoint confirms COD orders without OTP. The previous OTP dialog was removed from [cart.html](../frontend/cart.html) and its active request flow was removed from [payment.js](../frontend/js/payment.js). After editing frontend source, regenerate minified assets:

```powershell
npm run build:js
```

## 5. Test

Run the focused checkout and inventory tests:

```powershell
node --test tests/checkout-and-inventory.test.js
```

For the current no-OTP flow, place a low-value COD order using an Indian mobile number and confirm that it reaches `confirmed` immediately. Meta end-to-end tests below apply only after the OTP feature and its routes are intentionally re-enabled. When re-enabled, check that:

1. The order appears in MongoDB as `pending_verification`, and only `codOtpHash` (not the OTP) is stored.
2. WhatsApp delivers the OTP; the OTP expires after five minutes.
3. A correct OTP changes status to `confirmed`; three wrong OTP entries require a resend.
4. Resend is disabled for 60 seconds in the browser, and a fourth request inside ten minutes is rejected by the backend.
5. Temporarily use an invalid WhatsApp token to confirm checkout shows the provider error and the saved order stays `pending_verification`.
