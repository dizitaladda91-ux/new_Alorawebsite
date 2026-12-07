# Paid ads and analytics setup

The storefront is a custom Express/vanilla-JavaScript application using Razorpay.
Set these values in the production hosting environment (never commit live tokens):

- `GTM_ID`: the Google Tag Manager container ID (`GTM-...`).
- `GA_MEASUREMENT_ID`: the GA4 web stream measurement ID (`G-...`).
- `META_PIXEL_ID`: the Meta Pixel / dataset ID (public identifier).
- `META_CAPI_ACCESS_TOKEN`: the Meta Conversions API access token (secret).
- `META_GRAPH_API_VERSION`: optional Graph API version; defaults to `v25.0`.
- `META_TEST_EVENT_CODE`: optional Events Manager test code. Remove it after test events.
- `CLARITY_PROJECT_ID`: optional Microsoft Clarity project ID.

Optional analytics (GA4, GTM and Meta Pixel) load only after consent is accepted.
The checkout stores the consent decision and browser Meta identifiers with its
short-lived payment attempt. The server sends Purchase only after a captured
Razorpay payment is verified and an order is saved. Browser and server Purchase
share `purchase_<razorpay_payment_id>` as the deduplication event ID.
Clarity is also consent-gated. Affiliate tracking requires the external
`AFFILIATE_API_URL` and secret `STOREFRONT_API_KEY`; those credentials are not
available in this workspace.

## Meta domain verification

1. In Meta Business Suite / Business Settings, open Brand Safety and suitability,
   then Domains, and add `aloraradiance.com`.
2. Choose DNS verification (recommended) or the HTML meta-tag method. Add the
   exact record/tag Meta provides; do not guess a verification value.
3. Complete verification in Meta and confirm the verified domain is assigned to
   the correct business portfolio and ad account.
4. In Events Manager, add the Pixel/dataset ID and CAPI token, temporarily set
   `META_TEST_EVENT_CODE`, and confirm browser/server events and Purchase
   deduplication. Remove the test code afterwards.
5. In GA4, open Admin > Data streams to confirm the measurement ID. Use DebugView
   with GA Debugger or a debug session after deployment to confirm events.

Configure GA4 either directly with `GA_MEASUREMENT_ID` or through a GA4 tag in
GTM, not both, to avoid duplicate GA4 events. If GTM also loads marketing tags,
keep those tags consent-aware.
