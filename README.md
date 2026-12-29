# Alora Radiance — E-Commerce Storefront & Backend API

Full-stack D2C skincare e-commerce platform for **Alora Radiance** (`https://www.aloraradiance.com`).

- **Runtime:** Node.js 20+ (ES Modules, `"type": "module"`)
- **Backend:** Express 5, Mongoose 9 (MongoDB), Redis / ioredis (optional cache & session store)
- **Frontend:** Static HTML + Tailwind CSS + Vanilla ES Module JS (`/frontend`, minified via `scripts/minify-js.mjs`)
- **Deployment:** Vercel (`vercel.json` -> serverless Express entry `api/index.js` + static `frontend/**`)
- **Payments & Messaging:** Razorpay (Prepaid + Webhook), COD with Email/WhatsApp OTP verification, Hostinger/Nodemailer SMTP, Meta Pixel + CAPI, GA4/GTM, Microsoft Clarity, Google Gemini Chatbot, Cloudinary media uploads

---

## 1. Project Structure

```text
Alora_website/
├── api/
│   └── index.js                      # Vercel serverless entry (re-exports backend/index.js)
├── backend/
│   ├── index.js                      # Express app, Helmet/CSP, rate limiters, SSR routes, API mounts
│   ├── config/
│   │   ├── catalog.js                # Canonical catalog/slug definitions
│   │   ├── cloudinary.js             # Cloudinary SDK + buffer upload helper
│   │   ├── db.js                     # MongoDB connection pooling for local + Vercel serverless
│   │   ├── inventory.js              # Inventory feature flags
│   │   └── razorpay.js               # Lazy Razorpay SDK initializer
│   ├── controllers/                  # Business logic for each domain
│   ├── middlewares/
│   │   ├── auth.middleware.js        # JWT cookie verification (requireAuth, optionalAuth, authorizeRoles)
│   │   ├── cloudinaryUpload.js       # Multer + Cloudinary storage
│   │   ├── codRateLimit.middleware.js# IP + phone rate limiters for COD OTP
│   │   └── security.middleware.js    # Security headers, NoSQL sanitization, rate limiter factory
│   ├── models/                       # Mongoose schemas (16 models)
│   ├── routes/                       # Express routers (14 route modules)
│   └── services/                     # Shared services (SSR, Sitemap, Email, WhatsApp, CAPI/Cache/Sanitizer)
├── frontend/
│   ├── *.html                        # Storefront, checkout, account, legal, admin, and SEO pages
│   ├── js/                           # Source ES modules (*.js) + Terser-built (*.min.js)
│   ├── styles/                       # tailwind.css & compiled tailwind.min.css
│   ├── static/                       # Logos, icons, static assets
│   ├── robots.txt                    # Search crawler directives
│   ├── sitemap.xml                   # Static fallback sitemap
│   ├── llms.txt & llms-full.txt      # AI crawler summary files
├── scripts/
│   ├── minify-js.mjs                 # Builds frontend/js/*.min.js and updates HTML script refs
│   ├── audit-faqs.mjs                # Audits MongoDB FAQs (dry-run by default; --apply to write)
│   ├── find-seed-reviews.mjs         # Finds/removes seeded sample reviews (--apply to write)
│   ├── migrate-ratings.mjs           # Syncs/resets stored product ratings (--apply to write)
│   └── fix-hydration-duo.mjs         # One-off catalog data fix script
├── tests/                            # Node built-in test runner suites (node --test tests/**/*.test.js)
├── package.json
├── tailwind.config.js
└── vercel.json                       # Redirects, headers, cleanUrls, builds, and rewrites
```

---

## 2. How Everything Connects

### Request & Routing Flow (Vercel + Express)
1. **Static pages** (e.g., `/`, `/about`, `/cart`, `/track-order`, `/contact`, `/privacy-policy`) are served from `frontend/*.html` with `cleanUrls: true` in `vercel.json`.
2. **Server-Side Rendered (SSR) SEO pages** (`/products`, `/product/:id`, `/ingredients/:slug`, `/blog`, `/blog/:slug`, `/sitemap.xml`) are rewritten in `vercel.json` to `/api/index.js`, where `backend/index.js` fetches MongoDB data, injects meta/JSON-LD/HTML via `backend/services/ssr.service.js`, and caches responses via `backend/services/cache.service.js`.
3. **Protected Admin / SEO / Affiliate views** (`/admin*`, `/seo*`, `/affiliate`) are routed to `/api/index.js` and guarded by `protectView` + `authorizeRoles(...)` in `backend/routes/auth.routes.js`.
4. **Frontend -> Backend API calls**:
   - `frontend/js/config.js` sets `BASE_URL` to `http://localhost:5000` on `localhost`/`127.0.0.1`/`file:` and `""` (same-origin) in production.
   - `frontend/js/queryClient.js` wraps TanStack Query Core (`tanstack-query-core.js`) for client-side caching.
   - `frontend/js/authChannel.js` syncs 401/logout events across tabs.
   - `frontend/js/include.js` injects shared `navbar.html` and `footer.html` partials.

### Checkout, Payments & COD OTP Flow
- **Prepaid (Razorpay):**
  1. `frontend/js/cart.js` / `payment.js` calls `POST /api/payments/create-order` (computes totals server-side, validates pincode/phone, applies coupons/affiliate codes, returns `skippedCouponDetails` if a coupon was rejected).
  2. Customer completes Razorpay Checkout.
  3. Frontend calls `POST /api/payments/verify-payment` -> verifies HMAC signature, marks order paid, sends confirmation email (`email.service.js`), and fires server-side Meta CAPI `Purchase` (`event_id = purchase_<razorpay_payment_id>`).
  4. Razorpay also calls `POST /api/payments/webhook` (verified against raw JSON body) as an idempotent backup via `webhookEvent.models.js`.
- **Cash on Delivery (COD):**
  1. Enabled when `ENABLE_COD_CHECKOUT=true` (exposed to frontend via `GET /api/config/site`).
  2. OTP flows exist on `/api/payments/send-otp` + `/api/payments/verify-otp` (`payment.controllers.js`) and `/api/cod/send-otp` + `/api/cod/verify-otp` (`codOtp.controllers.js` using `crypto.randomInt`, SHA-256 HMAC hashing with `OTP_SECRET`, `codOtp.models.js`, `codRateLimit.middleware.js`, and parallel Email + WhatsApp Cloud API delivery via `whatsappCodOtp.service.js`).

### Analytics & Meta CAPI Flow
1. `frontend/js/analytics.js` fetches IDs from `GET /api/config/analytics` (`GTM_ID`, `GA_MEASUREMENT_ID`, `META_PIXEL_ID`, `CLARITY_PROJECT_ID`).
2. After cookie consent, it initializes Pixel/GA4/GTM/Clarity in the browser.
3. For `PageView`, `ViewContent`, `AddToCart`, and `InitiateCheckout`, the browser sends both the Pixel event and `POST /api/analytics/meta-event` with the same `eventId`, plus `fbp`/`fbc` and hashed email/phone when available, for Meta deduplication.

---

## 3. Complete API Endpoint Reference

All API routes are mounted in `backend/index.js` (with global rate limiting and MongoDB connection middleware on `/api/*`).

### System, Config & Analytics (`backend/index.js`)
| Method | Endpoint | Auth / Limiter | Handler | Purpose |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/health` | Public | Inline in `backend/index.js` | MongoDB connectivity health check |
| `GET` | `/api/config/analytics` | Public (cached) | Inline in `backend/index.js` | Returns `gtmId`, `gaMeasurementId`, `metaPixelId`, `clarityProjectId` |
| `GET` | `/api/config/gtm` | Public (cached) | Inline in `backend/index.js` | Alias for `/api/config/analytics` |
| `GET` | `/api/config/site` | Public (cached) | Inline in `backend/index.js` | Returns currency, free shipping threshold, COD flags, nav filters |
| `POST` | `/api/analytics/meta-event` | `metaEventLimiter`, `optionalAuth` | Inline in `backend/index.js` | Sends `PageView`, `ViewContent`, `AddToCart`, `InitiateCheckout` to Meta CAPI |

### Authentication & Profile (`backend/routes/auth.routes.js` -> `auth.controllers.js`)
| Method | Endpoint | Auth / Limiter | Purpose |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/auth/register` | `authLimiter` | Register user & send email verification |
| `POST` | `/api/auth/login` | `authLimiter` | Login (triggers 2FA OTP when enabled) |
| `POST` | `/api/auth/verify-2fa` | `authLimiter` | Verify 2FA OTP and issue JWT cookie + session |
| `POST` | `/api/auth/resend-2fa` | `authLimiter` | Resend 2FA OTP |
| `ALL` | `/api/auth/logout` | Public | Clear session & auth cookie |
| `GET` | `/api/auth/session` | `optionalAuth` | Return current user session state |
| `PUT` | `/api/auth/profile` | `requireAuth` | Update logged-in user profile |
| `GET` / `POST` | `/api/auth/verify-email` | `authLimiter` | Verify email token |
| `POST` | `/api/auth/poll-verification` | `verificationPollLimiter` | Poll email verification completion |
| `POST` | `/api/auth/resend-verification` | `authLimiter`, optional cookie | Resend verification email |
| `POST` | `/api/auth/forgot-password` | `authLimiter` | Send password reset email |
| `POST` | `/api/auth/reset-password` | `authLimiter` | Reset password using token |

### Products (`/api/product` & `/api/products` -> `backend/routes/product.routes.js` -> `product.controllers.js`)
| Method | Endpoint | Auth / Middleware | Purpose |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/product/` & `/api/product/all` | Public (JSON; browser HTML visits redirect to `/products`) | List active products with computed review summaries |
| `GET` | `/api/product/search` | Public | Search products by query |
| `GET` | `/api/product/:id` | Public (browser HTML visits redirect to `/product/:id`) | Get single product by slug or Mongo `_id` |
| `POST` | `/api/product/add` | `requireAuth`, `admin`, Multer (`imagepath`, `galleryImages`, `productVideo`) | Create product |
| `PUT` | `/api/product/update/:id` | `requireAuth`, `admin`, Multer | Update product |
| `PUT` | `/api/product/seo-update/:id` | `requireAuth`, `admin` or `seoadmin`, Multer | Update SEO fields, images, description, volume |
| `DELETE` | `/api/product/delete/:id` | `requireAuth`, `admin` | Delete product |

*(All `/api/product/*` routes are also mounted at `/api/products/*`.)*

### Payments (`/api/payments` -> `backend/routes/payment.routes.js` -> `payment.controllers.js`)
| Method | Endpoint | Auth / Limiter | Purpose |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/payments/create-order` | `optionalAuth` | Create Razorpay order, validate address/coupons/affiliate |
| `POST` | `/api/payments/validate-repeat-order-offer` | `offerValidationLimiter` | Validate repeat-customer offer code |
| `POST` | `/api/payments/send-otp` | `codLimiter`, `optionalAuth` | Send COD verification OTP (payment controller flow) |
| `POST` | `/api/payments/verify-otp` | `codLimiter` | Verify COD OTP & place COD order (payment controller flow) |
| `POST` | `/api/payments/verify-payment` | Public (HMAC verified) | Verify Razorpay payment signature, confirm order, send email + CAPI `Purchase` |
| `POST` | `/api/payments/webhook` | Raw JSON body + Razorpay signature | Handle Razorpay webhook events |
| `GET` | `/api/payments/webhook` | Public | Webhook health check |
| `GET` | `/api/payments/test-connect` | Public | Razorpay connectivity check |

### COD OTP (`/api/cod` -> `backend/routes/codOtp.routes.js` -> `codOtp.controllers.js`)
| Method | Endpoint | Auth / Limiter | Purpose |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/cod/send-otp` | `codIpRateLimiter`, `optionalAuth`, `codPhoneRateLimiter` | Generate 6-digit OTP, save pending COD order, send via Email & WhatsApp |
| `POST` | `/api/cod/verify-otp` | `codVerifyRateLimiter`, `optionalAuth` | Verify OTP (max 3 attempts), confirm COD order, fire emails & optional CAPI |

### Orders (`/api/orders` -> `backend/routes/order.routes.js` -> `customerOrder.controllers.js` & `order.controllers.js`)
| Method | Endpoint | Auth | Purpose |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/orders/track` & `/api/orders/track/:query` | Public | Track order by Razorpay `order_`/`pay_` or COD `cod_`/`cod_pay_cod_` ID |
| `GET` | `/api/orders/my` | `requireAuth` | Get logged-in user's orders |
| `GET` | `/api/orders/offers` | `requireAuth` | Get repeat-order offers for logged-in user |
| `POST` | `/api/orders/offers/claim` | `requireAuth` | Claim a repeat-order offer |
| `GET` | `/api/orders/buy-again` | `requireAuth` | List previously purchased products |
| `GET` | `/api/orders/` | `requireAuth`, `admin` | List all orders (admin) |
| `GET` | `/api/orders/:id` | `requireAuth`, `admin` | Get single order details (admin) |
| `PATCH` | `/api/orders/:id/status` | `requireAuth`, `admin` | Update order status & send customer status email |
| `PATCH` | `/api/orders/:id/expected-delivery` | `requireAuth`, `admin` | Update expected delivery date |
| `POST` | `/api/orders/:id/refund` | `requireAuth`, `admin` | Refund prepaid Razorpay order (or mark COD for manual refund) |

### Reviews (`/api/reviews` -> `backend/routes/review.routes.js` -> `review.controllers.js`)
| Method | Endpoint | Auth / Limiter | Purpose |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/reviews/` | `requireAuth`, rate limited (5/15m) | Submit product review |
| `GET` | `/api/reviews/:productId` | Public | Get reviews for a product |

### Wishlist (`/api/wishlist` -> `backend/routes/wishlist.routes.js` -> `wishlist.controllers.js`)
| Method | Endpoint | Auth | Purpose |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/wishlist/` | `requireAuth` | Get user's wishlist with computed review summaries |
| `POST` | `/api/wishlist/toggle` | `requireAuth` | Add/remove product from wishlist |

### Affiliates (`/api/affiliates` -> `backend/routes/affiliate.routes.js` -> `affiliate.controllers.js`)
| Method | Endpoint | Auth | Purpose |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/affiliates/register` | Public | Register an affiliate account/referral |
| `POST` | `/api/affiliates/track-click` | Public | Track referral click (stores IP/UA, increments `totalClicks`) |
| `GET` | `/api/affiliates/dashboard` | `requireAuth`, `affiliate` | Affiliate dashboard stats |
| `PATCH` | `/api/affiliates/conversions/:id` | `requireAuth`, `admin` | Update affiliate conversion status |
| `PATCH` | `/api/affiliates/:id` | `requireAuth`, `admin` | Update affiliate referral config |

### Blogs (`/api/blogs` & `/api/blog` -> `backend/routes/blog.routes.js` -> `blog.controllers.js`)
| Method | Endpoint | Auth / Middleware | Purpose |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/blogs/` & `/api/blogs/all` | `optionalAuth` (HTML visits redirect to `/blog`) | List published blog posts |
| `GET` | `/api/blogs/post/:slug` & `/api/blogs/:slug` | `optionalAuth` (HTML visits redirect to `/blog/:slug`) | Get single blog post by slug/ID |
| `POST` | `/api/blogs/create` | `requireAuth`, `admin` or `seoadmin`, Multer (`coverImage`) | Create blog post |
| `POST` | `/api/blogs/upload-image` | `requireAuth`, `admin` or `seoadmin`, Multer (`image`) | Upload inline editor image to Cloudinary |
| `PUT` | `/api/blogs/:id` & `/api/blogs/update/:id` | `requireAuth`, `admin` or `seoadmin`, Multer (`coverImage`) | Update blog post |
| `DELETE` | `/api/blogs/:id` & `/api/blogs/delete/:id` | `requireAuth`, `admin` or `seoadmin` | Delete blog post |

### FAQs (`/api/faqs` & `/api/faq` -> `backend/routes/faq.routes.js` -> `faq.controllers.js`)
| Method | Endpoint | Auth | Purpose |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/faqs/` | Public | Get active FAQs |
| `GET` | `/api/faqs/admin` | `requireAuth`, `admin` or `seoadmin` | Get all FAQs for admin |
| `POST` | `/api/faqs/` | `requireAuth`, `admin` or `seoadmin` | Create FAQ |
| `PUT` | `/api/faqs/:id` | `requireAuth`, `admin` or `seoadmin` | Update FAQ |
| `DELETE` | `/api/faqs/:id` | `requireAuth`, `admin` or `seoadmin` | Delete FAQ |

### Homepage Ingredients (`/api/homepage-ingredients` -> `backend/routes/homepageIngredients.routes.js` -> `homepageIngredients.controllers.js`)
| Method | Endpoint | Auth | Purpose |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/homepage-ingredients/` | Public | Get homepage ingredient cards & guide metadata |
| `PUT` | `/api/homepage-ingredients/` | `requireAuth`, `admin` or `seoadmin` | Update homepage ingredients |
| `POST` | `/api/homepage-ingredients/upload-signature` | `requireAuth`, `admin` or `seoadmin` | Generate Cloudinary upload signature |

### Chatbot, Leads & Contact Queries
| Method | Endpoint | Auth / Limiter | Controller | Purpose |
| :--- | :--- | :--- | :--- | :--- |
| `POST` | `/api/chatbot/message` | Rate limited (30/15m) | `chatbot.controller.js` | AI skincare assistant (Gemini + rule-based fallback + order lookup) |
| `POST` | `/api/chatbot/query` | Rate limited (5/15m) | `chatbot.controller.js` | Submit support query from chatbot |
| `POST` | `/api/lead/newlead` | Rate limited (5/15m) | `lead.controllers.js` | Capture lead or newsletter signup |
| `GET` | `/api/lead/` | `requireAuth`, `admin` | `lead.controllers.js` | List captured leads |
| `POST` | `/api/queries/` | Rate limited (5/15m) | `query.conrollers.js` | Submit contact form query |
| `GET` | `/api/queries/` | `requireAuth`, `admin` | `query.conrollers.js` | List contact queries |

### SSR, SEO & Utility Page Routes (`backend/index.js`)
- `GET /products` -> `renderProductListSsr` (`moreproduct.html`)
- `GET /product/:id` -> `renderProductSsr` (`product.html`)
- `GET /ingredients/:slug` -> `renderIngredientSsr` (`ingredient.html`)
- `GET /blog` -> `renderBlogListSsr` (`Blog.html`)
- `GET /blog/:slug` -> `renderBlogArticleSsr` (`post.html`)
- `GET /sitemap.xml` -> Dynamic XML sitemap (`sitemap.service.js`, falls back to `frontend/sitemap.xml`)
- `GET /robots.txt`, `GET /llms.txt`, `GET /llms-full.txt`
- `GET /about`, `/privacy-policy`, `/terms-and-conditions`, `/corporate-governance`, `/faq`, `/return-refund`, `/shipping-policy`, `/disclaimer`, `/grievance-officer`, `/certificates`, `/track-order`, `/account` (`X-Robots-Tag: noindex, nofollow`)

---

## 4. Environment Variables

Configure these in `.env` locally and in **Vercel Project Settings -> Environment Variables** (never commit secrets):

- **Core & Database:** `NODE_ENV`, `PORT`, `MONGO_URI`, `REDIS_URL`, `CLIENT_URL`
- **Auth & Admin:** `JWT_SECRET`, `JWT_EXPIRES_IN` (or `JWT_EXPIRE` / `JWT_EXPIRES`), `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `SEO_EMAIL`, `SEO_PASSWORD`
- **Email (SMTP):** `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `EMAIL_USER`, `EMAIL_PASS`, `EMAIL_FROM`, `EMAIL_REPLY_TO`
- **Payments (Razorpay):** `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`
- **COD & OTP:** `ENABLE_COD_CHECKOUT`, `COD_FEE_INR`, `COD_MAX_ORDER_INR`, `OTP_SECRET`, `OTP_EXPIRY_MINUTES`, `OTP_MAX_ATTEMPTS`
- **WhatsApp Cloud API (Optional COD OTP channel):** `WA_TOKEN` / `WHATSAPP_ACCESS_TOKEN`, `PHONE_NUMBER_ID` / `WHATSAPP_PHONE_NUMBER_ID`, `WA_TEMPLATE_NAME`, `WA_TEMPLATE_LANG` / `WHATSAPP_TEMPLATE_LANGUAGE`, `WA_API_VERSION` / `WHATSAPP_API_VERSION`
- **Analytics & Meta CAPI:** `META_PIXEL_ID`, `META_CAPI_ACCESS_TOKEN`, `META_GRAPH_API_VERSION`, `META_COD_PURCHASE_MODE` (`off` | `placed` | `delivered`), `META_TEST_EVENT_CODE` *(clear before production ads)*, `GTM_ID`, `GA_MEASUREMENT_ID`, `CLARITY_PROJECT_ID`
- **AI, Media & Integrations:** `GEMINI_API_KEY`, `GEMINI_MODEL`, `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`, `AFFILIATE_API_URL`, `GOOGLE_SHEET_WEBHOOK_URL`, `STOREFRONT_API_KEY`
- **Feature / Debug Flags:** `ENABLE_SAMPLE_REVIEWS` *(keep `false` in production)*, `INVENTORY_TRACKING_ENABLED`, `CSP_ENABLED`, `DEBUG_AUTH`

---

## 5. Development, Build & Test Commands

```bash
# Install dependencies
npm install

# Run backend locally with nodemon (port 5000 by default)
npm run dev

# Start production server
npm start

# Rebuild minified Tailwind CSS
npm run build:css

# Minify frontend/js/*.js -> *.min.js and update HTML <script> tags
npm run build:js

# Run backend test suite (Node built-in test runner)
npm test
```

### Database Maintenance Scripts (`scripts/`)
All database maintenance scripts run in **dry-run mode by default** and only write changes when `--apply` is passed (take a MongoDB backup before running `--apply`):

```bash
node scripts/migrate-ratings.mjs          # Dry-run product rating sync
node scripts/find-seed-reviews.mjs        # Dry-run seeded review scan
node scripts/audit-faqs.mjs               # Dry-run FAQ compliance audit
```
