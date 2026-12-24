import BASE_URL, { getAuthHeaders, getImageUrl, getProductUrl } from "./config.js";
import { performLogout } from "./authChannel.js";
import { fetchUserWishlist, toggleProductWishlist } from "./wishlist.js";
import { showCartAddedToast } from "./toast.js";

const escapeHtml = (value = "") => String(value).replace(/[&<>'"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" }[char]));
const money = (value) => `₹${Number(value || 0).toLocaleString("en-IN", { minimumFractionDigits: 0 })}`;

let cachedOrders = [];
let activeOrderFilter = "all";

// ==========================================
// 1. TAB NAVIGATION CONTROLLER
// ==========================================
export function switchAccountTab(tabName) {
    const validTabs = ["orders", "offers", "track", "buy-again", "wishlist", "profile"];
    if (!validTabs.includes(tabName)) tabName = "orders";

    // Update Tab Buttons (Desktop & Mobile)
    document.querySelectorAll("[data-tab-target]").forEach(btn => {
        if (btn.dataset.tabTarget === tabName) {
            btn.classList.add("active");
        } else {
            btn.classList.remove("active");
        }
    });

    // Toggle Content Panels
    document.querySelectorAll(".account-panel").forEach(panel => {
        panel.classList.add("hidden");
    });

    const targetPanel = document.getElementById(`panel-${tabName}`);
    if (targetPanel) {
        targetPanel.classList.remove("hidden");
    }

    // Update URL hash without jumping
    if (window.location.hash !== `#${tabName}`) {
        history.replaceState(null, null, `#${tabName}`);
    }

    // Trigger tab-specific loader
    if (tabName === "orders") loadMyOrders();
    else if (tabName === "offers") loadMyOffers();
    else if (tabName === "track") initTrackOrderPanel();
    else if (tabName === "buy-again") loadBuyAgainItems();
    else if (tabName === "wishlist") loadWishlistTab();
    else if (tabName === "profile") loadProfileDetails();
}

window.switchAccountTab = switchAccountTab;

// ==========================================
// 2. TOAST NOTIFICATIONS
// ==========================================
export function showToast(message, type = "success") {
    const toast = document.getElementById("account-toast");
    const toastText = document.getElementById("account-toast-text");
    if (!toast || !toastText) return;

    toastText.innerText = message;
    toast.className = `rounded-2xl p-4 text-xs sm:text-sm font-semibold flex items-center justify-between gap-3 shadow-md transition-all duration-300 ${
        type === "success" 
            ? "bg-emerald-50 text-emerald-900 border border-emerald-300" 
            : type === "error"
            ? "bg-rose-50 text-rose-900 border border-rose-300"
            : "bg-amber-50 text-amber-900 border border-amber-300"
    }`;
    toast.classList.remove("hidden");

    setTimeout(() => {
        toast.classList.add("hidden");
    }, 4500);
}
window.showToastNotification = showToast;

// ==========================================
// 3. TAB 1: MY ORDERS & TRACKING
// ==========================================
const orderStatusInfo = (status) => {
    const states = {
        paid: ["Order Confirmed", "Your payment is confirmed. We will prepare your package shortly.", 0],
        confirmed: ["Order Confirmed", "Your Cash on Delivery order is confirmed. We will prepare your package shortly.", 0],
        pending_verification: ["Confirmation Pending", "Your Cash on Delivery order is awaiting confirmation.", -1],
        processing: ["Processing & Formulation", "Our lab is packaging your fresh skincare ritual.", 1],
        packed: ["Packed & Sealed", "Your luxury parcel has been sealed and handed to courier.", 2],
        shipped: ["Dispatched / In Transit", "Your package is on its way to your delivery address.", 3],
        delivered: ["Delivered", "Your package has been successfully delivered.", 4],
        cancelled: ["Cancelled", "This order was cancelled.", -1],
        canceled: ["Cancelled", "This order was cancelled.", -1],
        failed: ["Cancelled", "Payment was not completed for this order.", -1],
        refunded: ["Refunded", "Your payment has been refunded to the source account.", -1]
    };
    const [label, message, step] = states[String(status || "paid").toLowerCase()] || states.paid;
    return { label, message, step };
};

const isCancelledOrder = (order) => {
    const status = String(order.orderStatus || order.status || "").toLowerCase();
    const paymentStatus = String(order.paymentStatus || "").toLowerCase();
    return ["cancelled", "canceled"].includes(status) || paymentStatus === "failed";
};

const getDisplayOrderStatus = (order) => isCancelledOrder(order)
    ? (String(order.paymentStatus || "").toLowerCase() === "failed" && !["cancelled", "canceled"].includes(String(order.orderStatus || order.status || "").toLowerCase()) ? "failed" : "cancelled")
    : (order.orderStatus || order.status || "paid");

const renderProgressStepper = (step) => {
    if (step < 0) return "";
    const stages = ["Booked", "Processing", "Packed", "Shipped", "Delivered"];
    return `
    <div class="grid grid-cols-5 gap-1 mt-4">
        ${stages.map((stage, index) => `
            <div class="text-center">
                <div class="h-1.5 rounded-full ${index <= step ? "bg-[#3B2418]" : "bg-stone-200"} transition-all"></div>
                <p class="mt-1.5 text-[9px] sm:text-[10px] ${index <= step ? "text-[#3B2418] font-bold" : "text-stone-400"}">${stage}</p>
            </div>
        `).join("")}
    </div>`;
};

async function loadMyOrders() {
    const loader = document.getElementById("orders-loader");
    const container = document.getElementById("orders-container");
    const emptyState = document.getElementById("orders-empty-state");
    if (!container) return;

    if (loader) loader.classList.remove("hidden");
    if (emptyState) emptyState.classList.add("hidden");

    try {
        const response = await fetch(`${BASE_URL}/api/orders/my`, { 
            headers: getAuthHeaders(), 
            credentials: "include" 
        });

        if (response.status === 401) {
            window.location.href = "./login.html";
            return;
        }

        const result = await response.json();
        if (!response.ok || !result.success) throw new Error(result.message || "Could not load your orders.");

        cachedOrders = result.data || [];
        const orderCount = document.getElementById("account-orders-count");
        const activeCount = document.getElementById("account-active-orders");
        if (orderCount) orderCount.textContent = cachedOrders.length.toLocaleString();
        if (activeCount) {
            const activeStatuses = new Set(["delivered", "refunded"]);
            activeCount.textContent = cachedOrders.filter(order => !activeStatuses.has(String(order.orderStatus || order.status || "").toLowerCase()) && !isCancelledOrder(order)).length.toLocaleString();
        }
        if (loader) loader.classList.add("hidden");

        renderFilteredOrders();
    } catch (error) {
        if (loader) loader.innerHTML = `<p class="text-rose-600 text-sm font-semibold">${escapeHtml(error.message)}</p>`;
    }
}

export function filterOrders(type, btnEl) {
    activeOrderFilter = type;
    document.querySelectorAll(".order-filter-btn").forEach(btn => {
        btn.className = "order-filter-btn px-3 py-1.5 rounded-lg text-stone-600 hover:text-stone-900 transition cursor-pointer";
    });
    if (btnEl) {
        btnEl.className = "order-filter-btn px-3 py-1.5 rounded-lg bg-[#3B2418] text-white font-bold transition";
    }
    renderFilteredOrders();
}
window.filterOrders = filterOrders;

function renderFilteredOrders() {
    const container = document.getElementById("orders-container");
    const emptyState = document.getElementById("orders-empty-state");
    if (!container) return;

    let list = cachedOrders;
    if (activeOrderFilter === "active") {
        list = cachedOrders.filter(o => !["delivered", "refunded"].includes(String(o.orderStatus || o.status || "").toLowerCase()) && !isCancelledOrder(o));
    } else if (activeOrderFilter === "delivered") {
        list = cachedOrders.filter(o => String(o.orderStatus || o.status || "").toLowerCase() === "delivered");
    } else if (activeOrderFilter === "cancelled") {
        list = cachedOrders.filter(isCancelledOrder);
    }

    if (!list.length) {
        container.innerHTML = "";
        if (emptyState) {
            const isCancelledFilter = activeOrderFilter === "cancelled";
            const title = document.getElementById("orders-empty-title");
            const message = document.getElementById("orders-empty-message");
            const link = document.getElementById("orders-empty-link");
            if (title) title.textContent = isCancelledFilter ? "No cancelled orders" : "No orders placed yet";
            if (message) message.textContent = isCancelledFilter ? "Orders you cancel or payments that were not completed will appear here." : "Discover our gentle skincare essentials and place your first order today.";
            if (link) link.classList.toggle("hidden", isCancelledFilter);
            emptyState.classList.remove("hidden");
        }
        return;
    }

    if (emptyState) emptyState.classList.add("hidden");

    container.innerHTML = list.map(order => {
        const status = orderStatusInfo(getDisplayOrderStatus(order));
        const isPaid = String(order.paymentStatus || "").toLowerCase() === "paid";
        const expectedDelivery = order.expectedDeliveryDate 
            ? new Date(order.expectedDeliveryDate).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) 
            : "2–4 Business Days";
        const orderDate = new Date(order.createdAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
        const trackingNumber = String(order.trackingNumber || "").trim();
        const courierLink = String(order.courierLink || "").trim();
        const trackingDetails = trackingNumber || courierLink ? `
            <div class="mt-3 pt-3 border-t border-[#ECE4CE] text-xs">
                <p class="font-bold text-slate-800 flex items-center gap-1.5"><i class="fa-solid fa-location-dot text-[#3B2418]"></i> Tracking details</p>
                ${trackingNumber ? `<p class="mt-1 text-stone-600">Tracking number: <span class="font-mono font-bold text-slate-800 select-all">${escapeHtml(trackingNumber)}</span></p>` : ""}
                ${courierLink ? `<a href="${escapeHtml(courierLink)}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 mt-2 font-bold text-[#3B2418] hover:underline">Track shipment <i class="fa-solid fa-arrow-up-right-from-square text-[10px]"></i></a>` : ""}
            </div>` : "";

        return `
        <article class="bg-[#F2EBDA]/50 rounded-2xl border border-[#ECE4CE] p-4 sm:p-6 transition hover:shadow-md">
            <!-- Order Header -->
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-stone-200/80 pb-4">
                <div>
                    <div class="flex items-center gap-2">
                        <span class="text-xs font-bold uppercase tracking-wider text-[#3B2418]">Order ID</span>
                        <span class="font-mono text-xs font-semibold text-slate-800 bg-white px-2 py-0.5 rounded border border-stone-200 select-all">${escapeHtml(order.razorpayOrderId)}</span>
                    </div>
                    <p class="text-xs text-stone-500 mt-1">Placed on ${orderDate}</p>
                </div>
                <div class="flex items-center gap-2 flex-wrap">
                    <span class="px-2.5 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider ${isPaid ? 'bg-emerald-100 text-emerald-800 border border-emerald-300' : 'bg-amber-100 text-amber-800'}">
                        ${escapeHtml(order.paymentStatus)}
                    </span>
                    <span class="px-2.5 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider bg-[#3B2418]/10 text-[#3B2418] border border-[#3B2418]/20">
                        ${escapeHtml(status.label)}
                    </span>
                    <button type="button" onclick="window.trackThisOrder('${escapeHtml(order.razorpayOrderId)}')" class="px-2.5 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider bg-[#E3F1FF] hover:bg-[#E3F1FF] text-[#3B2418] border border-amber-300 transition cursor-pointer flex items-center gap-1">
                        <i class="fa-solid fa-location-arrow text-[10px]"></i> Track
                    </button>
                </div>
            </div>

            <!-- Delivery Progress Card -->
            <div class="mt-4 rounded-xl bg-white border border-[#ECE4CE] p-4 shadow-2xs">
                <div class="flex items-start gap-3">
                    <div class="w-8 h-8 rounded-full bg-amber-100 text-[#3B2418] flex items-center justify-center text-sm shrink-0">
                        <i class="fa-solid fa-truck-fast"></i>
                    </div>
                    <div class="min-w-0 flex-1">
                        <p class="text-xs sm:text-sm font-bold text-slate-900">${escapeHtml(status.label)}</p>
                        <p class="text-xs text-stone-600 mt-0.5">${escapeHtml(status.message)}</p>
                        ${status.step >= 0 && status.step < 4 ? `
                            <p class="text-xs font-semibold text-[#3B2418] mt-1.5 flex items-center gap-1.5">
                                <i class="fa-regular fa-clock text-xs"></i> Est. Delivery: ${escapeHtml(expectedDelivery)}
                            </p>
                        ` : ''}
                        ${trackingDetails}
                    </div>
                </div>
                ${renderProgressStepper(status.step)}
            </div>

            <!-- Items List -->
            <div class="py-4 divide-y divide-stone-100">
                ${order.items.map(item => {
                    const itemImage = getImageUrl(item.image || item.imageUrl, "/static/placeholder.png");
                    return `
                    <div class="py-3 flex items-center justify-between gap-4">
                        <div class="flex items-center gap-3 min-w-0">
                            <div class="w-12 h-12 bg-white rounded-lg border border-[#ECE4CE] flex items-center justify-center p-1 shrink-0 overflow-hidden">
                                <img src="${escapeHtml(itemImage)}" alt="${escapeHtml(item.name)}" class="w-full h-full object-contain" onerror="this.onerror=null;this.src='/static/placeholder.png'">
                            </div>
                            <div class="min-w-0">
                                <h4 class="font-bold text-slate-900 text-xs sm:text-sm truncate">${escapeHtml(item.name)}</h4>
                                <p class="text-[11px] text-stone-500 mt-0.5">
                                    Size: <span class="font-semibold text-stone-700">${escapeHtml(item.variant || item.size || 'Standard')}</span> &bull; Qty: <span class="font-semibold text-stone-700">${item.quantity || item.qty || 1}</span>
                                </p>
                            </div>
                        </div>
                        <div class="text-right shrink-0">
                            <span class="font-bold text-slate-900 text-sm">${money(item.lineTotal || (item.price * (item.quantity || 1)))}</span>
                            <button type="button" onclick="quickReorder('${escapeHtml(item.productId || item._id || '')}', '${escapeHtml(item.name)}', '${escapeHtml(item.variant || 'Standard')}', ${item.price || 0})" class="block text-[11px] text-[#3B2418] font-bold hover:underline mt-0.5">
                                Re-order <i class="fa-solid fa-arrow-right text-[9px]"></i>
                            </button>
                        </div>
                    </div>
                `;
                }).join("")}
            </div>

            <!-- Order Total & Footer Summary -->
            <div class="border-t border-stone-200/80 pt-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <div class="text-stone-500">
                    <span>Delivered to: </span>
                    <span class="font-semibold text-slate-800">${escapeHtml(order.customer?.address || 'Shipping Address')}</span>
                </div>
                <div class="text-right">
                    <span class="text-stone-500">Total Paid: </span>
                    <span class="font-sans font-semibold text-slate-900 text-base sm:text-lg">${money(order.totalAmount)}</span>
                </div>
            </div>
        </article>`;
    }).join("");
}

export function quickReorder(productId, name, size, price) {
    if (typeof window.addToCart === "function") {
        const pId = productId || name;
        window.addToCart({
            id: `${pId}__${size}`,
            productId: productId || undefined,
            name: name,
            size: size,
            price: price,
            qty: 1
        });
        showCartAddedToast(`Added '${name}' to your cart!`);
    } else {
        window.location.href = "/products";
    }
}
window.quickReorder = quickReorder;

async function loadMyOffers() {
    const loader = document.getElementById("offers-loader");
    const emptyState = document.getElementById("offers-empty");
    const container = document.getElementById("offers-container");
    if (!loader || !container) return;

    loader.classList.remove("hidden");
    emptyState?.classList.add("hidden");
    container.innerHTML = "";
    try {
        const response = await fetch(`${BASE_URL}/api/orders/offers`, {
            headers: getAuthHeaders(),
            credentials: "include"
        });
        const result = await response.json();
        if (response.status === 401) {
            window.location.href = "/login";
            return;
        }
        if (!response.ok || !result.success) throw new Error(result.message || "Could not load your offers.");
        loader.classList.add("hidden");

        const offer = result.data;
        if (!offer) {
            emptyState?.classList.remove("hidden");
            return;
        }

        const statusText = offer.status === "used"
            ? `Redeemed${offer.usedAt ? ` on ${new Date(offer.usedAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}` : ""}`
            : offer.status === "reserved" ? "Being used at checkout" : "Ready to use";
        container.innerHTML = `
            <article class="rounded-2xl border p-5 sm:p-6" style="border-color: var(--account-border); background: var(--account-input-bg)">
                <div class="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                    <div>
                        <p class="text-[11px] font-semibold uppercase tracking-[0.16em]" style="color: var(--account-gold)">Your next order</p>
                        <h3 class="text-2xl font-semibold mt-1">40% off</h3>
                        <p class="text-sm mt-1" style="color: var(--account-muted)">One-time code, valid only with your account email.</p>
                    </div>
                    <span class="rounded-full px-3 py-1 text-xs font-semibold self-start ${offer.status === "used" ? "bg-stone-200 text-stone-700" : "bg-emerald-100 text-emerald-800"}">${escapeHtml(statusText)}</span>
                </div>
                <div class="mt-5 flex flex-col sm:flex-row sm:items-center gap-3">
                    ${offer.code ? `<code class="rounded-xl border bg-white px-4 py-3 text-lg font-bold tracking-widest select-all" style="border-color: var(--account-border)">${escapeHtml(offer.code)}</code>` : ""}
                    ${!offer.claimed && offer.status !== "used" ? `
                        <button type="button" data-claim-offer class="account-action h-11 px-5 rounded-xl text-sm font-semibold text-white cursor-pointer" style="background: var(--account-blue)">Claim my 40% offer</button>
                    ` : ""}
                    ${offer.status === "available" ? `
                        ${offer.claimed ? `
                            <button type="button" data-copy-offer class="account-action h-11 px-4 rounded-xl text-sm font-semibold border cursor-pointer" style="border-color: var(--account-border)">Copy code</button>
                            <button type="button" data-use-offer class="account-action h-11 px-5 rounded-xl text-sm font-semibold text-white cursor-pointer" style="background: var(--account-blue)">Shop &amp; use offer</button>
                        ` : ""}
                    ` : ""}
                </div>
                <p class="text-xs mt-4" style="color: var(--account-muted)">Use the same email address at checkout. This code can be redeemed once and cannot be reused after a successful order.</p>
            </article>
        `;

        container.querySelector("[data-claim-offer]")?.addEventListener("click", async (event) => {
            const button = event.currentTarget;
            button.disabled = true;
            button.textContent = "Claiming...";
            try {
                const claimResponse = await fetch(`${BASE_URL}/api/orders/offers/claim`, {
                    method: "POST",
                    headers: getAuthHeaders(),
                    credentials: "include"
                });
                const claimResult = await claimResponse.json();
                if (!claimResponse.ok || !claimResult.success) throw new Error(claimResult.message || "Could not claim your offer.");
                showToast("Your 40% offer is ready to use.", "success");
                await loadMyOffers();
            } catch (error) {
                showToast(error.message || "Could not claim your offer.", "error");
                button.disabled = false;
                button.textContent = "Claim my 40% offer";
            }
        });
        container.querySelector("[data-copy-offer]")?.addEventListener("click", async () => {
            try {
                await navigator.clipboard.writeText(offer.code);
                showToast("Offer code copied.", "success");
            } catch {
                showToast("Could not copy the code. Select and copy it manually.", "error");
            }
        });
        container.querySelector("[data-use-offer]")?.addEventListener("click", () => {
            try {
                sessionStorage.setItem("aloraPendingOffer", offer.code);
                window.location.href = "/cart";
            } catch {
                showToast("Could not prepare your offer. Copy the code and enter it at checkout.", "error");
            }
        });
    } catch (error) {
        loader.classList.add("hidden");
        container.innerHTML = `<p class="text-sm font-semibold" style="color: var(--account-danger)">${escapeHtml(error.message)}</p>`;
    }
}

// ==========================================
// 3B. TRACK ORDER CONTROLLER
// ==========================================
export function initTrackOrderPanel() {
    const form = document.getElementById("account-track-form");
    if (!form || form.dataset.bound) return;
    form.dataset.bound = "true";

    form.addEventListener("submit", (e) => {
        e.preventDefault();
        const input = document.getElementById("account-track-input");
        if (input && input.value.trim()) {
            performAccountTrackingLookup(input.value.trim());
        }
    });
}

export async function performAccountTrackingLookup(query) {
    const input = document.getElementById("account-track-input");
    const resultContainer = document.getElementById("account-tracking-result");
    const trackBtn = document.getElementById("account-track-btn");

    const trimmed = String(query || (input ? input.value : "")).trim();
    if (!trimmed) {
        showToast("Please enter a Tracking ID or Order ID.", "error");
        return;
    }

    if (input) input.value = trimmed;
    if (!resultContainer) return;

    resultContainer.classList.remove("hidden");
    resultContainer.innerHTML = `
        <div class="py-10 text-center text-stone-500 bg-[#F2EBDA]/50 rounded-2xl border border-[#ECE4CE] animate-pulse">
            <i class="fa-solid fa-spinner fa-spin text-2xl text-[#3B2418] mb-2"></i>
            <p class="text-xs sm:text-sm font-semibold text-slate-800">Searching courier and shipment updates...</p>
        </div>
    `;

    if (trackBtn) {
        trackBtn.disabled = true;
        trackBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Searching...`;
    }

    try {
        const res = await fetch(`${BASE_URL}/api/orders/track/${encodeURIComponent(trimmed)}`);
        const result = await res.json();
        if (!res.ok || !result.data) {
            throw new Error(result.message || "No order found matching this Tracking ID or Order ID.");
        }
        renderAccountTrackingDetails(result.data);
    } catch (err) {
        resultContainer.innerHTML = `
            <div class="bg-rose-50/70 border border-rose-200 rounded-2xl p-6 text-center space-y-2">
                <i class="fa-solid fa-circle-exclamation text-2xl text-rose-600"></i>
                <h3 class="font-bold text-slate-900 text-base">Shipment Not Found</h3>
                <p class="text-xs text-rose-800 max-w-md mx-auto">${escapeHtml(err.message)}</p>
                <p class="text-[11px] text-stone-500">Please verify the Tracking ID or Order ID provided by admin and try again.</p>
            </div>
        `;
    } finally {
        if (trackBtn) {
            trackBtn.disabled = false;
            trackBtn.innerHTML = `<i class="fa-solid fa-location-arrow"></i> Track Status`;
        }
    }
}
window.performAccountTrackingLookup = performAccountTrackingLookup;

export function trackThisOrder(query) {
    switchAccountTab('track');
    performAccountTrackingLookup(query);
}
window.trackThisOrder = trackThisOrder;

function renderAccountTrackingDetails(order) {
    const resultContainer = document.getElementById("account-tracking-result");
    if (!resultContainer) return;

    const rawStatus = String(order.orderStatus || order.status || "paid").toLowerCase();
    const status = orderStatusInfo(rawStatus);
    const trackingNumber = order.trackingNumber || "";
    const courierLink = order.courierLink || "";
    const expectedDelivery = order.expectedDeliveryDate ? formatDate(order.expectedDeliveryDate) : "3-5 Business Days";
    const orderDate = formatDate(order.createdAt);

    resultContainer.innerHTML = `
        <article class="bg-[#F2EBDA]/60 rounded-2xl border border-[#ECE4CE] p-5 sm:p-7 shadow-xs space-y-6">
            <!-- Header Status -->
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-stone-200/80 pb-4">
                <div>
                    <div class="flex items-center gap-2">
                        <span class="text-xs font-bold uppercase tracking-wider text-[#3B2418]">Order ID</span>
                        <span class="font-mono text-xs font-semibold text-slate-800 bg-white px-2 py-0.5 rounded border border-stone-200 select-all">${escapeHtml(order.razorpayOrderId || order._id)}</span>
                    </div>
                    <p class="text-xs text-stone-500 mt-1">Booked on ${orderDate}</p>
                </div>
                <div class="flex items-center gap-2">
                    <span class="px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider bg-emerald-100 text-emerald-800 border border-emerald-300">
                        ${escapeHtml(order.paymentStatus || 'Paid')}
                    </span>
                    <span class="px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider bg-[#3B2418] text-white">
                        ${escapeHtml(status.label)}
                    </span>
                </div>
            </div>

            <!-- Courier & Tracking Box -->
            <div class="bg-white rounded-2xl border border-[#ECE4CE] p-4 sm:p-5 shadow-2xs space-y-4">
                <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div>
                        <p class="text-xs font-extrabold uppercase tracking-wider text-[#3B2418] flex items-center gap-1.5">
                            <i class="fa-solid fa-truck-ramp-box"></i> Live Courier Status
                        </p>
                        <h3 class="text-base sm:text-lg font-bold text-slate-900 mt-0.5">${escapeHtml(status.label)}</h3>
                        <p class="text-xs text-stone-600 mt-0.5">${escapeHtml(status.message)}</p>
                        ${trackingNumber ? `
                            <p class="text-xs text-slate-800 mt-2 font-medium">
                                Tracking AWB: <span class="font-mono font-bold text-[#3B2418] bg-amber-50 px-2 py-0.5 rounded border border-amber-200 select-all">${escapeHtml(trackingNumber)}</span>
                            </p>
                        ` : ''}
                    </div>

                    ${courierLink ? `
                        <a href="${escapeHtml(courierLink)}" target="_blank" rel="noopener noreferrer" class="bg-[#8EC5FF] hover:bg-[#6FB3F5] text-[#3B2418] px-4 py-2.5 rounded-xl text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-2 shadow-xs transition shrink-0">
                            <span>Open Courier Portal</span> <i class="fa-solid fa-arrow-up-right-from-square text-[10px]"></i>
                        </a>
                    ` : ''}
                </div>

                <!-- Stepper Progress Bar -->
                ${renderProgressStepper(status.step)}

                <div class="pt-2 flex items-center justify-between text-xs text-stone-500 border-t border-stone-100">
                    <span class="flex items-center gap-1.5 font-semibold text-[#3B2418]">
                        <i class="fa-regular fa-calendar-check"></i> Est. Delivery: ${escapeHtml(expectedDelivery)}
                    </span>
                </div>
            </div>
        </article>
    `;
}
window.quickReorder = quickReorder;

// ==========================================
// 4. TAB 2: BUY AGAIN PRODUCTS
// ==========================================
async function loadBuyAgainItems() {
    const loader = document.getElementById("buy-again-loader");
    const grid = document.getElementById("buy-again-grid");
    const emptyState = document.getElementById("buy-again-empty");
    if (!grid) return;

    if (loader) loader.classList.remove("hidden");
    if (emptyState) emptyState.classList.add("hidden");

    try {
        const response = await fetch(`${BASE_URL}/api/orders/buy-again`, {
            headers: getAuthHeaders(),
            credentials: "include"
        });

        const result = await response.json();
        if (loader) loader.classList.add("hidden");

        const products = result.data || [];
        if (!products.length) {
            grid.innerHTML = "";
            if (emptyState) emptyState.classList.remove("hidden");
            return;
        }

        if (emptyState) emptyState.classList.add("hidden");

        grid.innerHTML = products.map(p => {
            const initialPrice = p.price || 149;
            const comparePrice = p.comparePrice || p.mrp || 0;
            const slug = String(p.slug || p.name || "").toLowerCase().trim().replace(/[^a-z0-9]+/g, "-");
            const img = p.imagepath || p.imageUrl || p.image || "/static/placeholder.png";

            return `
            <div class="product-card bg-[#F2EBDA]/60 rounded-2xl p-4 border border-[#ECE4CE] flex flex-col justify-between hover:shadow-md transition">
                <div>
                    <div class="w-full h-36 bg-[#F8F5EE]/60 rounded-xl border border-[#ECE4CE]/60 flex items-center justify-center p-2 mb-3 overflow-hidden">
                        <a href="/product/${encodeURIComponent(slug)}" class="w-full h-full flex items-center justify-center">
                            <img src="${img}" alt="${escapeHtml(p.name)}" style="mix-blend-mode: multiply;" class="w-full h-full object-contain mix-blend-multiply" onerror="this.src='/static/placeholder.png'">
                        </a>
                    </div>
                    <h3 class="product-name font-sans font-semibold text-base text-slate-900 line-clamp-1 capitalize">${escapeHtml(p.name)}</h3>
                    <p class="text-[11px] text-stone-500 line-clamp-1 mt-0.5">${escapeHtml(p.preferredVariant || 'Standard')}</p>
                    <div class="flex items-baseline gap-2 mt-2">
                        <span class="product-price font-sans font-semibold text-[#3B2418] text-base">${money(initialPrice)}</span>
                        ${comparePrice > initialPrice ? `<span class="product-mrp text-xs line-through text-stone-400">${money(comparePrice)}</span>` : ''}
                    </div>
                </div>
                <div class="mt-4 pt-2">
                    <button type="button" onclick="buyAgainAddToCart(this, '${p._id || p.id || p.productId || ''}', '${escapeHtml(p.name)}', '${escapeHtml(p.preferredVariant || (p.variants && p.variants[0]?.volume) || 'Standard')}', ${initialPrice}, '${img}')" class="w-full bg-[#E8A33D] hover:bg-[#D48D2A] text-[#2B1E16] py-2.5 rounded-xl text-xs font-bold uppercase tracking-wider transition shadow-sm flex items-center justify-center gap-1.5 cursor-pointer">
                        <i class="fa-solid fa-cart-shopping text-xs"></i> Add to Cart
                    </button>
                </div>
            </div>`;
        }).join("");
    } catch (err) {
        if (loader) loader.innerHTML = `<p class="text-stone-500 text-sm">Could not load repeat items.</p>`;
    }
}

export function buyAgainAddToCart(btnEl, productId, name, size, price, img) {
    if (typeof window.addToCart === "function") {
        const pId = productId || name;
        window.addToCart({
            id: `${pId}__${size}`,
            productId: productId || undefined,
            name,
            size,
            price,
            img,
            qty: 1
        });
        const orig = btnEl.innerHTML;
        btnEl.innerHTML = `<i class="fa-solid fa-check"></i> Added!`;
        btnEl.classList.add("bg-emerald-600");
        setTimeout(() => {
            btnEl.innerHTML = orig;
            btnEl.classList.remove("bg-emerald-600");
        }, 1200);
        showCartAddedToast(`'${name}' added to cart!`);
    } else {
        showToast("Cart functionality unavailable.", "error");
    }
}
window.buyAgainAddToCart = buyAgainAddToCart;

// ==========================================
// 5. TAB 3: WISHLIST LOADER & CONTROLS
// ==========================================
async function loadWishlistTab() {
    const loader = document.getElementById("wishlist-loader");
    const grid = document.getElementById("wishlist-grid");
    const emptyState = document.getElementById("wishlist-empty");
    const headerCount = document.getElementById("wishlist-header-count");
    if (!grid) return;

    if (loader) loader.classList.remove("hidden");
    if (emptyState) emptyState.classList.add("hidden");

    try {
        let list = await fetchUserWishlist();
        const wishlistCount = document.getElementById("account-wishlist-count");
        if (wishlistCount) wishlistCount.textContent = list.length.toLocaleString();
        if (loader) loader.classList.add("hidden");

        // If items are string IDs, enrich with product details from API
        const hasStringIds = list.some(item => typeof item === "string");
        if (hasStringIds && list.length > 0) {
            try {
                const prodRes = await fetch(`${BASE_URL}/api/product/all`);
                const allProds = await prodRes.json();
                const prodList = Array.isArray(allProds) ? allProds : (allProds?.products || allProds?.data || []);
                const prodMap = new Map(prodList.map(p => [String(p._id || p.id), p]));

                list = list.map(item => {
                    if (typeof item === "string") {
                        const matched = prodMap.get(item);
                        if (matched) {
                            return {
                                _id: matched._id,
                                id: matched._id,
                                name: matched.name,
                                slug: matched.slug,
                                price: matched.variants?.[0]?.price || matched.price || 0,
                                comparePrice: matched.variants?.[0]?.comparePrice || matched.comparePrice || 0,
                                imagepath: matched.imagepath,
                                category: matched.category
                            };
                        }
                    }
                    return item;
                }).filter(Boolean);
            } catch (e) {
                console.warn("Could not enrich wishlist products:", e);
            }
        }

        if (headerCount) headerCount.innerText = `${list.length} ${list.length === 1 ? 'Item' : 'Items'}`;

        if (!list.length) {
            grid.innerHTML = "";
            if (emptyState) emptyState.classList.remove("hidden");
            return;
        }

        if (emptyState) emptyState.classList.add("hidden");

        grid.innerHTML = list.map(item => {
            const isObj = typeof item === "object" && item !== null;
            const id = isObj ? (item._id || item.id) : item;
            const name = isObj ? (item.name || "Skincare Product") : "Alora Product";
            const defaultVariant = (isObj && Array.isArray(item.variants) && item.variants[0]?.volume) ? item.variants[0].volume : "Standard";
            const price = isObj ? (item.price || (item.variants && item.variants[0]?.price) || 149) : 149;
            const rawImg = isObj ? (item.imagepath || item.imageUrl || item.image || "/static/placeholder.png") : "/static/placeholder.png";
            const img = getImageUrl(rawImg, "/static/placeholder.png");
            const productLink = isObj ? getProductUrl(item) : `/product?id=${id}`;

            return `
            <div class="bg-[#F2EBDA]/60 rounded-2xl p-4 border border-[#ECE4CE] flex flex-col justify-between hover:shadow-md transition relative group">
                <button type="button" onclick="removeFromWishlistTab('${id}', this)" class="absolute top-3 right-3 w-8 h-8 rounded-full bg-white text-stone-400 hover:text-rose-600 border border-stone-200 flex items-center justify-center transition shadow-2xs z-10 cursor-pointer" title="Remove from wishlist">
                    <i class="fa-solid fa-trash text-xs"></i>
                </button>
                <div>
                    <div class="w-full h-36 bg-[#F8F5EE]/60 rounded-xl border border-[#ECE4CE]/60 flex items-center justify-center p-2 mb-3 overflow-hidden">
                        <a href="${productLink}" class="w-full h-full flex items-center justify-center">
                            <img src="${img}" alt="${escapeHtml(name)}" style="mix-blend-mode: multiply;" class="w-full h-full object-contain mix-blend-multiply" onerror="this.src='/static/placeholder.png'">
                        </a>
                    </div>
                    <h3 class="font-sans font-semibold text-base text-slate-900 line-clamp-1 capitalize">${escapeHtml(name)}</h3>
                    <p class="font-sans font-semibold text-[#3B2418] text-base mt-1.5">${money(price)}</p>
                </div>
                <div class="mt-4 pt-2">
                    <button type="button" onclick="moveWishlistToCart('${id}', '${escapeHtml(name)}', ${price}, '${img}', '${escapeHtml(defaultVariant)}', this)" class="w-full bg-[#E8A33D] hover:bg-[#D48D2A] text-[#2B1E16] py-2.5 rounded-xl text-xs font-bold uppercase tracking-wider transition shadow-sm flex items-center justify-center gap-1.5 cursor-pointer">
                        <i class="fa-solid fa-cart-shopping text-xs"></i> Move to Cart
                    </button>
                </div>
            </div>`;
        }).join("");
    } catch (err) {
        if (loader) loader.innerHTML = `<p class="text-stone-500 text-sm">Could not load wishlist.</p>`;
    }
}

export async function removeFromWishlistTab(productId, btnEl) {
    await toggleProductWishlist(productId);
    loadWishlistTab();
    showToast("Removed from wishlist.", "info");
}
window.removeFromWishlistTab = removeFromWishlistTab;

export async function moveWishlistToCart(productId, name, price, img, variant = "Standard", btnEl) {
    if (typeof window.addToCart !== "function") {
        showToast("Cart functionality unavailable. Please refresh the page.", "error");
        return;
    }
    try {
        window.addToCart({
            id: `${productId}__${variant}`,
            productId,
            name,
            size: variant,
            price,
            img,
            qty: 1
        });
        await toggleProductWishlist(productId);
        loadWishlistTab();
        showCartAddedToast(`'${name}' moved to cart!`);
    } catch (err) {
        console.error("Failed to move wishlist item to cart:", err);
        showToast("Could not add item to cart. Please try again.", "error");
    }
}
window.moveWishlistToCart = moveWishlistToCart;

// ==========================================
// 6. TAB 4: PROFILE MANAGEMENT FORM
// ==========================================
export function selectTitle(val, btnEl) {
    document.getElementById("prof-title").value = val;
    document.querySelectorAll(".title-pill").forEach(p => p.classList.remove("selected"));
    if (btnEl) btnEl.classList.add("selected");
}
window.selectTitle = selectTitle;

export function selectGender(val, btnEl) {
    document.getElementById("prof-gender").value = val;
    document.querySelectorAll(".gender-pill").forEach(p => p.classList.remove("selected"));
    if (btnEl) btnEl.classList.add("selected");
}
window.selectGender = selectGender;

function updateSidebarUI(user = {}) {
    const sidebarName = document.getElementById("sidebar-user-name");
    const sidebarEmail = document.getElementById("sidebar-user-email");
    const sidebarAvatar = document.getElementById("sidebar-avatar");
    const verifiedBadge = document.getElementById("sidebar-verified-badge");
    const verificationStatus = document.getElementById("sidebar-verification-status");

    const rawName = user.name || user.username || (user.email ? user.email.split('@')[0] : "");
    const titlePrefix = user.title ? `${user.title} ` : "";
    const displayName = rawName ? `${titlePrefix}${rawName}` : "Valued Member";
    const displayEmail = user.email || "";
    const avatarLetter = (rawName || user.email || "A").charAt(0).toUpperCase();

    const rewardPoints = document.getElementById("account-reward-points");
    if (rewardPoints) rewardPoints.textContent = Number(user.rewardPoints ?? user.points ?? 0).toLocaleString();

    if (sidebarName) sidebarName.innerText = displayName;
    if (sidebarEmail) sidebarEmail.innerText = displayEmail;
    if (sidebarAvatar) sidebarAvatar.innerText = avatarLetter;

    const isVerified = Boolean(user.isEmailVerified);
    if (verifiedBadge) {
        if (isVerified) verifiedBadge.classList.remove("hidden");
        else verifiedBadge.classList.add("hidden");
    }

    if (verificationStatus) {
        if (isVerified) {
            verificationStatus.innerHTML = `
                <span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-blue-50 text-blue-700 border border-blue-200">
                    <i class="fa-solid fa-circle-check text-blue-600"></i> Verified Member
                </span>
            `;
        } else {
            verificationStatus.innerHTML = `
                <button type="button" onclick="triggerResendVerificationEmail()" class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-[#E3F1FF] hover:bg-[#E3F1FF] text-amber-800 border border-amber-300 transition cursor-pointer" title="Click to resend verification email">
                    <i class="fa-solid fa-triangle-exclamation text-amber-600"></i> Unverified &bull; Verify Now
                </button>
            `;
        }
    }
}

export async function initUserProfileSidebar() {
    // 1. Instant optimistic sync from stored session/local storage
    try {
        const cachedUser = JSON.parse(localStorage.getItem("user") || sessionStorage.getItem("user") || "null");
        if (cachedUser) {
            updateSidebarUI(cachedUser);
        }
    } catch (e) {}

    // 2. Fetch fresh live session from server
    try {
        const response = await fetch(`${BASE_URL}/api/auth/session`, {
            headers: getAuthHeaders(),
            credentials: "include"
        });

        if (response.ok) {
            const result = await response.json();
            if (result && result.user) {
                updateSidebarUI(result.user);
                try {
                    let localUser = JSON.parse(localStorage.getItem("user") || "{}");
                    localUser = { ...localUser, ...result.user };
                    localStorage.setItem("user", JSON.stringify(localUser));
                } catch (e) {}
            }
        }
    } catch (err) {
        console.warn("Could not sync live user profile for sidebar:", err);
    }
}

export async function triggerResendVerificationEmail() {
    const resendBtn = document.getElementById("btn-resend-verification");
    const origText = resendBtn ? resendBtn.innerHTML : "";

    if (resendBtn) {
        resendBtn.disabled = true;
        resendBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Sending...`;
    }

    try {
        const response = await fetch(`${BASE_URL}/api/auth/resend-verification`, {
            method: "POST",
            headers: getAuthHeaders({ "Content-Type": "application/json" }),
            credentials: "include",
            body: JSON.stringify({})
        });

        const data = await response.json();
        if (response.ok && data.success) {
            showToast(data.message || "Verification email sent! Please check your inbox.", "success");
            if (resendBtn) {
                resendBtn.innerHTML = `<i class="fa-solid fa-check"></i> Sent!`;
                setTimeout(() => {
                    resendBtn.disabled = false;
                    resendBtn.innerHTML = origText;
                }, 5000);
            }
        } else {
            showToast(data.message || "Could not resend verification email.", "error");
            if (resendBtn) {
                resendBtn.disabled = false;
                resendBtn.innerHTML = origText;
            }
        }
    } catch (err) {
        showToast("Network error. Please try again.", "error");
        if (resendBtn) {
            resendBtn.disabled = false;
            resendBtn.innerHTML = origText;
        }
    }
}
window.triggerResendVerificationEmail = triggerResendVerificationEmail;

async function loadProfileDetails() {
    try {
        const response = await fetch(`${BASE_URL}/api/auth/session`, {
            headers: getAuthHeaders(),
            credentials: "include"
        });

        if (!response.ok) return;
        const result = await response.json();
        const user = result.user || {};

        // Populate Form Fields
        const nameInput = document.getElementById("prof-name");
        const phoneInput = document.getElementById("prof-phone");
        const emailInput = document.getElementById("prof-email");
        const dobInput = document.getElementById("prof-dob");
        const addressInput = document.getElementById("prof-address");

        const emailBadge = document.getElementById("prof-email-badge");
        const emailIcon = document.getElementById("prof-email-icon");
        const unverifiedCta = document.getElementById("prof-email-unverified-cta");

        if (nameInput) nameInput.value = user.name || "";
        if (phoneInput) phoneInput.value = user.phone || "";
        if (emailInput) emailInput.value = user.email || "";
        if (dobInput) dobInput.value = user.dob || "";
        if (addressInput) addressInput.value = user.address || "";

        // Populate Email Verification Status
        const isVerified = Boolean(user.isEmailVerified);
        if (isVerified) {
            if (emailBadge) {
                emailBadge.innerHTML = `<span class="inline-flex items-center gap-1 text-blue-700 bg-blue-50 border border-blue-200 px-2 py-0.5 rounded-full text-[11px] font-extrabold"><i class="fa-solid fa-circle-check text-blue-600"></i> Verified</span>`;
            }
            if (emailIcon) {
                emailIcon.innerHTML = `<i class="fa-solid fa-circle-check text-blue-600 text-sm" title="Verified Account"></i>`;
            }
            if (unverifiedCta) {
                unverifiedCta.classList.add("hidden");
            }
        } else {
            if (emailBadge) {
                emailBadge.innerHTML = `<span class="inline-flex items-center gap-1 text-amber-800 bg-amber-50 border border-amber-300 px-2 py-0.5 rounded-full text-[11px] font-bold"><i class="fa-solid fa-triangle-exclamation text-amber-600"></i> Unverified</span>`;
            }
            if (emailIcon) {
                emailIcon.innerHTML = `<i class="fa-solid fa-triangle-exclamation text-amber-600 text-sm" title="Email not verified"></i>`;
            }
            if (unverifiedCta) {
                unverifiedCta.classList.remove("hidden");
            }
        }

        // Populate Sidebar details
        updateSidebarUI(user);

        // Highlight Title Pill
        if (user.title) {
            document.getElementById("prof-title").value = user.title;
            document.querySelectorAll(".title-pill").forEach(p => {
                if (p.innerText.trim() === user.title.trim()) p.classList.add("selected");
                else p.classList.remove("selected");
            });
        }

        // Highlight Gender Pill
        if (user.gender) {
            document.getElementById("prof-gender").value = user.gender;
            document.querySelectorAll(".gender-pill").forEach(p => {
                if (p.innerText.trim().toLowerCase() === user.gender.trim().toLowerCase()) p.classList.add("selected");
                else p.classList.remove("selected");
            });
        }
    } catch (err) {
        console.warn("Could not load profile details:", err);
    }
}

// Bind Profile Form Submission
function initProfileForm() {
    const form = document.getElementById("profile-form");
    if (!form) return;

    form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const saveBtn = document.getElementById("save-profile-btn");
        const origBtnText = saveBtn ? saveBtn.innerHTML : "";

        if (saveBtn) {
            saveBtn.disabled = true;
            saveBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Saving...`;
        }

        const payload = {
            title: document.getElementById("prof-title")?.value || "",
            name: document.getElementById("prof-name")?.value.trim() || "",
            phone: document.getElementById("prof-phone")?.value.trim() || "",
            dob: document.getElementById("prof-dob")?.value || "",
            gender: document.getElementById("prof-gender")?.value || "",
            address: document.getElementById("prof-address")?.value.trim() || ""
        };

        try {
            const res = await fetch(`${BASE_URL}/api/auth/profile`, {
                method: "PUT",
                headers: getAuthHeaders({ "Content-Type": "application/json" }),
                credentials: "include",
                body: JSON.stringify(payload)
            });

            const data = await res.json();
            if (res.ok && data.success) {
                showToast("Profile updated successfully!", "success");
                
                // Update local storage user copy
                try {
                    let localUser = JSON.parse(localStorage.getItem("user") || "{}");
                    localUser = { ...localUser, ...data.user };
                    localStorage.setItem("user", JSON.stringify(localUser));
                } catch (e) {}

                loadProfileDetails();
            } else {
                showToast(data.message || "Could not update profile.", "error");
            }
        } catch (err) {
            showToast("Network error. Please try again.", "error");
        } finally {
            if (saveBtn) {
                saveBtn.disabled = false;
                saveBtn.innerHTML = origBtnText;
            }
        }
    });
}

// ==========================================
// 7. INITIALIZATION ON PAGE LOAD
// ==========================================
document.addEventListener("DOMContentLoaded", () => {
    // 1. Instantly populate logged-in user name & email in sidebar
    initUserProfileSidebar();

    // 2. Check initial tab from hash or default to orders
    const initialTab = (window.location.hash || "#orders").replace("#", "");
    switchAccountTab(initialTab);
    // Populate the overview counts even when the account opens on another tab.
    if (initialTab !== "orders") loadMyOrders();
    fetchUserWishlist().then(items => {
        const count = document.getElementById("account-wishlist-count");
        if (count) count.textContent = items.length.toLocaleString();
    }).catch(() => {});

    initProfileForm();
    initTrackOrderPanel();

    // Bind Sidebar Logout
    const logoutBtn = document.getElementById("sidebar-logout-btn");
    if (logoutBtn) {
        logoutBtn.addEventListener("click", async (e) => {
            if (e) e.preventDefault();
            await performLogout({ apiBaseUrl: BASE_URL, headers: getAuthHeaders() });
        });
    }
});

window.addEventListener("hashchange", () => {
    const tab = (window.location.hash || "#orders").replace("#", "");
    switchAccountTab(tab);
});
