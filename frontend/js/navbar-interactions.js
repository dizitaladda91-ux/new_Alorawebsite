import BASE_URL, { getImageUrl, getProductUrl, getAuthHeaders } from './config.js';
import { performLogout } from './authChannel.js';
import './wishlist.js';

const RUPEE_SYMBOL = '\u20B9';

window.openMobileDrawer = function (event) {
    event?.preventDefault();
    event?.stopPropagation();
    const menu = document.getElementById('mobile-menu');
    const drawer = document.getElementById('mobile-menu-drawer');
    if (!menu || !drawer) return;
    menu.classList.remove('hidden', 'pointer-events-none');
    requestAnimationFrame(() => {
        menu.classList.remove('opacity-0');
        drawer.classList.remove('-translate-x-full');
    });
    document.body.style.overflow = 'hidden';
};

window.closeMobileDrawer = function (event) {
    event?.preventDefault();
    event?.stopPropagation();
    const menu = document.getElementById('mobile-menu');
    const drawer = document.getElementById('mobile-menu-drawer');
    if (!menu || !drawer) return;
    drawer.classList.add('-translate-x-full');
    menu.classList.add('opacity-0', 'pointer-events-none');
    window.setTimeout(() => {
        menu.classList.add('hidden');
        document.body.style.overflow = '';
    }, 300);
};
window.toggleMobileAccordion = function (menuId, btn) {
    const target = document.getElementById(menuId);
    if (!target) return;
    const isHidden = target.classList.contains('hidden');
    target.classList.toggle('hidden');
    const chevron = btn?.querySelector('svg');
    if (chevron) {
        chevron.style.transform = isHidden ? 'rotate(180deg)' : '';
    }
};


document.addEventListener('click', (event) => {
    const mobileMenu = document.getElementById('mobile-menu');
    if (event.target.closest('#menu-btn, .mobile-menu-toggle')) {
        window.openMobileDrawer(event);
        return;
    }
    if (event.target.closest('#menu-close-btn') || event.target === mobileMenu) {
        window.closeMobileDrawer(event);
        return;
    }

    const wishlistNav = event.target.closest('a[href*="wishlist"], a[href*="account.html#wishlist"]');
    if (wishlistNav) {
        const isLogged = Boolean(localStorage.getItem('user') || sessionStorage.getItem('user'));
        if (!isLogged) {
            event.preventDefault();
            event.stopPropagation();
            if (typeof window.openWishlistAuthModal === 'function') {
                window.openWishlistAuthModal();
            } else {
                window.location.href = './login.html';
            }
            return;
        }
    }

    const searchContainer = document.getElementById('search-container');
    if (event.target.closest('#search-open-btn')) {
        event.preventDefault();
        searchContainer?.classList.remove('hidden');
        initSearchFeature();
        document.getElementById('search-input')?.focus();
        return;
    }
    if (event.target.closest('#search-close-btn')) {
        event.preventDefault();
        searchContainer?.classList.add('hidden');
        document.getElementById('search-suggestions')?.classList.add('hidden');
        return;
    }
    const result = event.target.closest('.search-result');
    if (result?.dataset.productUrl) {
        window.location.href = result.dataset.productUrl;
        return;
    }
    if (searchContainer && !searchContainer.contains(event.target)) {
        searchContainer.classList.add('hidden');
        document.getElementById('search-suggestions')?.classList.add('hidden');
    }
});

document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
        window.closeMobileDrawer(event);
        document.getElementById('search-container')?.classList.add('hidden');
    }
});

document.addEventListener('partialsLoaded', () => {
    initSearchFeature();
    updateCartAndAuthStatus();
    renderNavbarState();
});
document.addEventListener('DOMContentLoaded', () => {
    updateCartAndAuthStatus();
    renderNavbarState();
});
window.addEventListener('load', () => {
    updateCartAndAuthStatus();
    renderNavbarState();
});
document.addEventListener('cartUpdated', updateCartAndAuthStatus);
renderNavbarState();

export async function handleLogout() {
    await performLogout({ apiBaseUrl: BASE_URL, headers: getAuthHeaders() });
}
window.handleLogout = handleLogout;

export function renderNavbarState() {
    const storedUserStr = localStorage.getItem("user") || sessionStorage.getItem("user");
    
    const updateUI = (authContainer) => {
        if (!storedUserStr) {
            authContainer.innerHTML = `
                <a href="./login.html" aria-label="User Account Login" title="User Account Login" class="p-2 text-[#3B2418] hover:text-[#205D96] transition flex items-center justify-center"><svg class="w-5 h-5 pointer-events-none" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg><span class="sr-only">User Account Login</span></a>
            `;
            return;
        }

        try {
            const user = JSON.parse(storedUserStr);
            const role = user.role || sessionStorage.getItem("userRole") || localStorage.getItem("userRole");
            if (role === "admin" || role === "seoadmin") {
                authContainer.innerHTML = `
                    <a href="${role === 'admin' ? './admin.html' : './seoadmin.html'}" aria-label="Admin Portal" title="Admin Portal" class="text-base text-black hover:text-gold transition">
                        <svg class="w-5 h-5 pointer-events-none" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg>
                        <span class="sr-only">Admin Portal</span>
                    </a>
                `;
            } else {
                const userName = user.name || user.username || (user.email ? user.email.split('@')[0] : "User");
                const userInitial = userName.trim().charAt(0).toUpperCase() || "U";
                authContainer.innerHTML = `
                    <!-- Desktop View: Full Controls -->
                    <div class="hidden md:flex items-center gap-2 text-sm font-medium text-[#3B2418] normal-case">
                        <a href="./account.html" class="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#FAF7F2] border border-[#3B2418]/30 hover:border-[#3B2418] transition whitespace-nowrap shadow-xs">
                            <span class="w-5 h-5 rounded bg-[#3B2418] text-[#F2EBDA] flex items-center justify-center text-[10px] font-bold uppercase shrink-0">${userInitial}</span>
                            <span class="text-xs font-semibold text-[#3B2418] whitespace-nowrap">Hi, <b class="font-bold uppercase">${userName}</b></span>
                        </a>
                        <a href="./account.html" class="bg-[#E3F1FF] hover:bg-[#CBE4FF] text-[#3B2418] border border-[#3B2418]/30 text-[11px] px-3 py-1.5 rounded-lg transition uppercase tracking-wider font-bold shadow-xs flex items-center gap-1.5 whitespace-nowrap">
                            <i class="fa-solid fa-user-circle text-xs"></i> My Account
                        </a>
                        <button type="button" class="logout-btn-trigger bg-[#3B2418] hover:bg-[#B91C1C] text-[#F2EBDA] border border-[#3B2418] text-[11px] px-3.5 py-1.5 rounded-lg transition uppercase tracking-wider font-bold shadow-xs flex items-center gap-1.5 whitespace-nowrap cursor-pointer">
                            <i class="fa-solid fa-right-from-bracket text-[10px]"></i> Logout
                        </button>
                    </div>
                    <!-- Mobile View: Compact Sleek User Profile Icon -->
                    <div class="flex md:hidden items-center">
                        <a href="./account.html" class="relative text-[#152219] hover:text-[#3B2418] transition p-1.5 flex items-center justify-center rounded-full bg-[#E3F1FF] border border-amber-200/80 shadow-2xs" title="My Account (${userName})">
                            <i class="fa-solid fa-user text-sm text-[#3B2418]"></i>
                            <span class="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 bg-emerald-500 rounded-full border-2 border-white"></span>
                        </a>
                    </div>
                `;

                // Also update Mobile Drawer Auth Section if present
                const mobileDrawerAuth = document.querySelector('#mobile-menu-drawer .pt-6.border-t');
                if (mobileDrawerAuth) {
                    mobileDrawerAuth.innerHTML = `
                        <div class="p-3 bg-amber-50/90 rounded-2xl border border-amber-200/80 shadow-2xs mb-1">
                            <div class="flex items-center gap-2 mb-2">
                                <div class="w-8 h-8 rounded-full bg-[#3B2418] text-white flex items-center justify-center text-xs font-bold uppercase shrink-0">
                                    ${userName.charAt(0)}
                                </div>
                                <div class="min-w-0 flex-1">
                                    <p class="text-xs font-bold text-slate-900 truncate">Hi, ${userName}</p>
                                    <p class="text-[10px] text-emerald-700 font-semibold flex items-center gap-1">
                                        <span class="w-1.5 h-1.5 rounded-full bg-emerald-500 inline-block"></span> Logged In
                                    </p>
                                </div>
                            </div>
                            <div class="grid grid-cols-2 gap-2 mt-2">
                                <a href="./account.html" class="bg-[#E3F1FF] hover:bg-[#E3F1FF] text-[#3B2418] text-[11px] py-1.5 px-2 rounded-lg text-center font-bold flex items-center justify-center gap-1 border border-amber-300">
                                    <i class="fa-solid fa-user-circle text-[10px]"></i> My Account
                                </a>
                                <button type="button" class="logout-btn-trigger bg-slate-900 text-white text-[11px] py-1.5 px-2 rounded-lg text-center font-bold cursor-pointer">
                                    Logout
                                </button>
                            </div>
                        </div>
                    `;
                }

                document.querySelectorAll('.logout-btn-trigger').forEach((btn) => {
                    if (!btn.dataset.bound) {
                        btn.dataset.bound = "true";
                        btn.addEventListener("click", (e) => {
                            e.preventDefault();
                            handleLogout();
                        });
                    }
                });
            }
        } catch (err) {
            console.error("Error parsing user from storage:", err);
            localStorage.removeItem("user");
        }
    };

    const checkAndRender = () => {
        let authActions = document.getElementById("auth-actions");
        if (!authActions) {
            const navAuthContainer = document.getElementById("nav-auth-container");
            if (navAuthContainer) {
                authActions = navAuthContainer.querySelector('#auth-actions');
                if (!authActions) {
                    authActions = document.createElement('div');
                    authActions.id = 'auth-actions';
                    authActions.className = 'flex items-center gap-4';
                    navAuthContainer.appendChild(authActions);
                }
            }
        }
        if (authActions) {
            updateUI(authActions);
            return true;
        }
        return false;
    };

    if (checkAndRender()) return;
    let attempts = 0;
    const interval = setInterval(() => {
        attempts++;
        if (checkAndRender() || attempts > 30) {
            clearInterval(interval);
        }
    }, 100);
}
window.renderNavbarState = renderNavbarState;

function escapeAccountText(value = '') {
    return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}

const accountIcons = {
    user: '<circle cx="12" cy="8" r="4"/><path d="M5 21a7 7 0 0 1 14 0"/>',
    bag: '<path d="M5 8h14l1 12H4L5 8Z"/><path d="M9 9V6a3 3 0 0 1 6 0v3"/>',
    pin: '<path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>',
    heart: '<path d="M20.8 8.8c0 5.2-8.8 11-8.8 11s-8.8-5.8-8.8-11A4.8 4.8 0 0 1 12 6.2a4.8 4.8 0 0 1 8.8 2.6Z"/>',
    logout: '<path d="M10 17l5-5-5-5M15 12H3"/><path d="M12 3h6a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-6"/>',
    chevron: '<path d="m7 10 5 5 5-5"/>'
};
const accountIcon = (name) => `<svg viewBox="0 0 24 24" aria-hidden="true">${accountIcons[name]}</svg>`;

function renderAccountControls() {
    const authActions = document.getElementById('auth-actions');
    if (!authActions || authActions.querySelector('.account-rendered')) return;
    let user = null;
    try { user = JSON.parse(localStorage.getItem('user') || sessionStorage.getItem('user') || 'null'); } catch {}
    const role = user?.role || sessionStorage.getItem('userRole') || localStorage.getItem('userRole');
    if (user && (role === 'admin' || role === 'seoadmin')) return;

    if (!user) {
        authActions.innerHTML = `<div class="account-rendered account-desktop-auth"><a href="./login.html" class="account-login"><i class="fa-regular fa-user" aria-hidden="true"></i><span>Log in</span></a><a href="./register.html" class="account-signup"><i class="fa-solid fa-user-plus" aria-hidden="true"></i><span>Sign up</span></a></div>`;
        renderMobileAccount(null);
        return;
    }

    const fullName = String(user.name || user.username || user.email?.split('@')[0] || 'User').trim();
    const firstName = (fullName.split(/\s+/)[0] || 'User').toLocaleLowerCase().replace(/^./u, (letter) => letter.toLocaleUpperCase());
    const safeName = escapeAccountText(fullName);
    const safeFirstName = escapeAccountText(firstName);
    const email = escapeAccountText(user.email || '');
    const initial = escapeAccountText(firstName.charAt(0).toLocaleUpperCase() || 'U');
    authActions.innerHTML = `<div class="account-rendered account-dropdown relative">
      <button class="account-trigger" type="button" aria-haspopup="menu" aria-expanded="false" aria-controls="account-dropdown-menu" aria-label="Account menu for ${safeName}">
        <span class="account-avatar" aria-hidden="true">${initial}</span><span class="account-first-name">${safeFirstName}</span>${accountIcon('chevron')}
      </button>
      <div id="account-dropdown-menu" class="account-menu" role="menu" hidden>
        <div class="account-menu-header" role="presentation"><span class="account-avatar" aria-hidden="true">${initial}</span><span class="min-w-0"><span class="account-menu-name block">${safeName}</span><span class="account-menu-email block">${email}</span></span></div>
        <a role="menuitem" class="account-menu-item" href="/account">${accountIcon('user')}<span>My account</span></a>
        <a role="menuitem" class="account-menu-item" href="/account#orders">${accountIcon('bag')}<span>My orders</span></a>
        <a role="menuitem" class="account-menu-item" href="/account#track">${accountIcon('pin')}<span>Track order</span></a>
        <a role="menuitem" class="account-menu-item" href="/account#wishlist">${accountIcon('heart')}<span>Wishlist</span></a>
        <hr class="account-menu-divider" role="separator">
        <button role="menuitem" type="button" class="account-menu-item logout logout-btn-trigger">${accountIcon('logout')}<span>Log out</span></button>
      </div>
    </div>`;
    renderMobileAccount({ fullName, email: user.email || '', initial });
}

function renderMobileAccount(user) {
    const header = document.getElementById('mobile-account-header');
    const actions = document.getElementById('mobile-drawer-account-actions');
    if (!header || !actions) return;
    if (!user) {
        header.innerHTML = '';
        actions.innerHTML = `
            <div class="grid grid-cols-2 gap-2.5 w-full">
                <a href="./login.html" style="background:#FFFFFF;color:#16233A;border:1px solid rgba(59,36,24,0.28);border-radius:12px;" class="flex items-center justify-center gap-1.5 w-full min-h-[44px] py-2.5 px-3 text-xs font-bold shadow-2xs hover:opacity-90 transition no-underline">
                    <i class="fa-regular fa-user text-xs"></i>
                    <span>Log in</span>
                </a>
                <a href="./register.html" style="background:#E8A33D;color:#16233A;border:1px solid #D48D2A;border-radius:12px;" class="flex items-center justify-center gap-1.5 w-full min-h-[44px] py-2.5 px-3 text-xs font-bold shadow-xs hover:opacity-90 transition no-underline">
                    <i class="fa-solid fa-user-plus text-xs"></i>
                    <span>Sign up</span>
                </a>
            </div>
        `;
        return;
    }
    const name = escapeAccountText(user.fullName);
    const email = escapeAccountText(user.email);
    const initial = user.initial;
    header.innerHTML = `<div class="mobile-account-profile"><span class="account-avatar" aria-hidden="true">${initial}</span><span class="min-w-0"><span class="account-menu-name block">${name}</span><span class="account-menu-email block">${email}</span></span></div>`;
    actions.innerHTML = `<a href="/account">${accountIcon('user')}<span>My account</span></a><a href="/account#orders">${accountIcon('bag')}<span>My orders</span></a><a href="/account#track">${accountIcon('pin')}<span>Track order</span></a><a href="/account#wishlist">${accountIcon('heart')}<span>Wishlist</span></a><button type="button" class="mobile-logout logout-btn-trigger">${accountIcon('logout')}<span>Log out</span></button>`;
}

document.addEventListener('click', async (event) => {
    const trigger = event.target.closest('.account-trigger');
    if (trigger) {
        const menu = document.getElementById('account-dropdown-menu');
        const isOpen = trigger.getAttribute('aria-expanded') === 'true';
        trigger.setAttribute('aria-expanded', String(!isOpen));
        if (menu) {
            window.clearTimeout(menu._closeTimer);
            menu.classList.remove('is-closing');
            menu.hidden = isOpen;
        }
        return;
    }
    const dropdown = document.querySelector('.account-dropdown');
    if (dropdown && !dropdown.contains(event.target)) closeAccountDropdown();
    if (event.target.closest('.account-menu a')) closeAccountDropdown();
    if (event.target.closest('.logout-btn-trigger')) await handleLogout();
});

document.addEventListener('keydown', (event) => {
    const trigger = document.querySelector('.account-trigger');
    const menu = document.getElementById('account-dropdown-menu');
    if (!trigger || !menu) return;
    const items = [...menu.querySelectorAll('[role="menuitem"]')];
    const current = items.indexOf(document.activeElement);
    if (event.key === 'Escape') { closeAccountDropdown(); trigger.focus(); }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        if (menu.hidden) { menu.hidden = false; trigger.setAttribute('aria-expanded', 'true'); items[0]?.focus(); }
        else if (current < 0) items[event.key === 'ArrowDown' ? 0 : items.length - 1]?.focus();
        else items[(current + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
    }
});

function closeAccountDropdown() {
    const trigger = document.querySelector('.account-trigger');
    const menu = document.getElementById('account-dropdown-menu');
    if (trigger) trigger.setAttribute('aria-expanded', 'false');
    if (menu && !menu.hidden) {
        menu.classList.add('is-closing');
        window.clearTimeout(menu._closeTimer);
        menu._closeTimer = window.setTimeout(() => {
            menu.hidden = true;
            menu.classList.remove('is-closing');
        }, 150);
    }
}
window.addEventListener('hashchange', closeAccountDropdown);
window.addEventListener('popstate', closeAccountDropdown);

const accountNavObserver = new MutationObserver(() => renderAccountControls());
function observeAccountNav() {
    const authActions = document.getElementById('auth-actions');
    if (authActions && !authActions.dataset.accountObserver) {
        authActions.dataset.accountObserver = 'true';
        accountNavObserver.observe(authActions, { childList: true, subtree: true });
        renderAccountControls();
    }
    const drawer = document.getElementById('mobile-account-header');
    if (drawer && !drawer.dataset.accountObserver) {
        drawer.dataset.accountObserver = 'true';
        renderAccountControls();
    }
}
new MutationObserver(observeAccountNav).observe(document.documentElement, { childList: true, subtree: true });
document.addEventListener('DOMContentLoaded', observeAccountNav);
window.addEventListener('load', observeAccountNav);

function initSearchFeature() {
    const input = document.getElementById('search-input');
    const suggestions = document.getElementById('search-suggestions');
    if (!input || !suggestions || input.dataset.searchInitialized === 'true') return;
    input.dataset.searchInitialized = 'true';

    let debounceTimer;
    input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && input.value.trim()) {
            window.location.href = `/products?search=${encodeURIComponent(input.value.trim())}`;
        }
    });
    input.addEventListener('input', () => {
        const query = input.value.trim();
        window.clearTimeout(debounceTimer);
        if (query.length < 2) {
            suggestions.classList.add('hidden');
            return;
        }
        debounceTimer = window.setTimeout(() => searchProducts(query, suggestions), 300);
    });
}

async function searchProducts(query, suggestions) {
    try {
        let products = [];
        const response = await fetch(`${BASE_URL}/api/product/search?q=${encodeURIComponent(query)}`);
        if (response.ok) {
            const data = await response.json();
            products = Array.isArray(data?.products) ? data.products : (Array.isArray(data) ? data : []);
        }
        if (!products.length) {
            const allResponse = await fetch(`${BASE_URL}/api/product/all`);
            if (allResponse.ok) {
                const allProducts = await allResponse.json();
                const normalizedQuery = query.toLowerCase();
                products = (Array.isArray(allProducts) ? allProducts : []).filter((product) =>
                    [product.name, product.title, product.category, product.description]
                        .some((value) => String(value || '').toLowerCase().includes(normalizedQuery))
                );
            }
        }
        suggestions.innerHTML = products.length
            ? products.map(renderSearchResult).join('')
            : '<p class="p-4 text-xs text-stone-500 text-center font-medium">No products found.</p>';
        suggestions.classList.remove('hidden');
    } catch (error) {
        console.error('Product search failed:', error);
    }
}

function renderSearchResult(product) {
    const name = product.name || product.title || 'Product';
    const image = getImageUrl(product.imagepath, '/static/placeholder.png');
    const price = product.variants?.[0]?.price ?? product.price ?? product.discountprice ?? product.productPrice;
    const displayPrice = price == null ? '' : `<span class="block text-[11px] text-[#A0522D] font-bold">${RUPEE_SYMBOL} ${String(price).replace(/[^\d.]/g, '')}</span>`;
    return `<button type="button" data-product-url="${getProductUrl(product)}" class="search-result flex w-full items-center gap-3 p-3 hover:bg-stone-50 border-b border-stone-100 last:border-b-0 transition text-left">
        <img src="${image}" alt="${name}" class="w-10 h-10 object-contain rounded bg-stone-50 border border-stone-200">
        <span class="flex-1 min-w-0"><span class="block text-xs font-semibold text-black truncate">${name}</span>${displayPrice}</span>
        <i class="fa-solid fa-chevron-right text-[10px] text-stone-400 pr-1"></i>
    </button>`;
}

function updateCartAndAuthStatus() {
    let cartCount = 0;
    try {
        const cart = JSON.parse(localStorage.getItem('glowCart') || localStorage.getItem('glowRitualCartData') || '[]');
        if (Array.isArray(cart)) cartCount = cart.reduce((total, item) => total + (Number(item.qty || item.qtyCountOrderMetric) || 0), 0);
    } catch (error) {
        console.warn('Error computing cart count for navbar:', error);
    }
    document.querySelectorAll('#global-cart-badge, .cart-badge, #cart-count').forEach((badge) => {
        badge.textContent = String(cartCount);
    });
    renderNavbarState();
}
