// Pure Zod validation and action classification for the /api/mcp gateway
// (no server-only import so it can be unit-tested with node:test).

import { catalogQuery, suscribirBody, type SuscribirBody } from "./seguros-caracas.schema";

export const MCP_NOT_IMPLEMENTED_ACTIONS = new Set([
  "buscar_polizas",
  "get_poliza",
  "polizas_por_vencer",
  "estadisticas_cartera",
  "buscar_cliente",
  "historial_cliente",
  "registrar_siniestro",
  "buscar_siniestros",
  "get_siniestro",
  "actualizar_siniestro",
  "renovaciones_pendientes",
  "registrar_renovacion",
  "historial_renovaciones",
  "comisiones_pendientes",
  "resumen_comisiones_agente",
  "resumen_comisiones_periodo",
  "registrar_pago_comision",
  "reporte_produccion",
  "ranking_agentes",
]);

export const MCP_NOT_IMPLEMENTED_BODY = {
  error: "not_implemented",
  detail: "Esta función no está disponible actualmente.",
} as const;

export type ParsedMcpEnvelope =
  | { ok: true; action: string; params: Record<string, unknown> }
  | { ok: false; status: 400; body: { error: "invalid_json" | "invalid_parameters" } };

/**
 * Validates the outer MCP JSON request envelope. Rejects null/primitive/array
 * bodies (`invalid_json`) and non-plain-object `params` (`invalid_parameters`),
 * defaulting `params` to `{}` only when omitted (`undefined`).
 */
export function parseMcpEnvelope(raw: unknown): ParsedMcpEnvelope {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, status: 400, body: { error: "invalid_json" } };
  }
  const obj = raw as { action?: unknown; params?: unknown };
  const action = typeof obj.action === "string" ? obj.action : "";
  if (obj.params === undefined) {
    return { ok: true, action, params: {} };
  }
  if (!obj.params || typeof obj.params !== "object" || Array.isArray(obj.params)) {
    return { ok: false, status: 400, body: { error: "invalid_parameters" } };
  }
  return { ok: true, action, params: obj.params as Record<string, unknown> };
}

export type ValidatedMcpAction =
  | { ok: true; kind: "catalog"; segment: "listas" | "ciudades" | "sectores" | "propuestas"; params: Record<string, string> }
  | { ok: true; kind: "cliente"; params: { nacionalidad: "V" | "E" | "J" | "G"; cedulaRif: string } }
  | { ok: true; kind: "suscribir"; pedido: SuscribirBody["pedido"] }
  | { ok: false; status: 400 | 501; body: Record<string, string> };

export function validateMcpAction(
  action: string,
  params: Record<string, unknown>
): ValidatedMcpAction {
  switch (action) {
    case "listas": {
      const parsed = catalogQuery.listas.safeParse(params);
      if (!parsed.success) return { ok: false, status: 400, body: { error: "invalid_parameters" } };
      return { ok: true, kind: "catalog", segment: "listas", params: {} };
    }

    case "ciudades": {
      const parsed = catalogQuery.ciudades.safeParse(params);
      if (!parsed.success) return { ok: false, status: 400, body: { error: "invalid_parameters" } };
      return { ok: true, kind: "catalog", segment: "ciudades", params: parsed.data };
    }

    case "sectores": {
      const parsed = catalogQuery.sectores.safeParse(params);
      if (!parsed.success) return { ok: false, status: 400, body: { error: "invalid_parameters" } };
      return { ok: true, kind: "catalog", segment: "sectores", params: parsed.data };
    }

    case "propuestas": {
      const parsed = catalogQuery.propuestas.safeParse(params);
      if (!parsed.success) return { ok: false, status: 400, body: { error: "invalid_parameters" } };
      return { ok: true, kind: "catalog", segment: "propuestas", params: {} };
    }

    case "consultar_cliente": {
      const normalized = {
        ...params,
        nacionalidad:
          typeof params.nacionalidad === "string"
            ? params.nacionalidad.trim().toUpperCase()
            : params.nacionalidad === undefined
              ? "V"
              : params.nacionalidad,
        cedulaRif:
          typeof params.cedulaRif === "number" ? String(params.cedulaRif) : params.cedulaRif,
      };
      const parsed = catalogQuery.cliente.safeParse(normalized);
      if (!parsed.success) return { ok: false, status: 400, body: { error: "invalid_parameters" } };
      return { ok: true, kind: "cliente", params: parsed.data };
    }

    case "suscribir": {
      const parsed = suscribirBody.safeParse(params);
      if (!parsed.success) return { ok: false, status: 400, body: { error: "invalid_parameters" } };
      return { ok: true, kind: "suscribir", pedido: parsed.data.pedido };
    }

    default: {
      if (MCP_NOT_IMPLEMENTED_ACTIONS.has(action)) {
        return { ok: false, status: 501, body: { ...MCP_NOT_IMPLEMENTED_BODY } };
      }
      return { ok: false, status: 400, body: { error: "unknown_action" } };
    }
  }
}
