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
  const logs: string[] = [];
  const r = await verifyTurnstile("tok", "1.2.3.4", REAL_SECRET, {
    timeoutMs: 1000,
    retryDelayMs: 0,
    logWarn: (msg) => logs.push(msg),
    fetchImpl: fake(() => Promise.reject(new Error("down"))),
  });
  assert.deepEqual(r, { ok: false, reason: "unavailable" });
  assert.equal(logs.length, 2);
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

test("turnstile: retries once on transient network error and succeeds on attempt 2", async () => {
  const logs: string[] = [];
  const signals: Array<AbortSignal | null | undefined> = [];
  let calls = 0;

  const r = await verifyTurnstile("tok-transient", "203.0.113.10", REAL_SECRET, {
    timeoutMs: 1000,
    retryDelayMs: 0,
    logWarn: (msg) => logs.push(msg),
    fetchImpl: (async (_url: string | URL | Request, init?: RequestInit) => {
      calls++;
      signals.push(init?.signal);
      assert.equal(init?.method, "POST");
      assert.equal(init?.redirect, "error");
      assert.deepEqual(init?.headers, { Accept: "application/json" });
      assert.ok(init?.body instanceof URLSearchParams);
      if (calls === 1) {
        const err = new TypeError("fetch failed: https://secret-url");
        (err as Error & { cause?: unknown }).cause = { code: "UND_ERR_CONNECT_TIMEOUT" };
        throw err;
      }
      return json({ success: true });
    }) as unknown as typeof fetch,
  });

  assert.deepEqual(r, { ok: true });
  assert.equal(calls, 2);
  assert.equal(signals.length, 2);
  assert.ok(signals[0] && signals[1] && signals[0] !== signals[1]);
  assert.deepEqual(logs, [
    "[turnstile] siteverify error=TypeError cause=UND_ERR_CONNECT_TIMEOUT attempt=1",
  ]);
});

test("turnstile: retries once on HTTP 502 and succeeds on attempt 2", async () => {
  const logs: string[] = [];
  let calls = 0;
  let bodyCancelled = false;

  const r = await verifyTurnstile("tok-502", "203.0.113.11", REAL_SECRET, {
    timeoutMs: 1000,
    retryDelayMs: 0,
    logWarn: (msg) => logs.push(msg),
    fetchImpl: (async () => {
      calls++;
      if (calls === 1) {
        const stream = new ReadableStream({
          cancel() {
            bodyCancelled = true;
          },
        });
        return new Response(stream, { status: 502 });
      }
      return json({ success: true });
    }) as unknown as typeof fetch,
  });

  assert.deepEqual(r, { ok: true });
  assert.equal(calls, 2);
  assert.equal(bodyCancelled, true);
  assert.deepEqual(logs, ["[turnstile] siteverify http=502 attempt=1"]);
});

test("turnstile: does NOT retry on HTTP 400 or success=false", async () => {
  const logs400: string[] = [];
  let calls400 = 0;

  const r400 = await verifyTurnstile("tok-400", "203.0.113.12", REAL_SECRET, {
    timeoutMs: 1000,
    retryDelayMs: 0,
    logWarn: (msg) => logs400.push(msg),
    fetchImpl: (async () => {
      calls400++;
      return new Response("bad request", { status: 400 });
    }) as unknown as typeof fetch,
  });

  assert.deepEqual(r400, { ok: false, reason: "unavailable" });
  assert.equal(calls400, 1);
  assert.deepEqual(logs400, ["[turnstile] siteverify http=400 attempt=1"]);

  const logsFalse: string[] = [];
  let callsFalse = 0;

  const rFalse = await verifyTurnstile("tok-false", "203.0.113.12", REAL_SECRET, {
    timeoutMs: 1000,
    retryDelayMs: 0,
    logWarn: (msg) => logsFalse.push(msg),
    fetchImpl: (async () => {
      callsFalse++;
      return json({ success: false, "error-codes": ["timeout-or-duplicate"] });
    }) as unknown as typeof fetch,
  });

  assert.deepEqual(rFalse, { ok: false, reason: "invalid_token" });
  assert.equal(callsFalse, 1);
  assert.deepEqual(logsFalse, ["[turnstile] siteverify rejected codes=[timeout-or-duplicate]"]);
});

test("turnstile: logs sanitized diagnostics and NEVER leaks secret, token, or remoteIp", async () => {
  const secret = "0x4AAAAAAA_SUPER_SECRET_VALUE";
  const token = "cf-turnstile-sensitive-token-xyz";
  const remoteIp = "198.51.100.42";
  const allLogs: string[] = [];
  const logWarn = (msg: string) => allLogs.push(msg);

  // 1. error-codes (sanitizes unsafe values and caps at 6)
  await verifyTurnstile(token, remoteIp, secret, {
    retryDelayMs: 0,
    logWarn,
    fetchImpl: fake(() =>
      json({
        success: false,
        "error-codes": [
          "timeout-or-duplicate",
          `bad ${secret}`,
          "invalid-input-response",
          "code_3",
          "code_4",
          "code_5",
          "code_6",
          "code_7_dropped",
          123,
        ],
      })
    ),
  });
  assert.equal(
    allLogs.at(-1),
    "[turnstile] siteverify rejected codes=[timeout-or-duplicate,invalid-input-response,code_3,code_4,code_5,code_6]"
  );

  // 2. action_mismatch (valid actual action and unsafe/missing actual action)
  await verifyTurnstile(token, remoteIp, secret, {
    expectedAction: "emitir_hogar",
    retryDelayMs: 0,
    logWarn,
    fetchImpl: fake(() => json({ success: true, action: "consultar_cliente" })),
  });
  assert.equal(
    allLogs.at(-1),
    "[turnstile] siteverify action_mismatch expected=emitir_hogar got=consultar_cliente"
  );

  await verifyTurnstile(token, remoteIp, secret, {
    expectedAction: "emitir_hogar",
    retryDelayMs: 0,
    logWarn,
    fetchImpl: fake(() => json({ success: true, action: `bad action ${token}` })),
  });
  assert.equal(
    allLogs.at(-1),
    "[turnstile] siteverify action_mismatch expected=emitir_hogar got=none"
  );

  // 3. hostname_mismatch (valid hostname and unsafe hostname)
  await verifyTurnstile(token, remoteIp, secret, {
    expectedHostnames: ["cabalasesores.com"],
    retryDelayMs: 0,
    logWarn,
    fetchImpl: fake(() => json({ success: true, hostname: "EVIL.EXAMPLE.COM" })),
  });
  assert.equal(allLogs.at(-1), "[turnstile] siteverify hostname_mismatch got=evil.example.com");

  await verifyTurnstile(token, remoteIp, secret, {
    expectedHostnames: ["cabalasesores.com"],
    retryDelayMs: 0,
    logWarn,
    fetchImpl: fake(() => json({ success: true, hostname: `evil.com/?ip=${remoteIp}` })),
  });
  assert.equal(allLogs.at(-1), "[turnstile] siteverify hostname_mismatch got=none");

  // 4. error/cause with sensitive message and safe cause.code
  await verifyTurnstile(token, remoteIp, secret, {
    retryDelayMs: 0,
    logWarn,
    fetchImpl: fake(() => {
      const err = new Error(`request failed secret=${secret} token=${token} ip=${remoteIp}`);
      err.name = "AbortError";
      (err as Error & { cause?: unknown }).cause = { code: "ENETUNREACH" };
      return Promise.reject(err);
    }),
  });
  assert.equal(allLogs.at(-2), "[turnstile] siteverify error=AbortError cause=ENETUNREACH attempt=1");
  assert.equal(allLogs.at(-1), "[turnstile] siteverify error=AbortError cause=ENETUNREACH attempt=2");

  // 5. error with unsafe cause.code omits cause
  await verifyTurnstile(token, remoteIp, secret, {
    retryDelayMs: 0,
    logWarn,
    fetchImpl: fake(() => {
      const err = new Error(`boom ${secret}`);
      (err as Error & { cause?: unknown }).cause = { code: `bad-${token}` };
      return Promise.reject(err);
    }),
  });
  assert.equal(allLogs.at(-1), "[turnstile] siteverify error=Error attempt=2");

  // 6. non-Error rejection logs unknown_error
  await verifyTurnstile(token, remoteIp, secret, {
    retryDelayMs: 0,
    logWarn,
    fetchImpl: fake(() => Promise.reject(`raw ${secret} ${token} ${remoteIp}`)),
  });
  assert.equal(allLogs.at(-1), "[turnstile] siteverify error=unknown_error attempt=2");

  // Verify zero leakage across every emitted log line
  for (const line of allLogs) {
    assert.equal(line.includes(secret), false, `secret leaked in: ${line}`);
    assert.equal(line.includes(token), false, `token leaked in: ${line}`);
    assert.equal(line.includes(remoteIp), false, `remoteIp leaked in: ${line}`);
  }
});

test("turnstile: throwing logWarn never breaks verification", async () => {
  const r = await verifyTurnstile("tok", "1.2.3.4", REAL_SECRET, {
    retryDelayMs: 0,
    logWarn: () => {
      throw new Error("logger broken");
    },
    fetchImpl: fake(() => json({ success: false, "error-codes": ["invalid-input-response"] })),
  });
  assert.deepEqual(r, { ok: false, reason: "invalid_token" });
});
