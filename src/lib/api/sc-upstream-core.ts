// Pure Seguros Caracas upstream HTTP client (no server-only import so it can be
// unit-tested directly with node:test).

import { isJsonContentType, scAuthHeaders } from "./sc-auth-headers";

export const SC_ROUTE_MAP = {
  listas: "/hogarswservicios/hogarsw/consultarListasIniciales",
  ciudades: "/hogarswservicios/hogarsw/consultarCiudades",
  sectores: "/hogarswservicios/hogarsw/consultarSectores",
  propuestas: "/hogarswservicios/hogarsw/consultarPropuestas",
  suscribir: "/hogarswservicios/hogarsw/suscribir",
  cliente: "/suscripcionexternaswservicios/suscripcionexternasw/consultarCliente",
} as const;

export type ScSegment = keyof typeof SC_ROUTE_MAP;

// Internal-only endpoint (intentionally excluded from SC_ROUTE_MAP so the
// generic /api/seguros-caracas/[...path] proxy never exposes it).
export const SC_URL_PAGO_PATH =
  "/suscripcionexternaswservicios/suscripcionexternasw/urlInterfacePago";

export function buildScUrlPagoPath(params: {
  cdProductor: string;
  cdSucursal: number;
  nuRecibo: number;
  cdMonedaPago: "01" | "02";
}): string | null {
  const productor = typeof params.cdProductor === "string" ? params.cdProductor.trim() : "";
  if (!productor) return null;
  if (!Number.isSafeInteger(params.cdSucursal) || params.cdSucursal < 0) return null;
  if (!Number.isSafeInteger(params.nuRecibo) || params.nuRecibo <= 0) return null;
  if (params.cdMonedaPago !== "01" && params.cdMonedaPago !== "02") return null;

  const sp = new URLSearchParams({
    cdProductor: productor,
    cdSucursal: String(params.cdSucursal),
    nuRecibo: String(params.nuRecibo),
    cdMonedaPago: params.cdMonedaPago,
  });
  return `${SC_URL_PAGO_PATH}?${sp.toString()}`;
}

export type ScUpstreamErrorCode =
  | "service_disabled"
  | "credentials_not_configured"
  | "invalid_parameters"
  | "upstream_unauthorized"
  | "upstream_bad_response"
  | "upstream_response_too_large"
  | "upstream_timeout"
  | "upstream_unreachable";

export type ScUpstreamResult =
  | {
      ok: true;
      status: number;
      upstreamStatus: number;
      data: unknown;
      okBody: boolean;
    }
  | {
      ok: false;
      status: number;
      code: ScUpstreamErrorCode;
    };

export interface ScUpstreamConfig {
  enabled: boolean;
  baseUrl: string;
  apiKey: string;
  secretId: string;
  timeoutMs: number;
  maxResponseBytes: number;
}

export interface ScUpstreamCallOptions {
  method: "GET" | "POST";
  headers?: Record<string, string>;
  rawBody?: string;
  fetchImpl?: typeof fetch;
  logError?: (message: string) => void;
}

export async function executeScUpstream(
  cfg: ScUpstreamConfig,
  path: string,
  opts: ScUpstreamCallOptions
): Promise<ScUpstreamResult> {
  if (!cfg.enabled || !cfg.baseUrl) {
    return { ok: false, status: 503, code: "service_disabled" };
  }

  const auth = scAuthHeaders({ apiKey: cfg.apiKey, secretId: cfg.secretId });
  if (!auth) {
    return { ok: false, status: 503, code: "credentials_not_configured" };
  }

  const safePath = path.split("?")[0] ?? path;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const logError = opts.logError ?? ((msg: string) => console.error(msg));

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), cfg.timeoutMs);
  const url = `${cfg.baseUrl}${path}`;

  try {
    const upstream = await fetchImpl(url, {
      method: opts.method,
      headers: { Accept: "application/json", ...opts.headers, ...auth },
      body: opts.rawBody,
      signal: controller.signal,
      redirect: "error",
    });

    // SC credentials rejected (x-api-key / x-secret-id). Never echo details
    // to the caller and never log headers, query strings, or credential values.
    if (upstream.status === 401) {
      logError(`[sc-upstream] upstream 401 (api key / secret id rejected) for ${safePath}`);
      return { ok: false, status: 502, code: "upstream_unauthorized" };
    }

    const contentType = upstream.headers.get("content-type") ?? "";
    if (!isJsonContentType(contentType)) {
      const ctBase = contentType.split(";")[0]?.trim() || "unknown";
      logError(`[sc-upstream] non-JSON upstream (${upstream.status} ${ctBase}) for ${safePath}`);
      await upstream.body?.cancel().catch(() => {});
      return { ok: false, status: 502, code: "upstream_bad_response" };
    }

    // Reject oversized responses upfront when Content-Length is declared.
    const clHeader = upstream.headers.get("content-length");
    if (clHeader !== null) {
      const declared = Number(clHeader.trim());
      if (Number.isFinite(declared) && declared > cfg.maxResponseBytes) {
        await upstream.body?.cancel().catch(() => {});
        return { ok: false, status: 502, code: "upstream_response_too_large" };
      }
    }

    // Stream response chunks incrementally so a chunked or misdeclared huge
    // upstream payload cannot exhaust container memory before hitting the cap.
    let rawBytes: Uint8Array;
    if (upstream.body) {
      const reader = upstream.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            total += value.byteLength;
            if (total > cfg.maxResponseBytes) {
              await reader.cancel().catch(() => {});
              return { ok: false, status: 502, code: "upstream_response_too_large" };
            }
            chunks.push(value);
          }
        }
      } finally {
        reader.releaseLock();
      }
      rawBytes = Buffer.concat(chunks, total);
    } else {
      const buf = await upstream.arrayBuffer();
      if (buf.byteLength > cfg.maxResponseBytes) {
        return { ok: false, status: 502, code: "upstream_response_too_large" };
      }
      rawBytes = new Uint8Array(buf);
    }

    let data: unknown;
    try {
      data = JSON.parse(Buffer.from(rawBytes).toString("utf8"));
    } catch {
      logError(`[sc-upstream] invalid JSON upstream (${upstream.status}) for ${safePath}`);
      return { ok: false, status: 502, code: "upstream_bad_response" };
    }

    const okBody =
      upstream.status === 200 &&
      typeof data === "object" &&
      data !== null &&
      (data as { cdError?: unknown }).cdError === 0;

    return {
      ok: true,
      status: upstream.status >= 500 ? 502 : upstream.status,
      upstreamStatus: upstream.status,
      data,
      okBody,
    };
  } catch (err) {
    // Log only the error name and query-free path — never log query strings or
    // raw Error objects that may carry URLs or PII (cedulaRif, cdProductor, cdConvenio).
    const errName = err instanceof Error ? err.name : "unknown_error";
    const aborted = errName === "AbortError";
    logError(`[sc-upstream] upstream error (${errName}) for ${safePath}`);
    return {
      ok: false,
      status: aborted ? 504 : 502,
      code: aborted ? "upstream_timeout" : "upstream_unreachable",
    };
  } finally {
    clearTimeout(timer);
  }
}
