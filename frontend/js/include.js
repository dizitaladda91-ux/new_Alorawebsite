function loadDiwaliEffects() {
    if (document.getElementById("alora-diwali-mode-script")) return;
    const script = document.createElement("script");
    script.id = "alora-diwali-mode-script";
    script.src = location.protocol === "file:" ? "./js/diwali-mode.js" : "/js/diwali-mode.js";
    document.head.appendChild(script);
}

loadDiwaliEffects();

window.togglePasswordVisibility = function(inputId, btn) {
    const input = document.getElementById(inputId);
    if (!input) return;
    const icon = btn ? btn.querySelector('i') : null;
    if (input.type === 'password') {
        input.type = 'text';
        if (icon) {
            icon.classList.remove('fa-eye');
            icon.classList.add('fa-eye-slash');
        }
    } else {
        input.type = 'password';
        if (icon) {
            icon.classList.remove('fa-eye-slash');
            icon.classList.add('fa-eye');
        }
    }
};

window.appendSchemaTemplate = function(type) {
    const textarea = document.getElementById('schema');
    if (!textarea) return;
    const templates = {
        article: {
            "@context": "https://schema.org",
            "@type": "BlogPosting",
            "headline": "Blog Title Here",
            "description": "Short summary of the blog post.",
            "author": { "@type": "Organization", "name": "Alora Radiance" }
        },
        faq: {
            "@context": "https://schema.org",
            "@type": "FAQPage",
            "mainEntity": [
                {
                    "@type": "Question",
                    "name": "What are the benefits of this product?",
                    "acceptedAnswer": { "@type": "Answer", "text": "Detailed answer explaining the benefits." }
                }
            ]
        },
        howto: {
            "@context": "https://schema.org",
            "@type": "HowTo",
            "name": "How to apply product effectively",
            "step": [
                { "@type": "HowToStep", "text": "Cleanse face gently with lukewarm water." },
                { "@type": "HowToStep", "text": "Apply 3 drops of serum and massage evenly." }
            ]
        }
    };
    const newObj = templates[type] || templates.article;
    const currentVal = textarea.value.trim();
    if (!currentVal) {
        textarea.value = JSON.stringify([newObj], null, 2);
    } else {
        try {
            let parsed = JSON.parse(currentVal);
            if (Array.isArray(parsed)) {
                parsed.push(newObj);
            } else if (typeof parsed === 'object' && parsed !== null) {
                parsed = [parsed, newObj];
            } else {
                parsed = [newObj];
            }
            textarea.value = JSON.stringify(parsed, null, 2);
        } catch (e) {
            textarea.value = JSON.stringify([newObj], null, 2);
        }
    }
};

async function loadPartial(selector, url) {
    const el = document.querySelector(selector);
    if (!el) return; 
    try {
        const res = await fetch(url, { cache: "no-cache" });
        if (!res.ok) throw new Error(`${url} not found (status ${res.status})`);
        const html = await res.text();
        el.innerHTML = html;
        if (location.protocol !== "file:") {
            el.querySelectorAll('img[src^="./static/"]').forEach(img => {
                img.src = img.getAttribute('src').replace(/^\.\/static\//, '/static/');
            });
        }
    } catch (err) {
        console.error("Partial load failed:", url, err);
    }
}

window.setupFaqToggle = function(container, button) {
    if (!container || !button) return;

    const faqCount = container.querySelectorAll(':scope > details').length;
    const isExpanded = container.classList.contains('faq-expanded');

    button.hidden = faqCount <= 4;
    button.setAttribute('aria-expanded', String(isExpanded));
    button.textContent = isExpanded ? 'View Less' : 'View More';
    button.onclick = () => {
        const expanded = container.classList.toggle('faq-expanded');
        button.setAttribute('aria-expanded', String(expanded));
        button.textContent = expanded ? 'View Less' : 'View More';
    };
};

async function refreshPageFaqs() {
    const container = document.getElementById('global-faq-list');
    if (!container) return;
    const toggle = document.getElementById('global-faq-toggle');
    container.className = "faq-list-collapsible flex flex-col gap-3.5 sm:gap-4 text-left";
    window.setupFaqToggle(container, toggle);

    const isLocal = location.hostname === "localhost" || location.hostname === "127.0.0.1" || location.protocol === "file:";
    const baseUrl = (window.BASE_URL !== undefined && window.BASE_URL !== null) ? window.BASE_URL : (isLocal ? "http://localhost:5000" : "");

    let pageCategory = "Landing Page";
    const path = (window.location.pathname || "").toLowerCase();

    if (path.includes("about") || path.includes("aboutus")) {
        pageCategory = "About Us";
    } else if (path.includes("product") || path.includes("moreproduct") || path.includes("cart") || path.includes("shop")) {
        pageCategory = "Shop / Products";
    } else if (path.includes("blog") || path.includes("post")) {
        pageCategory = "Blog Page";
    } else {
        pageCategory = "Landing Page";
    }

    const customSlot = document.querySelector("[data-faq-page]");
    if (customSlot && customSlot.getAttribute("data-faq-page")) {
        pageCategory = customSlot.getAttribute("data-faq-page");
    }

    try {
        const res = await fetch(`${baseUrl}/api/faqs?page=${encodeURIComponent(pageCategory)}`, { cache: "no-cache" });
        if (!res.ok) return;
        const data = await res.json();
        if (data && data.success && Array.isArray(data.data) && data.data.length > 0) {
            const escapeStr = str => !str ? '' : String(str).replace(/[&<>'"]/g, t => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[t] || t));
            const renderFaqCard = (faq, idx) => {
                const isOpen = idx === 0 ? "open" : "";
                return `
                    <details class="group bg-white p-4 sm:p-5 rounded-2xl border border-[#3B2418]/12 shadow-[0_2px_10px_rgba(59, 36, 24,0.04)] hover:border-[#D98E2B]/50 transition-all duration-300 open:shadow-md" ${isOpen}>
                        <summary class="flex justify-between items-center gap-3 font-heading font-bold text-[#3B2418] text-[14px] sm:text-[15px] cursor-pointer list-none select-none">
                            <span class="leading-snug">${escapeStr(faq.question)}</span>
                            <span class="w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-[#E8DEC8] text-[#205D96] flex items-center justify-center text-xs shrink-0 group-open:rotate-45 transition-transform duration-200">
                                <i class="fa-solid fa-plus"></i>
                            </span>
                        </summary>
                        <p class="text-xs sm:text-[13px] text-[#3B2418]/75 mt-3 pl-3.5 border-l-2 border-[#D98E2B] leading-relaxed font-body">
                            ${escapeStr(faq.answer)}
                        </p>
                    </details>
                `;
            };

            container.innerHTML = data.data.map((faq, idx) => renderFaqCard(faq, idx)).join('');
            container.classList.remove('faq-expanded');
            window.setupFaqToggle(container, toggle);
        }
    } catch (err) {
        // keep fallback HTML if fetch fails
    }
}
window.refreshPageFaqs = refreshPageFaqs;

async function loadAllPartials() {
    const isFile = location.protocol === "file:";
    const navUrl = isFile ? "./navbar.html" : "/navbar.html";
    const footerUrl = isFile ? "./footer.html" : "/footer.html";
    const faqUrl = isFile ? "./faq-section.html" : "/faq-section.html";
    const chatbotUrl = isFile ? "./chatbot.html" : "/chatbot.html";
    const chatbotJsUrl = isFile ? "./js/chatbot.js" : "/js/chatbot.js";

    const navPlaceholder = document.getElementById('navbar-placeholder');
    if (navPlaceholder) {
        if (!navPlaceholder.parentElement || navPlaceholder.parentElement.tagName !== 'HEADER') {
            navPlaceholder.classList.add('w-full');
        }
        await loadPartial("#navbar-placeholder", navUrl);
        if (typeof window.renderNavbarState === 'function') {
            window.renderNavbarState();
        }
    }

    const loadDeferredPartials = async () => {
        // Auto-inject and load FAQ section across all public customer pages
        // (Excluding single blog post pages, as requested)
        const footerPlaceholder = document.getElementById('footer-placeholder');
        const pathname = (window.location.pathname || "").toLowerCase();
        const isAdminOrAuth = pathname.includes('admin') || pathname.includes('login') || pathname.includes('register') || pathname.includes('forgot') || pathname.includes('reset');
        const hasProductFaq = !!document.getElementById('product-faq-section');
        const isSingleBlogPage = !!document.getElementById('blog-content-area') || !!document.getElementById('post-loader') || pathname.includes('post.html') || (/^\/blogs?\/[^\/]+/i.test(pathname) && !pathname.endsWith('/blog') && !pathname.endsWith('/blogs') && !pathname.endsWith('/blog.html'));
        
        let faqPlaceholder = document.getElementById('faq-placeholder');
        if (!faqPlaceholder && footerPlaceholder && !isAdminOrAuth && !hasProductFaq && !isSingleBlogPage) {
            faqPlaceholder = document.createElement('div');
            faqPlaceholder.id = 'faq-placeholder';
            footerPlaceholder.parentNode.insertBefore(faqPlaceholder, footerPlaceholder);
        }

        if (faqPlaceholder && !isSingleBlogPage) {
            await loadPartial("#faq-placeholder", faqUrl);
            await refreshPageFaqs();
        } else if (faqPlaceholder && isSingleBlogPage) {
            faqPlaceholder.remove();
        }

        await loadPartial("#footer-placeholder", footerUrl);

        const isPurchaseFlow = /(?:cart|checkout|payment)(?:\.html)?\/?$/.test(pathname);
        if (!isAdminOrAuth && !isPurchaseFlow) {
            let chatbotPlaceholder = document.getElementById("chatbot-placeholder");
            if (!chatbotPlaceholder) {
                chatbotPlaceholder = document.createElement("div");
                chatbotPlaceholder.id = "chatbot-placeholder";
                document.body.appendChild(chatbotPlaceholder);
            }
            await loadPartial("#chatbot-placeholder", chatbotUrl);
            if (!document.getElementById("alora-chatbot-script")) {
                const chatScript = document.createElement("script");
                chatScript.id = "alora-chatbot-script";
                chatScript.src = isFile ? "./js/chatbot.min.js" : "/js/chatbot.min.js";
                document.body.appendChild(chatScript);
            }
        }

        if (!isAdminOrAuth && !document.getElementById("alora-lead-script")) {
            const isFile = location.protocol === "file:";
            const leadScript = document.createElement("script");
            leadScript.id = "alora-lead-script";
            leadScript.type = "module";
            leadScript.src = isFile ? "./js/lead.min.js" : "/js/lead.min.js";
            document.body.appendChild(leadScript);
        }
        document.dispatchEvent(new Event("partialsLoaded"));
    };

    if ('requestIdleCallback' in window) {
        requestIdleCallback(loadDeferredPartials);
    } else {
        setTimeout(loadDeferredPartials, 1200);
    }
}

function loadGtmScript(gtmId) {
    if (!gtmId || !/^GTM-[A-Z0-9]+$/i.test(gtmId.trim())) return;
    const cleanId = gtmId.trim().toUpperCase();
    if (window._gtmInitialized === cleanId) return;
    window._gtmInitialized = cleanId;
    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push({
        'gtm.start': new Date().getTime(),
        event: 'gtm.js'
    });
    const headScript = document.createElement("script");
    headScript.async = true;
    headScript.src = `https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(cleanId)}`;
    document.head.appendChild(headScript);
    const noscript = document.createElement("noscript");
    const iframe = document.createElement("iframe");
    iframe.src = `https://www.googletagmanager.com/ns.html?id=${encodeURIComponent(cleanId)}`;
    iframe.height = "0";
    iframe.width = "0";
    iframe.style.cssText = "display:none;visibility:hidden";
    noscript.appendChild(iframe);
    if (document.body) {
        document.body.insertBefore(noscript, document.body.firstChild);
    } else {
        document.addEventListener("DOMContentLoaded", () => {
            document.body.insertBefore(noscript, document.body.firstChild);
        });
    }
}

function initGoogleTagManager() {
    if (localStorage.getItem("alora_cookie_consent") !== "granted") return;
    if (window.GTM_ID) {
        loadGtmScript(window.GTM_ID);
        return;
    }
    const isLocal = location.hostname === "localhost" || location.hostname === "127.0.0.1" || location.protocol === "file:";
    const baseUrl = (window.BASE_URL !== undefined && window.BASE_URL !== null) 
        ? window.BASE_URL 
        : (isLocal ? "http://localhost:5000" : "");
    fetch(`${baseUrl}/api/config/gtm`)
        .then((res) => res.ok ? res.json() : null)
        .then((data) => {
            if (data?.gtmId) {
                loadGtmScript(data.gtmId);
            }
        })
        .catch(() => {});
}
document.addEventListener("aloraAnalyticsConsentGranted", initGoogleTagManager);

function showReferralBanner(code, discountPercent) {
    if (!code || window.self !== window.top) return;
    let banner = document.getElementById("alora-referral-banner");
    if (!banner) {
        banner = document.createElement("div");
        banner.id = "alora-referral-banner";
        banner.className = "bg-[#3B2418] text-white text-xs py-2.5 px-4 text-center font-medium flex items-center justify-center gap-2 relative z-50 shadow-md border-b border-amber-900/40";
        document.body.prepend(banner);
    }
    banner.innerHTML = `
        <span>🎉 <strong>Special Offer Active!</strong> Referral Code <span class="font-mono bg-white/20 px-1.5 py-0.5 rounded font-bold">${code}</span> applied — <strong>${discountPercent}% OFF</strong> on your order!</span>
        <button onclick="document.getElementById('alora-referral-banner').remove()" class="ml-2 text-white/80 hover:text-white text-sm focus:outline-none" title="Dismiss">&times;</button>
    `;
}

function trackReferralFromUrl() {
    if (window.self !== window.top) return;
    const params = new URLSearchParams(window.location.search);
    const pathMatch = window.location.pathname.match(/^\/ref\/([^/?#]+)\/?$/i);
    const rawCode = pathMatch?.[1] || params.get("ref") || params.get("aff") || params.get("referral") || params.get("code") || params.get("affiliate");
    if (!rawCode || !/^[a-z0-9_-]{5,64}$/i.test(rawCode)) {
        return;
    }
    const normalizedCode = rawCode.toUpperCase();
    let existing = null;
    try { existing = JSON.parse(sessionStorage.getItem("aloraReferral") || "null"); } catch {  }
    if (existing?.referralCode === normalizedCode && existing?.clickId) {
        return;
    }
    const isLocal = location.hostname === "localhost" || location.hostname === "127.0.0.1" || location.protocol === "file:";
    const baseUrl = (window.BASE_URL !== undefined && window.BASE_URL !== null) 
        ? window.BASE_URL 
        : (isLocal ? "http://localhost:5000" : "");
    fetch(`${baseUrl}/api/affiliates/track-click`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: normalizedCode, landingPage: `${location.pathname}${location.search}` })
    }).then(async (response) => {
        if (!response.ok) {
            sessionStorage.removeItem("aloraReferral");
            const existingBanner = document.getElementById("alora-referral-banner");
            if (existingBanner) existingBanner.remove();
            console.warn(`Referral code '${normalizedCode}' is invalid or inactive.`);
            return;
        }
        const data = await response.json();
        const clickId = data.clickId || null;
        const discountPercent = Number(data.discountPercent) || 0;
        if (!clickId || discountPercent <= 0) throw new Error("Affiliate tracking response was incomplete.");
        sessionStorage.setItem("aloraReferral", JSON.stringify({
            referralCode: normalizedCode,
            clickId,
            discountPercent
        }));
        showReferralBanner(normalizedCode, discountPercent);
        if (typeof window.recalculateBill === "function") {
            window.recalculateBill();
        }
    }).catch((error) => {
        console.warn("Referral tracking network notice:", error.message);
    });
}

window.showReferralBanner = showReferralBanner;

document.addEventListener("submit", async (e) => {
    const form = e.target;
    if (!form || form.id !== "footer-newsletter-form") return;
    e.preventDefault();
    const emailInput = document.getElementById("footer-newsletter-email");
    const statusEl = document.getElementById("footer-newsletter-status");
    const btn = document.getElementById("footer-newsletter-btn");
    const email = emailInput?.value?.trim() || "";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        if (statusEl) {
            statusEl.textContent = "Please enter a valid email address.";
            statusEl.className = "text-[11px] font-semibold text-rose-700 block";
        }
        return;
    }
    if (btn) btn.disabled = true;
    try {
        const isLocal = location.hostname === "localhost" || location.hostname === "127.0.0.1" || location.protocol === "file:";
        const baseUrl = (window.BASE_URL !== undefined && window.BASE_URL !== null) ? window.BASE_URL : (isLocal ? "http://localhost:5000" : "");
        const res = await fetch(`${baseUrl}/api/lead/newlead`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email, source: "newsletter", marketingConsent: true })
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.success) {
            if (statusEl) {
                statusEl.textContent = data.message || "Thank you for subscribing!";
                statusEl.className = "text-[11px] font-semibold text-emerald-700 block";
            }
            if (emailInput) emailInput.value = "";
        } else if (statusEl) {
            statusEl.textContent = data.error || data.message || "Could not subscribe right now.";
            statusEl.className = "text-[11px] font-semibold text-rose-700 block";
        }
    } catch {
        if (statusEl) {
            statusEl.textContent = "Network error. Please try again.";
            statusEl.className = "text-[11px] font-semibold text-rose-700 block";
        }
    } finally {
        if (btn) btn.disabled = false;
    }
});
window.loadGtmScript = loadGtmScript;

const ensureAnalyticsScript = () => {
    if (!document.getElementById("alora-analytics-js")) {
        const s = document.createElement("script");
        s.id = "alora-analytics-js";
        s.src = (location.protocol === "file:") ? "./js/analytics.min.js" : "/js/analytics.min.js";
        (document.head || document.body).appendChild(s);
    }
};

const initNonCriticalServices = () => {
    initGoogleTagManager();
    trackReferralFromUrl();
    ensureAnalyticsScript();
};

ensureAnalyticsScript();
loadAllPartials();

if ('requestIdleCallback' in window) {
    requestIdleCallback(initNonCriticalServices, { timeout: 750 });
} else {
    setTimeout(initNonCriticalServices, 100);
}
