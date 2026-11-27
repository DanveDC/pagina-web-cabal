// Pure in-memory fixed-window rate limiter (no server-only import so it can run
// in src/proxy.ts, route handlers, and node:test).
// Anchored on globalThis via Symbol.for so Next.js route bundles and proxy share
// one in-process store. Single-instance only; for horizontal scaling, back with
// Redis / Upstash (same interface).

type Bucket = { count: number; resetAt: number };

type RateLimitGlobalState = {
  store: Map<string, Bucket>;
  lastSweep: number;
};

const RATE_LIMIT_SYMBOL = Symbol.for("cabal.rateLimitStore");

function getState(): RateLimitGlobalState {
  const g = globalThis as Record<symbol, RateLimitGlobalState | undefined>;
  let state = g[RATE_LIMIT_SYMBOL];
  if (!state) {
    state = { store: new Map<string, Bucket>(), lastSweep: 0 };
    g[RATE_LIMIT_SYMBOL] = state;
  }
  return state;
}

// Hard ceiling so a flood of distinct keys cannot exhaust memory. When full we
// drop the oldest-expiring bucket (best effort — Map preserves insertion order,
// and expired buckets are deleted before re-insertion to refresh order).
const MAX_KEYS = 50_000;

function sweep(now: number) {
  const state = getState();
  if (now - state.lastSweep < 15_000) return;
  state.lastSweep = now;
  for (const [key, bucket] of state.store) {
    if (bucket.resetAt <= now) state.store.delete(key);
  }
}

export interface RateLimitResult {
  ok: boolean;
  limit: number;
  remaining: number;
  resetAt: number;
  retryAfterSec: number;
}

export function rateLimit(
  key: string,
  max: number,
  windowMs: number,
  now: number = Date.now()
): RateLimitResult {
  sweep(now);
  const { store } = getState();

  let bucket = store.get(key);
  if (!bucket || bucket.resetAt <= now) {
    // Delete expired key before re-inserting so Map insertion order refreshes.
    if (bucket) store.delete(key);
    if (store.size >= MAX_KEYS) {
      const oldest = store.keys().next().value;
      if (oldest !== undefined) store.delete(oldest);
    }
    bucket = { count: 0, resetAt: now + windowMs };
    store.set(key, bucket);
  }

  bucket.count += 1;
  const remaining = Math.max(0, max - bucket.count);
  const ok = bucket.count <= max;

  return {
    ok,
    limit: max,
    remaining,
    resetAt: bucket.resetAt,
    retryAfterSec: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
  };
}

/**
 * Non-mutating check to see whether a bucket has already reached its limit.
 * Useful when only failed attempts should consume quota.
 */
export function checkRateLimit(
  key: string,
  max: number,
  now: number = Date.now()
): RateLimitResult {
  sweep(now);
  const bucket = getState().store.get(key);
  if (!bucket || bucket.resetAt <= now) {
    return {
      ok: true,
      limit: max,
      remaining: max,
      resetAt: now,
      retryAfterSec: 1,
    };
  }
  const remaining = Math.max(0, max - bucket.count);
  const ok = bucket.count < max;
  return {
    ok,
    limit: max,
    remaining,
    resetAt: bucket.resetAt,
    retryAfterSec: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
  };
}

/** Test helper. */
export function __resetRateLimits(): void {
  const state = getState();
  state.store.clear();
  state.lastSweep = 0;
}
