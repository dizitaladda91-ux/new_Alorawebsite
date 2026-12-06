/**
 * Multi-tab authentication synchronization using the BroadcastChannel API
 * with a localStorage `storage` event fallback and a global fetch 401 safety net.
 */

const AUTH_CHANNEL_NAME = "auth";
const AUTH_STORAGE_FALLBACK_KEY = "alora_auth_sync_event";

let sharedChannel = null;
let isInterceptorInstalled = false;
let isSyncInitialized = false;

/**
 * Checks whether code is running in a browser environment (SSR-safe).
 * @returns {boolean}
 */
function isBrowser() {
    return typeof window !== "undefined" && typeof document !== "undefined";
}

/**
 * Returns true if the current page is the login page (prevents redirect loops).
 * @returns {boolean}
 */
export function isLoginPage() {
    if (!isBrowser()) return false;
    const path = window.location.pathname.toLowerCase();
    return path === "/login" || path.endsWith("/login.html");
}

/**
 * Resolves the login URL relative to the current path.
 * @returns {string}
 */
function getLoginUrl() {
    return "./login.html";
}

/**
 * Resolves the post-login destination URL based on user role.
 * @param {string} [role]
 * @returns {string}
 */
export function getDashboardUrlForRole(role) {
    const normalized = String(role || "").toLowerCase().trim();
    if (normalized === "admin") return "./admin.html";
    if (normalized === "seoadmin") return "./seoadmin.html";
    if (normalized === "affiliate") return "./affiliate.html";
    return "./account.html";
}

/**
 * Clears all client-side authentication state from sessionStorage and localStorage.
 */
export function clearLocalAuthState() {
    if (!isBrowser()) return;
    try {
        sessionStorage.removeItem("tabAuthActive");
        sessionStorage.removeItem("user");
        sessionStorage.removeItem("userRole");
    } catch {}
    try {
        localStorage.removeItem("user");
        localStorage.removeItem("userRole");
        localStorage.removeItem("token");
        localStorage.removeItem("userToken");
        localStorage.removeItem("tabAuthActive");
    } catch {}
}

/**
 * Redirects to /login unless the user is already on the login page.
 */
export function redirectToLogin() {
    if (!isBrowser() || isLoginPage()) return;
    window.location.replace(getLoginUrl());
}

/**
 * Lazily returns a singleton BroadcastChannel("auth") instance if supported.
 * @returns {BroadcastChannel | null}
 */
export function getAuthChannel() {
    if (!isBrowser() || typeof BroadcastChannel === "undefined") {
        return null;
    }
    if (!sharedChannel) {
        sharedChannel = new BroadcastChannel(AUTH_CHANNEL_NAME);
    }
    return sharedChannel;
}

/**
 * Broadcasts an auth event ('LOGOUT' or 'LOGIN') to all other open tabs.
 * Uses BroadcastChannel("auth") and triggers a localStorage `storage` event fallback.
 * @param {"LOGOUT" | "LOGIN"} type
 * @param {Record<string, unknown>} [payload]
 */
export function postAuthEvent(type, payload = {}) {
    if (!isBrowser()) return;
    const message = {
        type,
        ...payload,
        timestamp: Date.now()
    };

    const channel = getAuthChannel();
    if (channel) {
        try {
            channel.postMessage(message);
        } catch (err) {
            console.warn("BroadcastChannel postMessage failed:", err);
        }
    }

    // Fallback for browsers without BroadcastChannel support:
    // Writing a timestamped payload to localStorage fires `storage` in other tabs.
    try {
        localStorage.setItem(AUTH_STORAGE_FALLBACK_KEY, JSON.stringify(message));
        localStorage.removeItem(AUTH_STORAGE_FALLBACK_KEY);
    } catch (err) {
        console.warn("localStorage auth sync fallback failed:", err);
    }
}

/**
 * Logs out the current tab: calls server logout endpoint, clears local state,
 * broadcasts { type: 'LOGOUT' } to other tabs, and redirects this tab to /login.
 * Note: The sender tab does not receive its own BroadcastChannel/storage event,
 * so it clears state and redirects explicitly here.
 * @param {{ apiBaseUrl?: string, headers?: Record<string, string> }} [options]
 */
export async function performLogout(options = {}) {
    const apiBaseUrl = options.apiBaseUrl ?? "";
    const headers = options.headers || { "Content-Type": "application/json" };

    try {
        await fetch(`${apiBaseUrl}/api/auth/logout`, {
            method: "POST",
            headers,
            credentials: "include"
        });
    } catch (err) {
        console.error("Logout API error:", err);
    } finally {
        clearLocalAuthState();
        postAuthEvent("LOGOUT");
        redirectToLogin();
    }
}

/**
 * Initializes multi-tab listeners for LOGOUT and LOGIN events.
 * Returns a cleanup function that closes the channel and removes listeners.
 * @param {{ onLogout?: () => void, onLogin?: (data: any) => void }} [callbacks]
 * @returns {() => void}
 */
export function initAuthSyncListener(callbacks = {}) {
    if (!isBrowser()) return () => {};
    if (isSyncInitialized) return () => {};
    isSyncInitialized = true;

    let lastHandledTimestamp = 0;

    const handleAuthMessage = (data) => {
        if (!data || typeof data !== "object") return;
        // Deduplicate if both BroadcastChannel and storage fallback fire
        if (data.timestamp && data.timestamp === lastHandledTimestamp) return;
        if (data.timestamp) lastHandledTimestamp = data.timestamp;

        if (data.type === "LOGOUT") {
            clearLocalAuthState();
            if (typeof callbacks.onLogout === "function") {
                callbacks.onLogout();
            }
            redirectToLogin();
        } else if (data.type === "LOGIN") {
            if (typeof callbacks.onLogin === "function") {
                callbacks.onLogin(data);
            }
            if (isLoginPage()) {
                const targetUrl = data.targetUrl || getDashboardUrlForRole(data.role);
                window.location.replace(targetUrl);
            }
        }
    };

    const channel = getAuthChannel();
    const onChannelMessage = (event) => handleAuthMessage(event.data);
    if (channel) {
        channel.addEventListener("message", onChannelMessage);
    }

    const onStorageEvent = (event) => {
        if (event.key !== AUTH_STORAGE_FALLBACK_KEY || !event.newValue) return;
        try {
            const parsed = JSON.parse(event.newValue);
            handleAuthMessage(parsed);
        } catch {
            // Ignore malformed storage payloads
        }
    };
    window.addEventListener("storage", onStorageEvent);

    const cleanup = () => {
        if (channel) {
            channel.removeEventListener("message", onChannelMessage);
            try {
                channel.close();
            } catch {}
            if (sharedChannel === channel) {
                sharedChannel = null;
            }
        }
        window.removeEventListener("storage", onStorageEvent);
        isSyncInitialized = false;
    };

    window.addEventListener("pagehide", cleanup, { once: true });
    return cleanup;
}

/**
 * Safety-net fetch interceptor: redirects to /login on unexpected 401 responses
 * when the user had an active local session or is on a protected page.
 */
export function installFetch401Interceptor() {
    if (!isBrowser() || isInterceptorInstalled || typeof window.fetch !== "function") {
        return;
    }
    isInterceptorInstalled = true;

    const nativeFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
        const response = await nativeFetch(input, init);
        if (response && response.status === 401) {
            const urlStr = typeof input === "string" ? input : (input?.url || "");
            const isAuthAttempt = /\/api\/auth\/(login|register|verify-2fa|logout|forgot-password|reset-password)/i.test(urlStr);
            const isPassiveSessionProbe = /\/api\/auth\/(me|session)/i.test(urlStr);
            const hadLocalUser = Boolean(localStorage.getItem("user") || sessionStorage.getItem("user"));

            if (!isAuthAttempt && !(isPassiveSessionProbe && !hadLocalUser)) {
                clearLocalAuthState();
                postAuthEvent("LOGOUT");
                redirectToLogin();
            }
        }
        return response;
    };
}
