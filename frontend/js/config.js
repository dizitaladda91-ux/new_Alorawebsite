import { aloraQueryClient, fetchWithQuery, invalidateAloraQueries } from "./queryClient.js";
import { initAuthSyncListener, installFetch401Interceptor } from "./authChannel.js";

initAuthSyncListener();
installFetch401Interceptor();

if (typeof window !== "undefined" && !window.__aloraErrorHandlersInstalled) {
    window.__aloraErrorHandlersInstalled = true;
    window.addEventListener("unhandledrejection", (event) => {
        console.error("Unhandled async error:", event.reason);
    });
}

export function notifyUser(message, type = "error", durationMs = 4500) {
    const text = String(message || "Something went wrong. Please try again.");
    if (typeof window !== "undefined" && typeof window.showToast === "function") {
        window.showToast(text, type, durationMs);
        return;
    }
    if (typeof document === "undefined") return;
    const banner = document.createElement("div");
    const isError = type === "error";
    const isWarning = type === "warning";
    banner.style.cssText = `position:fixed;top:16px;right:16px;z-index:99999;max-width:360px;padding:12px 16px;border-radius:12px;font-size:13px;font-weight:600;box-shadow:0 10px 25px rgba(0,0,0,0.18);color:#fff;background:${isError ? "#dc2626" : isWarning ? "#d97706" : "#059669"};`;
    banner.textContent = text;
    document.body.appendChild(banner);
    setTimeout(() => banner.remove(), durationMs);
}

const DEFAULT_LOCAL_BACKEND_PORT = 5000;
function computeBaseUrl() {
    const { protocol, hostname } = window.location;
    if (protocol === 'file:') {
        return `http://localhost:${DEFAULT_LOCAL_BACKEND_PORT}`;
    }
    if (hostname === 'localhost' || hostname === '127.0.0.1') {
        return `${protocol}//${hostname}:${DEFAULT_LOCAL_BACKEND_PORT}`;
    }
    return "";
}
const BASE_URL = computeBaseUrl();
try {
    localStorage.removeItem("token");
    localStorage.removeItem("userToken");
    sessionStorage.removeItem("token");
} catch {}
export function getImageUrl(imagePath, fallback = "/static/placeholder.png") {
    if (!imagePath || typeof imagePath !== 'string') return fallback;
    const trimmed = imagePath.trim();
    if (!trimmed) return fallback;

    // Handle Cloudinary and absolute URLs safely without deleting path segments
    if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith('data:')) {
        // Remove any obsolete restrictive transformation strings if previously stored
        return trimmed
            .replace('/upload/f_auto,q_auto,w_400,c_limit/', '/upload/')
            .replace('/upload/f_auto,q_auto:best,w_1400,c_limit,dpr_auto/', '/upload/');
    }

    const base = String(BASE_URL).replace(/\/+$/, '');
    const normalized = trimmed.replace(/^\.?\//, '/');
    return `${base}${normalized.startsWith('/') ? normalized : '/' + normalized}`;
}
export function getProductUrl(product) {
    const slug = String(product?.slug || product?.name || "product")
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
    return `/product/${encodeURIComponent(slug || "product")}`;
}
export function getAuthHeaders(headers = {}, isJson = true) {
    const base = isJson ? { "Content-Type": "application/json" } : {};
    const result = {
        ...base,
        ...headers
    };
    if (result["Content-Type"] === null || result["Content-Type"] === undefined || result["Content-Type"] === false) {
        delete result["Content-Type"];
    }
    return result;
}

export function getAuthUploadHeaders(headers = {}) {
    return getAuthHeaders(headers, false);
}
async function rawFetchJson(url, options = {}) {
    let response;
    try {
        response = await fetch(url, options);
    } catch {
        throw new Error(`Network request failed for ${url}. Check the API deployment, CORS, and internet connection.`);
    }
    const contentType = response.headers.get("content-type") || "";
    let data = null;
    let rawText = "";
    try {
        if (contentType.includes("application/json")) {
            data = await response.json();
        } else {
            rawText = await response.text();
        }
    } catch {
        rawText = "The API returned an unreadable response.";
    }
    if (!response.ok) {
        const errorMessage = data?.error || data?.message || rawText.trim() || `API request failed (${response.status})`;
        throw new Error(errorMessage);
    }
    if (data === null) {
        throw new Error(rawText.trim() || "Server returned an empty JSON response.");
    }
    return data;
}

export async function safeFetchJson(url, options = {}) {
    const method = (options.method || 'GET').toUpperCase();
    const isGetMethod = method === 'GET';
    if (isGetMethod && !options.skipQueryCache) {
        return fetchWithQuery(["api", url], () => rawFetchJson(url, options), {
            staleTime: options.staleTime
        });
    }
    const data = await rawFetchJson(url, options);
    if (!isGetMethod) {
        invalidateAloraQueries(["api"]).catch(() => {});
    }
    return data;
}
export const GOOGLE_SHEET_API_URL = "https://script.google.com/macros/s/AKfycbyyeLQYUdCrT8FxwDNLv-wVGF_YfC4aK4G4g4g2rRnWvtqeJeySVghAUFF1eN_atdnk/exec";
if (typeof window !== 'undefined') {
    window.BASE_URL = BASE_URL;
    window.getImageUrl = getImageUrl;
    window.getProductUrl = getProductUrl;
    window.getAuthHeaders = getAuthHeaders;
    window.safeFetchJson = safeFetchJson;
}
export default BASE_URL;
