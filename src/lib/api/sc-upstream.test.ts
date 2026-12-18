import { test } from "node:test";
import assert from "node:assert/strict";
import {
  SC_ROUTE_MAP,
  SC_URL_PAGO_PATH,
  buildScUrlPagoPath,
  executeScUpstream,
  type ScUpstreamConfig,
} from "./sc-upstream-core";

const BASE_CFG: ScUpstreamConfig = {
  enabled: true,
  baseUrl: "https://sc-test.example",
  apiKey: "test-api-key",
  secretId: "test-secret-id",
  timeoutMs: 2_000,
  maxResponseBytes: 1_024,
};

test("sc-upstream: kill switch and missing baseUrl return 503 service_disabled", async () => {
  let called = false;
  const fetchImpl = (async () => {
    called = true;
    return new Response("{}");
  }) as unknown as typeof fetch;

  assert.deepEqual(
    await executeScUpstream({ ...BASE_CFG, enabled: false }, "/listas", { method: "GET", fetchImpl }),
    { ok: false, status: 503, code: "service_disabled" }
  );
  assert.deepEqual(
    await executeScUpstream({ ...BASE_CFG, baseUrl: "" }, "/listas", { method: "GET", fetchImpl }),
    { ok: false, status: 503, code: "service_disabled" }
  );
  assert.equal(called, false);
});

test("sc-upstream: missing apiKey/secretId returns 503 credentials_not_configured", async () => {
  assert.deepEqual(
    await executeScUpstream({ ...BASE_CFG, apiKey: "" }, "/listas", { method: "GET" }),
    { ok: false, status: 503, code: "credentials_not_configured" }
  );
  assert.deepEqual(
    await executeScUpstream({ ...BASE_CFG, secretId: "" }, "/listas", { method: "GET" }),
    { ok: false, status: 503, code: "credentials_not_configured" }
  );
});

test("sc-upstream: sends x-api-key / x-secret-id and parses ok JSON response", async () => {
  let seenHeaders: Record<string, string> = {};
  const fetchImpl = (async (_url: string | URL | Request, init?: RequestInit) => {
    seenHeaders = (init?.headers ?? {}) as Record<string, string>;
    return new Response(JSON.stringify({ cdError: 0, estados: [] }), {
      status: 200,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });
  }) as unknown as typeof fetch;

  const res = await executeScUpstream(BASE_CFG, "/hogarsw/listas", { method: "GET", fetchImpl });
  assert.equal(seenHeaders["x-api-key"], "test-api-key");
  assert.equal(seenHeaders["x-secret-id"], "test-secret-id");
  assert.deepEqual(res, {
    ok: true,
    status: 200,
    upstreamStatus: 200,
    data: { cdError: 0, estados: [] },
    okBody: true,
  });
});

test("sc-upstream: network/timeout/non-JSON errors NEVER log query strings or raw error objects (M-2)", async () => {
  const sensitivePath =
    "/suscripcionexternasw/consultarCliente?cdProductor=PROD999&cdConvenio=CONV888&nacionalidad=V&cedulaRif=12345678";

  // 1. Network error whose Error.message includes PII/URL must log ONLY err.name + safePath.
  const netLogs: string[] = [];
  const netRes = await executeScUpstream(BASE_CFG, sensitivePath, {
    method: "GET",
    fetchImpl: (async () => {
      throw new TypeError(`fetch failed for https://sc-test.example${sensitivePath}`);
    }) as unknown as typeof fetch,
    logError: (m) => netLogs.push(m),
  });
  assert.deepEqual(netRes, { ok: false, status: 502, code: "upstream_unreachable" });
  assert.equal(netLogs.length, 1);
  assert.ok(netLogs[0]!.includes("TypeError"));
  assert.ok(netLogs[0]!.includes("/suscripcionexternasw/consultarCliente"));
  assert.ok(!netLogs[0]!.includes("12345678"));
  assert.ok(!netLogs[0]!.includes("PROD999"));
  assert.ok(!netLogs[0]!.includes("CONV888"));
  assert.ok(!netLogs[0]!.includes("?"));

  // 2. AbortError → 504 upstream_timeout, query stripped.
  const timeoutLogs: string[] = [];
  const timeoutRes = await executeScUpstream(BASE_CFG, sensitivePath, {
    method: "GET",
    fetchImpl: (async () => {
      const err = new Error(`aborted ${sensitivePath}`);
      err.name = "AbortError";
      throw err;
    }) as unknown as typeof fetch,
    logError: (m) => timeoutLogs.push(m),
  });
  assert.deepEqual(timeoutRes, { ok: false, status: 504, code: "upstream_timeout" });
  assert.equal(timeoutLogs.length, 1);
  assert.ok(timeoutLogs[0]!.includes("AbortError"));
  assert.ok(!timeoutLogs[0]!.includes("12345678"));
  assert.ok(!timeoutLogs[0]!.includes("PROD999"));

  // 3. Non-JSON HTML error page echoing query params must NOT log HTML or query params.
  const htmlLogs: string[] = [];
  const htmlRes = await executeScUpstream(BASE_CFG, sensitivePath, {
    method: "GET",
    fetchImpl: (async () =>
      new Response(`<html><title>Err cedulaRif=12345678</title><body>cdProductor=PROD999</body></html>`, {
        status: 503,
        headers: { "Content-Type": "text/html; charset=utf-8" },
      })) as unknown as typeof fetch,
    logError: (m) => htmlLogs.push(m),
  });
  assert.deepEqual(htmlRes, { ok: false, status: 502, code: "upstream_bad_response" });
  assert.equal(htmlLogs.length, 1);
  assert.ok(htmlLogs[0]!.includes("/suscripcionexternasw/consultarCliente"));
  assert.ok(!htmlLogs[0]!.includes("12345678"));
  assert.ok(!htmlLogs[0]!.includes("PROD999"));
  assert.ok(!htmlLogs[0]!.includes("?"));

  // 4. Non-Error throw logs "unknown_error".
  const unknownLogs: string[] = [];
  await executeScUpstream(BASE_CFG, sensitivePath, {
    method: "GET",
    fetchImpl: (async () => {
      throw `raw string leak cedulaRif=12345678`;
    }) as unknown as typeof fetch,
    logError: (m) => unknownLogs.push(m),
  });
  assert.ok(unknownLogs[0]!.includes("unknown_error"));
  assert.ok(!unknownLogs[0]!.includes("12345678"));
});

test("sc-upstream: enforces maxResponseBytes cap and maps 401/5xx cleanly", async () => {
  const big = await executeScUpstream({ ...BASE_CFG, maxResponseBytes: 16 }, "/listas", {
    method: "GET",
    fetchImpl: (async () =>
      new Response(JSON.stringify({ payload: "x".repeat(100) }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })) as unknown as typeof fetch,
  });
  assert.deepEqual(big, { ok: false, status: 502, code: "upstream_response_too_large" });

  const unauthLogs: string[] = [];
  const unauth = await executeScUpstream(BASE_CFG, "/listas?cdProductor=SECRET", {
    method: "GET",
    fetchImpl: (async () =>
      new Response(JSON.stringify({ title: "Unauthorized" }), {
        status: 401,
        headers: { "Content-Type": "application/problem+json" },
      })) as unknown as typeof fetch,
    logError: (m) => unauthLogs.push(m),
  });
  assert.deepEqual(unauth, { ok: false, status: 502, code: "upstream_unauthorized" });
  assert.ok(!unauthLogs[0]!.includes("SECRET"));
});

test("sc-upstream: streams chunks and cancels immediately on Content-Length or streamed byte cap", async () => {
  // 1. Declared Content-Length over cap cancels immediately without reading body.
  let pulledOnCl = 0;
  let cancelledOnCl = false;
  const clStream = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        pulledOnCl += 1;
        controller.enqueue(new TextEncoder().encode("x".repeat(50)));
      },
      cancel() {
        cancelledOnCl = true;
      },
    },
    { highWaterMark: 0 }
  );
  const clRes = await executeScUpstream({ ...BASE_CFG, maxResponseBytes: 32 }, "/listas", {
    method: "GET",
    fetchImpl: (async () =>
      new Response(clStream, {
        status: 200,
        headers: { "Content-Type": "application/json", "Content-Length": "999999" },
      })) as unknown as typeof fetch,
  });
  assert.deepEqual(clRes, { ok: false, status: 502, code: "upstream_response_too_large" });
  assert.equal(pulledOnCl, 0);
  assert.equal(cancelledOnCl, true);

  // 2. Chunked stream without Content-Length cancels as soon as accumulated bytes exceed cap.
  let chunksPulled = 0;
  let cancelled = false;
  const chunked = new ReadableStream<Uint8Array>({
    pull(controller) {
      chunksPulled += 1;
      controller.enqueue(new TextEncoder().encode("a".repeat(20)));
      if (chunksPulled >= 100) controller.close();
    },
    cancel() {
      cancelled = true;
    },
  });
  const streamRes = await executeScUpstream({ ...BASE_CFG, maxResponseBytes: 30 }, "/listas", {
    method: "GET",
    fetchImpl: (async () =>
      new Response(chunked, {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })) as unknown as typeof fetch,
  });
  assert.deepEqual(streamRes, { ok: false, status: 502, code: "upstream_response_too_large" });
  assert.equal(cancelled, true);
  assert.ok(chunksPulled <= 3, `expected early abort, pulled ${chunksPulled} chunks`);
});

test("sc-upstream: urlInterfacePago is internal-only (excluded from SC_ROUTE_MAP) and validates query params", async () => {
  // Never exposed via /api/seguros-caracas/[...path]
  assert.equal("urlInterfacePago" in SC_ROUTE_MAP, false);
  assert.equal("pago" in SC_ROUTE_MAP, false);
  assert.equal(Object.values(SC_ROUTE_MAP).includes(SC_URL_PAGO_PATH as never), false);

  const path = buildScUrlPagoPath({
    cdProductor: "12345",
    cdSucursal: 1,
    nuRecibo: 987654,
    cdMonedaPago: "02",
  });
  assert.equal(
    path,
    `${SC_URL_PAGO_PATH}?cdProductor=12345&cdSucursal=1&nuRecibo=987654&cdMonedaPago=02`
  );

  // cdSucursal = 0 and cdMonedaPago = "01" are valid
  assert.equal(
    buildScUrlPagoPath({
      cdProductor: "99",
      cdSucursal: 0,
      nuRecibo: 1,
      cdMonedaPago: "01",
    }),
    `${SC_URL_PAGO_PATH}?cdProductor=99&cdSucursal=0&nuRecibo=1&cdMonedaPago=01`
  );

  // Rejects invalid parameters
  assert.equal(
    buildScUrlPagoPath({ cdProductor: "", cdSucursal: 1, nuRecibo: 10, cdMonedaPago: "02" }),
    null
  );
  assert.equal(
    buildScUrlPagoPath({ cdProductor: "1", cdSucursal: -1, nuRecibo: 10, cdMonedaPago: "02" }),
    null
  );
  assert.equal(
    buildScUrlPagoPath({ cdProductor: "1", cdSucursal: 1.5, nuRecibo: 10, cdMonedaPago: "02" }),
    null
  );
  assert.equal(
    buildScUrlPagoPath({ cdProductor: "1", cdSucursal: 1, nuRecibo: 0, cdMonedaPago: "02" }),
    null
  );
  assert.equal(
    buildScUrlPagoPath({ cdProductor: "1", cdSucursal: 1, nuRecibo: -5, cdMonedaPago: "02" }),
    null
  );
  assert.equal(
    buildScUrlPagoPath({
      cdProductor: "1",
      cdSucursal: 1,
      nuRecibo: 10,
      cdMonedaPago: "03" as "01",
    }),
    null
  );

  // Upstream failure on urlInterfacePago never leaks cdProductor or nuRecibo in logs
  const logs: string[] = [];
  const failRes = await executeScUpstream(BASE_CFG, path!, {
    method: "GET",
    fetchImpl: (async () => {
      throw new TypeError(`fetch failed ${path}`);
    }) as unknown as typeof fetch,
    logError: (m) => logs.push(m),
  });
  assert.deepEqual(failRes, { ok: false, status: 502, code: "upstream_unreachable" });
  assert.equal(logs.length, 1);
  assert.ok(logs[0]!.includes(SC_URL_PAGO_PATH));
  assert.ok(!logs[0]!.includes("12345"));
  assert.ok(!logs[0]!.includes("987654"));
  assert.ok(!logs[0]!.includes("?"));
});
