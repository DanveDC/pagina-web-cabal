import { test } from "node:test";
import assert from "node:assert/strict";
import {
  hostnamesFromOrigins,
  isCloudflareDummySecret,
  resolveExpectedHostnames,
  turnstileGateMode,
  verifyTurnstile,
} from "./turnstile";

const fake = (impl: () => Promise<Response>) => (async () => impl()) as unknown as typeof fetch;
const json = (body: unknown, status = 200) =>
  Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    })
  );

const REAL_SECRET = "0x4AAAAAAA_real_secret_key_for_test";
const DUMMY_PASS_SECRET = "1x0000000000000000000000000000000AA";
const DUMMY_FAIL_SECRET = "2x0000000000000000000000000000000AA";
const DUMMY_SPENT_SECRET = "3x0000000000000000000000000000000AA";

test("turnstile: valid token (legacy positional signature)", async () => {
  assert.deepEqual(
    await verifyTurnstile("tok", "1.2.3.4", REAL_SECRET, 1000, fake(() => json({ success: true }))),
    { ok: true }
  );
});

test("turnstile: invalid token", async () => {
  const r = await verifyTurnstile(
    "tok",
    "1.2.3.4",
    REAL_SECRET,
    1000,
    fake(() => json({ success: false }))
  );
  assert.deepEqual(r, { ok: false, reason: "invalid_token" });
});

test("turnstile: missing token never calls Cloudflare", async () => {
  let called = false;
  const r = await verifyTurnstile(
    null,
    "1.2.3.4",
    REAL_SECRET,
    1000,
    fake(() => {
      called = true;
      return json({});
    })
  );
  assert.deepEqual(r, { ok: false, reason: "missing_token" });
  assert.equal(called, false);
});

test("turnstile: network error fails closed", async () => {
  const r = await verifyTurnstile(
    "tok",
    "1.2.3.4",
    REAL_SECRET,
    1000,
    fake(() => Promise.reject(new Error("down")))
  );
  assert.deepEqual(r, { ok: false, reason: "unavailable" });
});

test("turnstile: enforces expectedAction and expectedHostnames for real secrets", async () => {
  const ok = await verifyTurnstile("tok", "1.2.3.4", REAL_SECRET, {
    expectedAction: "emitir_hogar",
    expectedHostnames: ["cabalasesores.com", "www.cabalasesores.com"],
    fetchImpl: fake(() =>
      json({ success: true, action: "emitir_hogar", hostname: "WWW.CABALASESORES.COM" })
    ),
  });
  assert.deepEqual(ok, { ok: true });

  const wrongAction = await verifyTurnstile("tok", "1.2.3.4", REAL_SECRET, {
    expectedAction: "emitir_hogar",
    expectedHostnames: ["cabalasesores.com"],
    fetchImpl: fake(() =>
      json({ success: true, action: "consultar_cliente", hostname: "cabalasesores.com" })
    ),
  });
  assert.deepEqual(wrongAction, { ok: false, reason: "invalid_token" });

  const missingAction = await verifyTurnstile("tok", "1.2.3.4", REAL_SECRET, {
    expectedAction: "emitir_hogar",
    fetchImpl: fake(() => json({ success: true, hostname: "cabalasesores.com" })),
  });
  assert.deepEqual(missingAction, { ok: false, reason: "invalid_token" });

  const wrongHost = await verifyTurnstile("tok", "1.2.3.4", REAL_SECRET, {
    expectedAction: "emitir_hogar",
    expectedHostnames: ["cabalasesores.com"],
    fetchImpl: fake(() =>
      json({ success: true, action: "emitir_hogar", hostname: "evil.example.com" })
    ),
  });
  assert.deepEqual(wrongHost, { ok: false, reason: "invalid_token" });

  const missingHost = await verifyTurnstile("tok", "1.2.3.4", REAL_SECRET, {
    expectedHostnames: ["cabalasesores.com"],
    fetchImpl: fake(() => json({ success: true, action: "emitir_hogar" })),
  });
  assert.deepEqual(missingHost, { ok: false, reason: "invalid_token" });
});

test("turnstile: skips action/hostname checks ONLY for official Cloudflare dummy secrets", async () => {
  assert.equal(isCloudflareDummySecret(DUMMY_PASS_SECRET), true);
  assert.equal(isCloudflareDummySecret(DUMMY_FAIL_SECRET), true);
  assert.equal(isCloudflareDummySecret(DUMMY_SPENT_SECRET), true);
  assert.equal(isCloudflareDummySecret(REAL_SECRET), false);

  const dummyOk = await verifyTurnstile("tok", "1.2.3.4", DUMMY_PASS_SECRET, {
    expectedAction: "consultar_cliente",
    expectedHostnames: ["cabalasesores.com"],
    fetchImpl: fake(() => json({ success: true, hostname: "example.com" })),
  });
  assert.deepEqual(dummyOk, { ok: true });

  // Dummy secret still respects success: false
  const dummyFail = await verifyTurnstile("tok", "1.2.3.4", DUMMY_FAIL_SECRET, {
    expectedAction: "consultar_cliente",
    expectedHostnames: ["cabalasesores.com"],
    fetchImpl: fake(() => json({ success: false, hostname: "example.com" })),
  });
  assert.deepEqual(dummyFail, { ok: false, reason: "invalid_token" });
});

test("hostnamesFromOrigins and resolveExpectedHostnames fall back to validated Host header", () => {
  assert.deepEqual(
    hostnamesFromOrigins([
      "https://cabalasesores.com",
      "https://WWW.CABALASESORES.COM:443",
      "https://cabalasesores.com",
      "not-a-url",
    ]),
    ["cabalasesores.com", "www.cabalasesores.com"]
  );

  // Prefers ALLOWED_ORIGINS when present.
  assert.deepEqual(
    resolveExpectedHostnames(["https://cabalasesores.com"], "other.example:3000"),
    ["cabalasesores.com"]
  );
  // Falls back to Host header (port stripped, lowercased) when ALLOWED_ORIGINS is empty.
  assert.deepEqual(resolveExpectedHostnames([], "CABALASESORES.COM:443"), ["cabalasesores.com"]);
  assert.deepEqual(resolveExpectedHostnames([], "localhost:3000"), ["localhost"]);
  assert.deepEqual(resolveExpectedHostnames([], null), []);
});

test("turnstile: trims whitespace tokens and rejects blank tokens before calling Cloudflare", async () => {
  let called = false;
  const blank = await verifyTurnstile("   ", "1.2.3.4", REAL_SECRET, {
    fetchImpl: fake(() => {
      called = true;
      return json({ success: true });
    }),
  });
  assert.deepEqual(blank, { ok: false, reason: "missing_token" });
  assert.equal(called, false);

  let sentResponse = "";
  const trimmed = await verifyTurnstile("  tok123  ", "1.2.3.4", REAL_SECRET, {
    fetchImpl: (async (_u: string | URL | Request, init?: RequestInit) => {
      sentResponse = (init?.body as URLSearchParams).get("response") ?? "";
      return json({ success: true });
    }) as unknown as typeof fetch,
  });
  assert.deepEqual(trimmed, { ok: true });
  assert.equal(sentResponse, "tok123");
});

test("turnstileGateMode fails closed in production when secret missing or dummy secret used in live produccion", () => {
  assert.deepEqual(
    turnstileGateMode({ isProd: true, scProxyEnabled: true, secretKey: "" }),
    { mode: "misconfigured" }
  );
  assert.deepEqual(
    turnstileGateMode({ isProd: true, scProxyEnabled: true, secretKey: "   " }),
    { mode: "misconfigured" }
  );
  // Dummy secrets MUST fail closed in live production (scAmbiente === "produccion").
  for (const dummy of [DUMMY_PASS_SECRET, DUMMY_FAIL_SECRET, DUMMY_SPENT_SECRET]) {
    assert.deepEqual(
      turnstileGateMode({
        isProd: true,
        scProxyEnabled: true,
        secretKey: dummy,
        scAmbiente: "produccion",
      }),
      { mode: "misconfigured" }
    );
    // Still allowed in pruebas / staging.
    assert.deepEqual(
      turnstileGateMode({
        isProd: true,
        scProxyEnabled: true,
        secretKey: dummy,
        scAmbiente: "pruebas",
      }),
      { mode: "enforce" }
    );
  }
  assert.deepEqual(
    turnstileGateMode({
      isProd: true,
      scProxyEnabled: true,
      secretKey: REAL_SECRET,
      scAmbiente: "produccion",
    }),
    { mode: "enforce" }
  );
  assert.deepEqual(
    turnstileGateMode({ isProd: false, scProxyEnabled: true, secretKey: REAL_SECRET }),
    { mode: "enforce" }
  );
  assert.deepEqual(
    turnstileGateMode({ isProd: false, scProxyEnabled: true, secretKey: "" }),
    { mode: "skip" }
  );
  assert.deepEqual(
    turnstileGateMode({ isProd: true, scProxyEnabled: false, secretKey: "" }),
    { mode: "skip" }
  );
});
