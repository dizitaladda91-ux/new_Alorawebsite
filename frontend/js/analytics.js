/**
 * Alora Radiance - Google Analytics 4 (GA4), GTM, Meta Pixel, Clarity & Cookie Consent Tracker
 * Handles visitor analytics, page views, CTA interactions, and GDPR/Privacy consent.
 *
 * Testing Meta Pixel + CAPI deduplication:
 * 1. Set META_TEST_EVENT_CODE in your environment (e.g., TEST12345) and restart/redeploy.
 * 2. Accept the cookie banner on the storefront and complete a test Razorpay order.
 * 3. Open Meta Events Manager -> Test Events: verify browser Purchase and server CAPI Purchase
 *    share the same event_id (`purchase_<razorpay_payment_id>`) and show as "Deduplicated".
 * 4. Remove META_TEST_EVENT_CODE before launching live ads.
 */

const analyticsSafeUrl = new URL(window.location.href);
if (analyticsSafeUrl.searchParams.has('token')) {
  analyticsSafeUrl.searchParams.delete('token');
  history.replaceState(null, '', analyticsSafeUrl.pathname + analyticsSafeUrl.search + analyticsSafeUrl.hash);
}

(function () {
  const CONSENT_KEY = 'alora_cookie_consent';
  const PURCHASE_DEDUPE_PREFIX = 'alora_purchase_tracked_';

  // Global helper function for manual event tracking
  window.trackEvent = function (eventName, eventParams = {}) {
    if (typeof window.gtag === 'function') {
      window.gtag('event', eventName, eventParams);
      if (location.hostname === 'localhost' || location.hostname === '127.0.0.1') {
        console.log(`[GA4 Event] ${eventName}`, eventParams);
      }
    }
  };

  const metaEventToGa4 = {
    PageView: 'page_view', ViewContent: 'view_item', AddToCart: 'add_to_cart',
    InitiateCheckout: 'begin_checkout', Purchase: 'purchase'
  };
  const pendingPixelEvents = [];
  let pixelReady = false;
  let pageViewNavigationHooksInstalled = false;

  const CAPI_BROWSER_EVENTS = new Set(['PageView', 'ViewContent', 'AddToCart', 'InitiateCheckout']);
  const generateMetaEventId = (prefix) => `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

  function getMetaCustomerMatchFields() {
    let email = document.getElementById('custEmail')?.value?.trim()?.toLowerCase() || '';
    let phone = document.getElementById('custPhone')?.value?.trim() || '';
    if (!email || !phone) {
      try {
        const rawUser = localStorage.getItem('user') || sessionStorage.getItem('user');
        if (rawUser) {
          const user = JSON.parse(rawUser);
          if (!email && user?.email) email = String(user.email).trim().toLowerCase();
          if (!phone && user?.phone) phone = String(user.phone).trim();
        }
      } catch (_) {}
    }
    return { customerEmail: email, customerPhone: phone };
  }

  function forwardMetaCapiEvent(eventName, eventId, eventParams = {}) {
    if (!CAPI_BROWSER_EVENTS.has(eventName) || !eventId) return;
    const readCookie = (name) => document.cookie.split('; ').find((part) => part.startsWith(`${name}=`))?.slice(name.length + 1) || '';
    const apiBase = typeof window.BASE_URL === 'string' ? window.BASE_URL : '';
    const { customerEmail, customerPhone } = getMetaCustomerMatchFields();
    let fbc = readCookie('_fbc');
    if (!fbc) {
      const fbclid = new URLSearchParams(window.location.search).get('fbclid');
      if (fbclid) {
        fbc = `fb.1.${Date.now()}.${fbclid}`;
      }
    }
    fetch(`${apiBase}/api/analytics/meta-event`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
      credentials: 'include',
      body: JSON.stringify({
        eventName,
        eventId,
        eventParams,
        eventSourceUrl: window.location.href,
        fbp: readCookie('_fbp'),
        fbc,
        ...(customerEmail ? { customerEmail } : {}),
        ...(customerPhone ? { customerPhone } : {})
      })
    }).catch(() => {});
  }

  function trackMetaPageView(force = false) {
    if (!pixelReady || typeof window.fbq !== 'function') return;
    const pageKey = `${window.location.pathname}${window.location.search}`;
    if (!force && window._aloraLastMetaPageView === pageKey) return;
    window._aloraLastMetaPageView = pageKey;
    const pvEventId = generateMetaEventId('pv');
    window.fbq('track', 'PageView', {}, { eventID: pvEventId });
    forwardMetaCapiEvent('PageView', pvEventId, {});
  }

  function installMetaPageViewNavigationHooks() {
    if (pageViewNavigationHooksInstalled) return;
    pageViewNavigationHooksInstalled = true;

    const originalPushState = window.history.pushState;
    window.history.pushState = function (...args) {
      const result = originalPushState.apply(this, args);
      trackMetaPageView();
      return result;
    };

    window.addEventListener('popstate', () => trackMetaPageView());
    window.addEventListener('pageshow', (event) => {
      if (event.persisted) trackMetaPageView(true);
    });
  }

  window.trackMarketingEvent = function (eventName, eventParams = {}, eventId = '') {
    if (localStorage.getItem(CONSENT_KEY) === 'denied') return;
    const ga4EventName = metaEventToGa4[eventName];
    if (ga4EventName && typeof window.gtag === 'function') {
      const gaParams = { ...eventParams };
      if (eventName === 'Purchase' && gaParams.razorpay_payment_id) {
        gaParams.transaction_id = gaParams.razorpay_payment_id;
        delete gaParams.razorpay_payment_id;
      }
      window.gtag('event', ga4EventName, gaParams);
    }
    const resolvedEventId = String(eventId || '').trim() || generateMetaEventId(eventName.toLowerCase());
    if (pixelReady && typeof window.fbq === 'function') {
      window.fbq('track', eventName, eventParams, { eventID: resolvedEventId });
    } else if (pendingPixelEvents.length < 20) {
      pendingPixelEvents.push({ eventName, eventParams, eventId: resolvedEventId });
    }

    forwardMetaCapiEvent(eventName, resolvedEventId, eventParams);
  };

  window.trackPurchaseOnce = function (orderOrPaymentKey, eventParams = {}, eventId = '') {
    const cleanKey = String(orderOrPaymentKey || '').trim();
    if (!cleanKey) return false;
    const storageKey = PURCHASE_DEDUPE_PREFIX + cleanKey;
    try {
      if (localStorage.getItem(storageKey) === '1') return false;
      localStorage.setItem(storageKey, '1');
    } catch (_) {}
    window.trackMarketingEvent('Purchase', {
      ...eventParams,
      value: Number(eventParams.value) || 0,
      currency: eventParams.currency || 'INR'
    }, eventId || `order_${cleanKey}`);
    return true;
  };
  window.dispatchEvent(new Event('aloraAnalyticsReady'));

  function loadMetaPixel(pixelId) {
    if (!pixelId || !/^\d{5,30}$/.test(String(pixelId))) return;
    if (window._aloraMetaPixelId !== pixelId) {
      window._aloraMetaPixelId = pixelId;
      (function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)})(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');
      window.fbq('init', pixelId);
    }
    pixelReady = true;
    trackMetaPageView();
    installMetaPageViewNavigationHooks();
    while (pendingPixelEvents.length) {
      const event = pendingPixelEvents.shift();
      window.fbq('track', event.eventName, event.eventParams, event.eventId ? { eventID: event.eventId } : undefined);
    }
  }

  function loadGtm(gtmId) {
    if (!gtmId || !/^GTM-[A-Z0-9]+$/i.test(String(gtmId).trim()) || window._aloraGtmId === gtmId) return;
    window._aloraGtmId = gtmId;
    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push({ 'gtm.start': new Date().getTime(), event: 'gtm.js' });
    const script = document.createElement('script');
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(gtmId)}`;
    document.head.appendChild(script);
  }

  function startMeasurement(config = {}) {
    if (config.gtmId) loadGtm(config.gtmId);
    if (config.gaMeasurementId) loadGa4(config.gaMeasurementId);
    if (config.metaPixelId) loadMetaPixel(config.metaPixelId);
    loadClarity(config.clarityProjectId);
    window.dispatchEvent(new Event('aloraAnalyticsConsentGranted'));
  }

  function loadClarity(projectId) {
    if (!projectId || !/^[a-z0-9]{6,20}$/i.test(projectId) || window._aloraClarityProjectId === projectId) return;
    window._aloraClarityProjectId = projectId;
    (function(c,l,a,r,i,t,y){c[a]=c[a]||function(){(c[a].q=c[a].q||[]).push(arguments)};t=l.createElement(r);t.async=1;t.src='https://www.clarity.ms/tag/'+i;y=l.getElementsByTagName(r)[0];y.parentNode.insertBefore(t,y)})(window,document,'clarity','script',projectId);
  }

  /**
   * Inject Google Analytics 4 script tag and configure measurement ID
   */
  function loadGa4(measurementId) {
    if (!measurementId || measurementId === '[MEASUREMENT_ID]') return;
    if (window._ga4Initialized) return;
    window._ga4Initialized = true;

    window.dataLayer = window.dataLayer || [];
    function gtag() {
      window.dataLayer.push(arguments);
    }
    window.gtag = gtag;

    gtag('js', new Date());

    // Configure GA4
    gtag('config', measurementId, {
      send_page_view: true,
      page_path: window.location.pathname + window.location.search,
      page_title: document.title,
    });

    // Inject remote script
    const script = document.createElement('script');
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(measurementId)}`;
    document.head.appendChild(script);

    attachAutoInteractions();
  }

  /**
   * Automatic tracking for high-value user actions (Cart, Tracking, Checkout, Contact)
   */
  function attachAutoInteractions() {
    document.addEventListener('click', (e) => {
      const target = e.target.closest('button, a');
      if (!target) return;

      const text = (target.textContent || '').trim().toLowerCase();
      const id = target.id || '';
      const classes = target.className || '';

      // 1. Add to Cart
      if (
        id.includes('add-to-cart') ||
        classes.includes('add-to-cart') ||
        classes.includes('btn-add-to-cart') ||
        text.includes('add to bag') ||
        text.includes('add to cart')
      ) {
        const productTitle = document.querySelector('h1')?.textContent?.trim() || 'Product';
        window.trackEvent('add_to_cart', {
          item_name: productTitle,
          page_location: window.location.href,
        });
      }

      // 2. Buy Now / Checkout
      if (
        id.includes('buy-now') ||
        classes.includes('buy-now') ||
        text.includes('buy now') ||
        text.includes('proceed to checkout')
      ) {
        window.trackEvent('begin_checkout', {
          page_location: window.location.href,
        });
      }

      // 3. Order Tracking Click
      if (id === 'track-btn' || text.includes('track status') || text.includes('track order')) {
        const trackInput = document.getElementById('track-input');
        window.trackEvent('track_order_lookup', {
          has_query: Boolean(trackInput && trackInput.value.trim()),
        });
      }

      // 4. WhatsApp / Phone Contact Click
      const href = target.getAttribute('href') || '';
      if (href.startsWith('https://wa.me') || href.includes('whatsapp.com')) {
        window.trackEvent('contact_whatsapp', {
          source_page: window.location.pathname,
        });
      } else if (href.startsWith('tel:')) {
        window.trackEvent('contact_phone_call', {
          phone: href.replace('tel:', ''),
        });
      }
    }, { passive: true });
  }

  /**
   * Render stylish, lightweight cookie consent banner
   */
  function showCookieConsentBanner(onAccept) {
    if (document.getElementById('alora-cookie-banner')) return;

    const banner = document.createElement('div');
    banner.id = 'alora-cookie-banner';
    banner.style.cssText = `
      position: fixed;
      bottom: 20px;
      left: 20px;
      right: 20px;
      max-width: 480px;
      margin: 0 auto;
      background: #3B2418;
      color: #F2EBDA;
      padding: 16px 20px;
      border-radius: 16px;
      box-shadow: 0 12px 30px rgba(0,0,0,0.3);
      z-index: 999999;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      font-size: 13px;
      line-height: 1.5;
      border: 1px solid rgba(236, 228, 206, 0.2);
      transform: translateY(100px);
      opacity: 0;
      transition: all 0.4s cubic-bezier(0.16, 1, 0.3, 1);
    `;

    banner.innerHTML = `
      <div style="display: flex; flex-direction: column; gap: 12px;">
        <div style="display: flex; align-items: flex-start; gap: 10px;">
          <span style="font-size: 18px; line-height: 1;">✨</span>
          <div>
            <strong style="display: block; font-size: 13px; color: #F2EBDA; margin-bottom: 2px;">Privacy & Analytics</strong>
          <span style="color: #D3CEBF; font-size: 12px;">With your consent, we use GA4, Meta Pixel and Microsoft Clarity to understand site use and ad performance. You can decline optional tracking.</span>
          </div>
        </div>
        <div style="display: flex; gap: 10px; justify-content: flex-end; align-items: center; border-top: 1px solid rgba(255,255,255,0.1); padding-top: 10px;">
          <button id="alora-cookie-decline" style="background: transparent; color: #D3CEBF; border: 1px solid #555; padding: 6px 14px; border-radius: 8px; cursor: pointer; font-size: 12px; transition: background 0.2s;">Decline</button>
          <button id="alora-cookie-accept" style="background: #C5A880; color: #3B2418; border: none; padding: 6px 18px; border-radius: 8px; font-weight: 600; cursor: pointer; font-size: 12px; transition: opacity 0.2s;">Accept</button>
        </div>
      </div>
    `;

    document.body.appendChild(banner);

    // Smooth entrance
    requestAnimationFrame(() => {
      banner.style.transform = 'translateY(0)';
      banner.style.opacity = '1';
    });

    const removeBanner = () => {
      banner.style.transform = 'translateY(100px)';
      banner.style.opacity = '0';
      setTimeout(() => banner.remove(), 400);
    };

    document.getElementById('alora-cookie-accept')?.addEventListener('click', () => {
      localStorage.setItem(CONSENT_KEY, 'granted');
      removeBanner();
      if (typeof onAccept === 'function') onAccept();
    });

    const previouslyActive = localStorage.getItem(CONSENT_KEY) !== 'denied';
    document.getElementById('alora-cookie-decline')?.addEventListener('click', () => {
      localStorage.setItem(CONSENT_KEY, 'denied');
      removeBanner();
      if (previouslyActive) window.setTimeout(() => window.location.reload(), 420);
    });
  }

  /**
   * Main initializer: fetches measurement ID, checks consent, and starts tracking
   */
  async function initAnalytics() {
    // 1. Get Measurement ID (from window or backend config)
    let measurementConfig = {
      gaMeasurementId: window.GA_MEASUREMENT_ID || '',
      metaPixelId: window.META_PIXEL_ID || ''
    };

    if (!measurementConfig.gaMeasurementId || !measurementConfig.metaPixelId) {
      const isLocal = location.hostname === 'localhost' || location.hostname === '127.0.0.1' || location.protocol === 'file:';
      const baseUrl = (window.BASE_URL !== undefined && window.BASE_URL !== null)
        ? window.BASE_URL
        : (isLocal ? 'http://localhost:5000' : '');

      try {
        const res = await fetch(`${baseUrl}/api/config/analytics`);
        if (res.ok) {
          const data = await res.json();
          measurementConfig = {
            ...measurementConfig,
            ...data
          };
        }
      } catch (err) {
        // Silently fail if offline or config endpoint fails
      }
    }

    if (!measurementConfig.gaMeasurementId && !measurementConfig.metaPixelId && !measurementConfig.clarityProjectId) return;

    // 2. Check Cookie Consent (active by default unless visitor explicitly declines)
    const consent = localStorage.getItem(CONSENT_KEY);

    if (consent === 'denied') {
      return;
    }

    startMeasurement(measurementConfig);
    if (consent !== 'granted') {
      if (document.body) {
        showCookieConsentBanner();
      } else {
        document.addEventListener('DOMContentLoaded', () => showCookieConsentBanner(), { once: true });
      }
    }
  }

  // Expose to window
  window.initAnalytics = initAnalytics;
  window.loadGa4 = loadGa4;
  window.loadMetaPixel = loadMetaPixel;
  window.openAloraCookieSettings = () => {
    localStorage.removeItem(CONSENT_KEY);
    initAnalytics();
  };

  initAnalytics();
})();
