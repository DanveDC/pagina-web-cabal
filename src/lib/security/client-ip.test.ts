import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveClientIp } from "./client-ip";
import { __resetRateLimits, checkRateLimit, rateLimit } from "./rate-limit-core";

test("resolveClientIp: explicitly empty IP_HEADER returns no-ip without reading spoofable headers", () => {
  const h = new Headers({
    "do-connecting-ip": "198.51.100.10",
    "x-forwarded-for": "203.0.113.5, 198.51.100.20",
    "x-real-ip": "198.51.100.30",
    "cf-connecting-ip": "198.51.100.40",
  });
  assert.equal(resolveClientIp(h, ""), "no-ip");
  assert.equal(resolveClientIp(h, "   "), "no-ip");
});

test("resolveClientIp: configured header reads ONLY that header and never falls back to XFF/x-real-ip/cf-connecting-ip", () => {
  const spoofedOnly = new Headers({
    "x-forwarded-for": "1.2.3.4, 5.6.7.8",
    "x-real-ip": "9.9.9.9",
    "cf-connecting-ip": "8.8.8.8",
  });
  assert.equal(resolveClientIp(spoofedOnly, "do-connecting-ip"), "no-ip");
  assert.equal(resolveClientIp(spoofedOnly, undefined), "no-ip");

  const withTrusted = new Headers({
    "do-connecting-ip": "203.0.113.1, 198.51.100.77",
    "x-forwarded-for": "1.1.1.1",
  });
  assert.equal(resolveClientIp(withTrusted, "do-connecting-ip"), "198.51.100.77");
  assert.equal(resolveClientIp(withTrusted, undefined), "198.51.100.77");

  const customHeader = new Headers({
    "x-real-ip": "192.0.2.55",
    "do-connecting-ip": "198.51.100.99",
  });
  assert.equal(resolveClientIp(customHeader, "x-real-ip"), "192.0.2.55");
});

test("rateLimit and checkRateLimit enforce limits without mutating on pre-check", () => {
  __resetRateLimits();
  const t0 = 1_700_000_000_000;
  assert.equal(checkRateLimit("k", 2, t0).ok, true);
  assert.equal(checkRateLimit("k", 2, t0).remaining, 2);

  assert.equal(rateLimit("k", 2, 60_000, t0).ok, true);
  assert.equal(checkRateLimit("k", 2, t0 + 1).ok, true);
  assert.equal(checkRateLimit("k", 2, t0 + 1).remaining, 1);

  assert.equal(rateLimit("k", 2, 60_000, t0 + 2).ok, true);
  assert.equal(checkRateLimit("k", 2, t0 + 3).ok, false);
  assert.equal(rateLimit("k", 2, 60_000, t0 + 4).ok, false);

  // After window expires, bucket resets.
  assert.equal(checkRateLimit("k", 2, t0 + 60_001).ok, true);
  assert.equal(rateLimit("k", 2, 60_000, t0 + 60_001).ok, true);
});

test("rateLimit store is anchored on globalThis and refreshes Map insertion order on rollover", () => {
  __resetRateLimits();
  const state = (globalThis as Record<symbol, { store: Map<string, unknown> } | undefined>)[
    Symbol.for("cabal.rateLimitStore")
  ];
  assert.ok(state && state.store instanceof Map);

  const t0 = 1_700_000_000_000;
  rateLimit("a", 5, 1_000, t0);
  rateLimit("b", 5, 10_000, t0 + 1);
  assert.deepEqual([...state.store.keys()], ["a", "b"]);

  // After "a" expires, rolling it over deletes and re-inserts so "a" is newest.
  rateLimit("a", 5, 1_000, t0 + 2_000);
  assert.deepEqual([...state.store.keys()], ["b", "a"]);
});
