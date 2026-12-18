import { test } from "node:test";
import assert from "node:assert/strict";
import {
  SC_PAYMENT_URL_MAX_LENGTH,
  extractScPaymentUrl,
  isSafeScPaymentUrl,
  parseEmitirPagoResult,
  resolveScPaymentLink,
} from "./sc-pago";
import type { ScUpstreamResult } from "./sc-upstream-core";

const VALID_TEST_URL =
  "https://extratest.seguroscaracas.com/portal/paginasv4/pagos/Pagos_Inversoras.aspx?sctoken=abc123XYZ_-";

test("isSafeScPaymentUrl: accepts official HTTPS seguroscaracas.com URLs", () => {
  const valid = [
    VALID_TEST_URL,
    "https://extra.seguroscaracas.com/portal/paginasv4/pagos/Pagos_Inversoras.aspx?sctoken=token999",
    "https://extra.seguroscaracas.com:443/portal/paginasv4/pagos/Pagos_Inversoras.aspx?sctoken=port443",
    "https://seguroscaracas.com/pagos?sctoken=1",
    "https://pagos.extra.seguroscaracas.com/checkout?id=42&mode=web",
    "https://EXTRATEST.SEGUROSCARACAS.COM/portal/pagos?sctoken=UPPER",
  ];
  for (const url of valid) {
    assert.equal(isSafeScPaymentUrl(url), true, `expected valid: ${url}`);
  }

  // Exact boundary length (2048 chars) is accepted.
  const prefix = "https://extratest.seguroscaracas.com/p?t=";
  const exactMax = prefix + "a".repeat(SC_PAYMENT_URL_MAX_LENGTH - prefix.length);
  assert.equal(exactMax.length, SC_PAYMENT_URL_MAX_LENGTH);
  assert.equal(isSafeScPaymentUrl(exactMax), true);
});

test("isSafeScPaymentUrl: rejects insecure schemes, lookalike domains, credentials, and malformed inputs", () => {
  const prefix = "https://extratest.seguroscaracas.com/p?t=";
  const tooLong = prefix + "a".repeat(SC_PAYMENT_URL_MAX_LENGTH - prefix.length + 1);

  const invalid: unknown[] = [
    "",
    "   ",
    null,
    undefined,
    123,
    {},
    [],
    tooLong,
    // Non-HTTPS schemes
    "http://extratest.seguroscaracas.com/portal/pagos?sctoken=abc",
    "javascript:alert(1)",
    "JAVASCRIPT:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "ftp://extratest.seguroscaracas.com/file",
    "//extratest.seguroscaracas.com/portal/pagos",
    // Evil / lookalike hosts
    "https://seguroscaracas.com.evil.com/pagos",
    "https://evilseguroscaracas.com/pagos",
    "https://not-seguroscaracas.com/pagos",
    "https://seguroscaracas.com.ve/pagos",
    "https://extratest.seguroscaracas.com./pagos",
    "https://127.0.0.1/pagos",
    // Embedded credentials / authority confusion / non-canonical ports & encoding
    "https://user:pass@extratest.seguroscaracas.com/pagos",
    "https://user@extratest.seguroscaracas.com/pagos",
    "https://@extratest.seguroscaracas.com/pagos",
    "https://evil.com\\@extratest.seguroscaracas.com/pagos",
    "https://extratest.seguroscaracas.com\\@evil.com/pagos",
    "https://extratest.seguroscaracas.com:8443/pagos",
    "https://extratest.seguroscaracas.com:/pagos",
    "https://extratest%2eseguroscaracas.com/pagos",
    "https://extratest\uff0eseguroscaracas.com/pagos",
    "https://\uff45xtratest.seguroscaracas.com/pagos",
    // Whitespace and control characters
    ` ${VALID_TEST_URL}`,
    `${VALID_TEST_URL} `,
    "https://extratest.seguroscaracas.com/pagos?sctoken=abc def",
    "https://extratest.seguroscaracas.com/pagos?sctoken=abc\ndef",
    "https://extratest.seguroscaracas.com/pagos?sctoken=abc\rdef",
    "https://extratest.seguroscaracas.com/pagos?sctoken=abc\tdef",
    "https://extratest.seguroscaracas.com/pagos?sctoken=abc\u0000def",
  ];

  for (const candidate of invalid) {
    assert.equal(isSafeScPaymentUrl(candidate), false, `expected rejected: ${String(candidate)}`);
  }
});

test("extractScPaymentUrl: validates cdError === 0 and safe URL", () => {
  assert.equal(extractScPaymentUrl({ cdError: 0, url: VALID_TEST_URL }), VALID_TEST_URL);
  assert.equal(extractScPaymentUrl({ cdError: 0, url: `  ${VALID_TEST_URL}  ` }), VALID_TEST_URL);

  assert.equal(extractScPaymentUrl({ cdError: -1, url: VALID_TEST_URL }), null);
  assert.equal(extractScPaymentUrl({ cdError: 1, url: VALID_TEST_URL }), null);
  assert.equal(extractScPaymentUrl({ cdError: "0", url: VALID_TEST_URL }), null);
  assert.equal(extractScPaymentUrl({ url: VALID_TEST_URL }), null);
  assert.equal(extractScPaymentUrl({ cdError: 0, url: "" }), null);
  assert.equal(extractScPaymentUrl({ cdError: 0, url: "http://extratest.seguroscaracas.com/" }), null);
  assert.equal(extractScPaymentUrl({ cdError: 0, url: "https://evil.com/pay" }), null);
  assert.equal(extractScPaymentUrl({ cdError: 0, url: `${VALID_TEST_URL}\r\n` }), null);
  assert.equal(extractScPaymentUrl(null), null);
  assert.equal(extractScPaymentUrl([]), null);
});

test("parseEmitirPagoResult: parses valid responses and defends against unsafe URLs", () => {
  assert.deepEqual(
    parseEmitirPagoResult({ pago: { ok: true, url: VALID_TEST_URL, cdMonedaPago: "02" } }),
    { ok: true, url: VALID_TEST_URL, cdMonedaPago: "02" }
  );
  assert.deepEqual(
    parseEmitirPagoResult({ pago: { ok: false, cdMonedaPago: "01" } }),
    { ok: false, cdMonedaPago: "01" }
  );
  // Client defense-in-depth: downgrade unsafe URL even if ok === true.
  assert.deepEqual(
    parseEmitirPagoResult({
      pago: { ok: true, url: "javascript:alert(1)", cdMonedaPago: "01" },
    }),
    { ok: false, cdMonedaPago: "01" }
  );
  assert.equal(parseEmitirPagoResult({}), null);
  assert.equal(parseEmitirPagoResult({ pago: { ok: false, cdMonedaPago: "99" } }), null);
  assert.equal(parseEmitirPagoResult(null), null);
});

test("resolveScPaymentLink: returns safe link on success and never throws or leaks tokens on failure", async () => {
  // 1. Happy path
  const okLogs: string[] = [];
  const okRes = await resolveScPaymentLink(
    async (): Promise<ScUpstreamResult> => ({
      ok: true,
      status: 200,
      upstreamStatus: 200,
      okBody: true,
      data: { cdError: 0, url: VALID_TEST_URL },
    }),
    { cdMonedaPago: "02", nuPoliza: 123456, logWarn: (m) => okLogs.push(m) }
  );
  assert.deepEqual(okRes, { ok: true, url: VALID_TEST_URL, cdMonedaPago: "02" });
  assert.deepEqual(okLogs, []);

  // 2. Upstream timeout
  const timeoutLogs: string[] = [];
  const timeoutRes = await resolveScPaymentLink(
    async (): Promise<ScUpstreamResult> => ({
      ok: false,
      status: 504,
      code: "upstream_timeout",
    }),
    { cdMonedaPago: "01", nuPoliza: 123456, logWarn: (m) => timeoutLogs.push(m) }
  );
  assert.deepEqual(timeoutRes, { ok: false, cdMonedaPago: "01" });
  assert.deepEqual(timeoutLogs, ["[sc-pago] unavailable reason=upstream_timeout poliza=123456"]);

  // 3. SC business error (cdError !== 0) — never logs deError or token
  const scErrLogs: string[] = [];
  const scErrRes = await resolveScPaymentLink(
    async (): Promise<ScUpstreamResult> => ({
      ok: true,
      status: 200,
      upstreamStatus: 200,
      okBody: false,
      data: { cdError: -1, deError: "Fuera de horario sctoken=SECRET_TOKEN_1" },
    }),
    { cdMonedaPago: "02", nuPoliza: 123456, logWarn: (m) => scErrLogs.push(m) }
  );
  assert.deepEqual(scErrRes, { ok: false, cdMonedaPago: "02" });
  assert.deepEqual(scErrLogs, ["[sc-pago] unavailable reason=sc_cdError_-1 poliza=123456"]);
  assert.ok(!scErrLogs[0]!.includes("SECRET_TOKEN_1"));

  // 4. Non-200 HTTP status even with cdError 0
  const httpErrLogs: string[] = [];
  const httpErrRes = await resolveScPaymentLink(
    async (): Promise<ScUpstreamResult> => ({
      ok: true,
      status: 400,
      upstreamStatus: 400,
      okBody: false,
      data: { cdError: 0, url: VALID_TEST_URL },
    }),
    { cdMonedaPago: "02", nuPoliza: 123456, logWarn: (m) => httpErrLogs.push(m) }
  );
  assert.deepEqual(httpErrRes, { ok: false, cdMonedaPago: "02" });
  assert.deepEqual(httpErrLogs, ["[sc-pago] unavailable reason=http_400 poliza=123456"]);

  // 5. Unsafe URL returned with cdError 0 — never logs URL or sctoken
  const badUrlLogs: string[] = [];
  const badUrlRes = await resolveScPaymentLink(
    async (): Promise<ScUpstreamResult> => ({
      ok: true,
      status: 200,
      upstreamStatus: 200,
      okBody: true,
      data: { cdError: 0, url: "https://evil.example/pay?sctoken=SECRET_TOKEN_2" },
    }),
    { cdMonedaPago: "01", nuPoliza: 123456, logWarn: (m) => badUrlLogs.push(m) }
  );
  assert.deepEqual(badUrlRes, { ok: false, cdMonedaPago: "01" });
  assert.deepEqual(badUrlLogs, ["[sc-pago] unavailable reason=invalid_payment_url poliza=123456"]);
  assert.ok(!badUrlLogs[0]!.includes("SECRET_TOKEN_2"));
  assert.ok(!badUrlLogs[0]!.includes("evil.example"));

  // 6. Unexpected thrown Error — never throws, never leaks message/token
  const throwLogs: string[] = [];
  const throwRes = await resolveScPaymentLink(
    async () => {
      throw new TypeError("failed sctoken=SECRET_TOKEN_3");
    },
    { cdMonedaPago: "02", nuPoliza: 123456, logWarn: (m) => throwLogs.push(m) }
  );
  assert.deepEqual(throwRes, { ok: false, cdMonedaPago: "02" });
  assert.deepEqual(throwLogs, ["[sc-pago] unavailable reason=TypeError poliza=123456"]);
  assert.ok(!throwLogs[0]!.includes("SECRET_TOKEN_3"));

  // 7. Throwing logger never causes resolveScPaymentLink to reject
  const throwingLogRes = await resolveScPaymentLink(
    async (): Promise<ScUpstreamResult> => ({
      ok: false,
      status: 502,
      code: "upstream_unreachable",
    }),
    {
      cdMonedaPago: "01",
      nuPoliza: 123456,
      logWarn: () => {
        throw new Error("logger failed");
      },
    }
  );
  assert.deepEqual(throwingLogRes, { ok: false, cdMonedaPago: "01" });
});
