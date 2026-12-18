import "server-only";

import { segurosCaracas } from "@/lib/security/env";
import { scAuthHeaders } from "./sc-auth-headers";
import { logScConfigProblems, scConfigProblems } from "./sc-config-report";
import {
  SC_ROUTE_MAP,
  buildScUrlPagoPath,
  executeScUpstream,
  type ScSegment,
  type ScUpstreamCallOptions,
  type ScUpstreamErrorCode,
  type ScUpstreamResult,
} from "./sc-upstream-core";
import type { CatalogSegment, SuscribirBody } from "./seguros-caracas.schema";

export { SC_ROUTE_MAP, type ScSegment, type ScUpstreamErrorCode, type ScUpstreamResult };

function reportConfig(where: string): void {
  const problems = scConfigProblems({
    proxyEnabledRaw: process.env.SC_PROXY_ENABLED,
    baseUrl: segurosCaracas.baseUrl,
    productor: segurosCaracas.productor,
    convenio: segurosCaracas.convenio,
    apiKey: segurosCaracas.apiKey,
    secretId: segurosCaracas.secretId,
    proxyToken: segurosCaracas.proxyToken,
  });
  logScConfigProblems(problems, where);
}

/**
 * Verifies master kill-switch, base URL, and optional credential requirements
 * before consuming rate-limit/daily-cap budgets or making upstream requests.
 */
export function checkScServiceReady(
  where: string,
  require?: { productor?: boolean; convenio?: boolean; apiAuth?: boolean }
): { ok: true } | { ok: false; status: 503; code: "service_disabled" | "credentials_not_configured" } {
  reportConfig(where);
  if (!segurosCaracas.enabled || !segurosCaracas.baseUrl) {
    return { ok: false, status: 503, code: "service_disabled" };
  }
  if (require?.apiAuth !== false) {
    const auth = scAuthHeaders({
      apiKey: segurosCaracas.apiKey,
      secretId: segurosCaracas.secretId,
    });
    if (!auth) return { ok: false, status: 503, code: "credentials_not_configured" };
  }
  if (require?.productor && !segurosCaracas.productor) {
    return { ok: false, status: 503, code: "credentials_not_configured" };
  }
  if (require?.convenio && !segurosCaracas.convenio) {
    return { ok: false, status: 503, code: "credentials_not_configured" };
  }
  return { ok: true };
}

export async function callScUpstream(
  path: string,
  opts: ScUpstreamCallOptions & { where: string; timeoutMs?: number }
): Promise<ScUpstreamResult> {
  reportConfig(opts.where);
  return executeScUpstream(
    {
      enabled: segurosCaracas.enabled,
      baseUrl: segurosCaracas.baseUrl,
      apiKey: segurosCaracas.apiKey,
      secretId: segurosCaracas.secretId,
      timeoutMs: opts.timeoutMs ?? segurosCaracas.timeoutMs,
      maxResponseBytes: segurosCaracas.maxResponseBytes,
    },
    path,
    opts
  );
}

export async function scConsultarCatalogo(
  segment: Exclude<CatalogSegment, "cliente">,
  validatedParams: Record<string, string>,
  where: string
): Promise<ScUpstreamResult> {
  const ready = checkScServiceReady(where, {
    productor: segment === "propuestas",
    convenio: segment === "propuestas",
  });
  if (!ready.ok) return ready;

  const sp = new URLSearchParams(validatedParams);
  if (segment === "propuestas") {
    sp.set("cdProductor", segurosCaracas.productor);
    sp.set("cdConvenio", segurosCaracas.convenio);
  }
  const qs = sp.toString();
  return callScUpstream(`${SC_ROUTE_MAP[segment]}${qs ? `?${qs}` : ""}`, {
    method: "GET",
    where,
  });
}

export async function scConsultarCliente(
  params: { nacionalidad: "V" | "E" | "J" | "G"; cedulaRif: string },
  where: string
): Promise<ScUpstreamResult> {
  const ready = checkScServiceReady(where, { productor: true });
  if (!ready.ok) return ready;

  const sp = new URLSearchParams({
    nacionalidad: params.nacionalidad,
    cedulaRif: params.cedulaRif,
    cdProductor: segurosCaracas.productor,
  });
  return callScUpstream(`${SC_ROUTE_MAP.cliente}?${sp.toString()}`, {
    method: "GET",
    where,
  });
}

export async function scSuscribir(
  pedido: SuscribirBody["pedido"],
  where: string
): Promise<ScUpstreamResult> {
  const ready = checkScServiceReady(where, { productor: true, convenio: true });
  if (!ready.ok) return ready;

  // Server injects broker credentials into pedido; callers cannot supply or override them.
  const payload = {
    pedido: {
      ...pedido,
      cdProductor: segurosCaracas.productor,
      cdConvenio: segurosCaracas.convenio,
      cdUsuario: segurosCaracas.usuario || segurosCaracas.productor,
    },
  };

  return callScUpstream(SC_ROUTE_MAP.suscribir, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    rawBody: JSON.stringify(payload),
    where,
  });
}

/**
 * Internal-only helper to request the payment portal URL for an already-emitted
 * policy (`GET /suscripcionexternaswservicios/suscripcionexternasw/urlInterfacePago`).
 * Always injects `cdProductor` server-side from environment configuration.
 */
export async function scConsultarUrlPago(
  params: { cdSucursal: number; nuRecibo: number; cdMonedaPago: "01" | "02" },
  where: string
): Promise<ScUpstreamResult> {
  const ready = checkScServiceReady(where, { productor: true });
  if (!ready.ok) return ready;

  const path = buildScUrlPagoPath({
    cdProductor: segurosCaracas.productor,
    cdSucursal: params.cdSucursal,
    nuRecibo: params.nuRecibo,
    cdMonedaPago: params.cdMonedaPago,
  });
  if (!path) {
    return { ok: false, status: 400, code: "invalid_parameters" };
  }

  return callScUpstream(path, {
    method: "GET",
    where,
    // Keep post-emission payment link lookup bounded so a stalled SC call
    // cannot push the overall POST /api/emitir/hogar response into a proxy 504.
    timeoutMs: Math.min(segurosCaracas.timeoutMs, 8_000),
  });
}
