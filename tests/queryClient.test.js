import test from "node:test";
import assert from "node:assert/strict";
import {
  aloraQueryClient,
  fetchWithQuery,
  invalidateAloraQueries,
  prefetchQuery
} from "../frontend/js/queryClient.js";

test("TanStack QueryClient caches and deduplicates concurrent fetchWithQuery calls", async () => {
  aloraQueryClient.clear();
  let calls = 0;
  const fetcher = async () => {
    calls++;
    await new Promise((r) => setTimeout(r, 15));
    return { items: ["serum", "face-wash"] };
  };

  const [a, b] = await Promise.all([
    fetchWithQuery(["api", "/api/products/all"], fetcher),
    fetchWithQuery(["api", "/api/products/all"], fetcher)
  ]);

  assert.equal(calls, 1);
  assert.deepEqual(a, { items: ["serum", "face-wash"] });
  assert.deepEqual(b, { items: ["serum", "face-wash"] });

  const cached = await fetchWithQuery(["api", "/api/products/all"], fetcher);
  assert.equal(calls, 1);
  assert.deepEqual(cached, { items: ["serum", "face-wash"] });
});

test("invalidateAloraQueries marks cached queries stale and refetches on next read", async () => {
  aloraQueryClient.clear();
  let version = 1;
  const fetcher = async () => ({ version: version++ });

  const first = await fetchWithQuery(["api", "/api/config/site"], fetcher);
  assert.equal(first.version, 1);

  await invalidateAloraQueries(["api"]);
  const second = await fetchWithQuery(["api", "/api/config/site"], fetcher);
  assert.equal(second.version, 2);
});

test("prefetchQuery populates QueryClient cache ahead of time", async () => {
  aloraQueryClient.clear();
  await prefetchQuery(["api", "/api/faqs"], async () => ({ count: 5 }));
  const data = aloraQueryClient.getQueryData(["api", "/api/faqs"]);
  assert.deepEqual(data, { count: 5 });
});
