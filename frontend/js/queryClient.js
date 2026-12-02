import { QueryClient, QueryObserver } from "./tanstack-query-core.js";

const DEFAULT_STALE_TIME_MS = 5 * 60 * 1000; // 5 minutes
const DEFAULT_GC_TIME_MS = 15 * 60 * 1000;   // 15 minutes
const STORAGE_PREFIX = "alora_tq_cache_";

export const aloraQueryClient = new QueryClient({
    defaultOptions: {
        queries: {
            staleTime: DEFAULT_STALE_TIME_MS,
            gcTime: DEFAULT_GC_TIME_MS,
            retry: 1,
            refetchOnWindowFocus: false
        }
    }
});

function readSessionCache(storageKey, staleTimeMs) {
    if (typeof sessionStorage === "undefined") return undefined;
    try {
        const raw = sessionStorage.getItem(storageKey);
        if (!raw) return undefined;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed.timestamp !== "number") return undefined;
        if (Date.now() - parsed.timestamp >= staleTimeMs) return undefined;
        return parsed;
    } catch {
        return undefined;
    }
}

function writeSessionCache(storageKey, data) {
    if (typeof sessionStorage === "undefined" || data === undefined) return;
    try {
        sessionStorage.setItem(storageKey, JSON.stringify({
            timestamp: Date.now(),
            data
        }));
    } catch {}
}

export async function fetchWithQuery(queryKey, queryFn, options = {}) {
    const normalizedKey = Array.isArray(queryKey) ? queryKey : [String(queryKey)];
    const staleTime = typeof options.staleTime === "number" ? options.staleTime : DEFAULT_STALE_TIME_MS;
    const storageKey = `${STORAGE_PREFIX}${JSON.stringify(normalizedKey)}`;

    const existingState = aloraQueryClient.getQueryState(normalizedKey);
    if (!existingState?.data) {
        const hydrated = readSessionCache(storageKey, staleTime);
        if (hydrated && hydrated.data !== undefined) {
            aloraQueryClient.setQueryData(normalizedKey, hydrated.data, {
                updatedAt: hydrated.timestamp
            });
        }
    }

    const result = await aloraQueryClient.fetchQuery({
        queryKey: normalizedKey,
        queryFn: async (ctx) => {
            const data = await queryFn(ctx);
            writeSessionCache(storageKey, data);
            return data;
        },
        staleTime,
        gcTime: typeof options.gcTime === "number" ? options.gcTime : DEFAULT_GC_TIME_MS,
        retry: typeof options.retry === "number" ? options.retry : 1
    });

    return result;
}

export function prefetchQuery(queryKey, queryFn, options = {}) {
    const normalizedKey = Array.isArray(queryKey) ? queryKey : [String(queryKey)];
    return aloraQueryClient.prefetchQuery({
        queryKey: normalizedKey,
        queryFn,
        staleTime: typeof options.staleTime === "number" ? options.staleTime : DEFAULT_STALE_TIME_MS
    });
}

export function observeQuery(queryKey, queryFn, onUpdate, options = {}) {
    const normalizedKey = Array.isArray(queryKey) ? queryKey : [String(queryKey)];
    const observer = new QueryObserver(aloraQueryClient, {
        queryKey: normalizedKey,
        queryFn,
        staleTime: typeof options.staleTime === "number" ? options.staleTime : DEFAULT_STALE_TIME_MS
    });
    const unsubscribe = observer.subscribe((result) => {
        if (typeof onUpdate === "function") {
            onUpdate(result);
        }
    });
    return unsubscribe;
}

export async function invalidateAloraQueries(queryKeyPrefix = ["api"]) {
    const normalizedKey = Array.isArray(queryKeyPrefix) ? queryKeyPrefix : [String(queryKeyPrefix)];
    if (typeof sessionStorage !== "undefined") {
        try {
            const keysToRemove = [];
            for (let i = 0; i < sessionStorage.length; i++) {
                const k = sessionStorage.key(i);
                if (k && k.startsWith(STORAGE_PREFIX)) {
                    keysToRemove.push(k);
                }
            }
            keysToRemove.forEach((k) => sessionStorage.removeItem(k));
        } catch {}
    }
    await aloraQueryClient.invalidateQueries({ queryKey: normalizedKey });
}

if (typeof window !== "undefined") {
    window.aloraQueryClient = aloraQueryClient;
    window.invalidateAloraQueries = invalidateAloraQueries;
}
