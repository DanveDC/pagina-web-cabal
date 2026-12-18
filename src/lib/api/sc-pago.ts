// Pure, client-safe helpers for Seguros Caracas "Consulta de URL de Pago"
// (`urlInterfacePago`). Validates returned payment URLs strictly before the
// server forwards them or the browser renders them as external links.

import type { CdMonedaPago, EmitirPagoResult, UrlPagoOk } from "@/types/seguros-caracas";
import type { ScUpstreamResult } from "./sc-upstream-core";

export type { CdMonedaPago, EmitirPagoResult, UrlPagoOk };

export const SC_PAYMENT_URL_MAX_LENGTH = 2048;

const ALLOWED_DOMAIN = "seguroscaracas.com";
const VALID_HOST_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;
const CONTROL_OR_SPACE_RE = /[\u0000-\u0020\u007f-\u009f\s]/;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f-\u009f]/;

/**
 * Validates that an upstream payment URL is a safe HTTPS Seguros Caracas URL
 * (exact `seguroscaracas.com` or a valid `*.seguroscaracas.com` subdomain),
 * with no embedded credentials, control characters, whitespace, or authority
 * confusion characters.
 */
export function isSafeScPaymentUrl(raw: unknown): raw is string {
  if (typeof raw !== "string") return false;
  if (raw.length === 0 || raw.length > SC_PAYMENT_URL_MAX_LENGTH) return false;
  if (CONTROL_OR_SPACE_RE.test(raw)) return false;
  if (!/^https:\/\//i.test(raw)) return false;

  // Reject `@` and `\` in the raw authority section before WHATWG URL parsing
  // normalizes them (blocks `https://@seguroscaracas.com` and backslash tricks).
  const afterScheme = raw.slice("https://".length);
  const authorityEnd = afterScheme.search(/[/?#]/);
  const rawAuthority = authorityEnd === -1 ? afterScheme : afterScheme.slice(0, authorityEnd);
  if (!rawAuthority || rawAuthority.includes("@") || rawAuthority.includes("\\")) {
    return false;
  }

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }

  if (parsed.protocol !== "https:") return false;
  if (parsed.username || parsed.password) return false;
  if (parsed.port !== "") return false;

  const host = parsed.hostname.toLowerCase();
  if (!host || host.endsWith(".") || !VALID_HOST_RE.test(host)) return false;

  const lowerAuth = rawAuthority.toLowerCase();
  if (lowerAuth !== host && lowerAuth !== `${host}:443`) return false;

  return host === ALLOWED_DOMAIN || host.endsWith(`.${ALLOWED_DOMAIN}`);
}

/**
 * Extracts and validates the payment URL from a Seguros Caracas
 * `urlInterfacePago` JSON response (`{ cdError: 0, url: "https://..." }`).
 */
export function extractScPaymentUrl(data: unknown): string | null {
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    return null;
  }
  const obj = data as { cdError?: unknown; url?: unknown };
  if (obj.cdError !== 0) return null;
  if (typeof obj.url !== "string") return null;
  if (CONTROL_CHAR_RE.test(obj.url)) return null;

  const trimmed = obj.url.trim();
  return isSafeScPaymentUrl(trimmed) ? trimmed : null;
}

/**
 * Parses the `pago` field returned by `POST /api/emitir/hogar` on the client,
 * re-verifying the payment URL with `isSafeScPaymentUrl` (defense in depth).
 */
export function parseEmitirPagoResult(data: unknown): EmitirPagoResult | null {
  if (typeof data !== "object" || data === null || Array.isArray(data) || !("pago" in data)) {
    return null;
  }
  const pago = (data as { pago?: unknown }).pago;
  if (typeof pago !== "object" || pago === null || Array.isArray(pago)) {
    return null;
  }

  const cdMonedaPago = (pago as { cdMonedaPago?: unknown }).cdMonedaPago;
  if (cdMonedaPago !== "01" && cdMonedaPago !== "02") return null;

  const ok = (pago as { ok?: unknown }).ok;
  if (ok === true) {
    const url = (pago as { url?: unknown }).url;
    if (isSafeScPaymentUrl(url)) {
      return { ok: true, url, cdMonedaPago };
    }
    return { ok: false, cdMonedaPago };
  }
  if (ok === false) {
    return { ok: false, cdMonedaPago };
  }
  return null;
}

/**
 * Resolves the payment link defensively after a confirmed policy emission.
 * Never throws, never masks an emitted policy, and never logs the payment URL,
 * `sctoken`, or raw upstream payloads.
 */
export async function resolveScPaymentLink(
  fetcher: () => Promise<ScUpstreamResult>,
  opts: {
    cdMonedaPago: CdMonedaPago;
    nuPoliza: number;
    logWarn?: (message: string) => void;
  }
): Promise<EmitirPagoResult> {
  const logWarn = opts.logWarn ?? ((msg: string) => console.warn(msg));
  const unavailable = (reason: string): EmitirPagoResult => {
    try {
      logWarn(`[sc-pago] unavailable reason=${reason} poliza=${opts.nuPoliza}`);
    } catch {
      /* never let a logger failure mask an emitted policy */
    }
    return { ok: false, cdMonedaPago: opts.cdMonedaPago };
  };

  try {
    const res = await fetcher();
    if (!res.ok) {
      return unavailable(res.code);
    }

    if (!res.okBody) {
      const cdErr =
        typeof res.data === "object" && res.data !== null && !Array.isArray(res.data)
          ? (res.data as { cdError?: unknown }).cdError
          : undefined;
      const reason =
        typeof cdErr === "number" && Number.isFinite(cdErr) && cdErr !== 0
          ? `sc_cdError_${cdErr}`
          : `http_${res.upstreamStatus}`;
      return unavailable(reason);
    }

    const url = extractScPaymentUrl(res.data);
    if (!url) {
      return unavailable("invalid_payment_url");
    }

    return { ok: true, url, cdMonedaPago: opts.cdMonedaPago };
  } catch (err) {
    const errName = err instanceof Error ? err.name : "unknown_error";
    return unavailable(errName);
  }
}
