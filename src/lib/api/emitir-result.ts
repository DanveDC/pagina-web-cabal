// Pure, client-safe helpers to classify the SC "suscribir" (emission) response.
// Shared by the /api/emitir/hogar route and the Emitir UI so both agree on
// what counts as a successful emission.

export type Poliza = {
  cdRamo: number;
  cdSucursal: number;
  nuPoliza: number;
  nuRecibo: number;
};

export type EmitirAmbiente = "pruebas" | "produccion";

export type EmitirResult =
  | { ok: true; poliza: Poliza }
  | {
      ok: false;
      status: number;
      code: string;
      message: string;
      deError?: string;
    };

const GENERIC_MESSAGE =
  "No se pudo completar la operación con Seguros Caracas. Por favor intente nuevamente en unos minutos.";

const MESSAGES: Record<string, string> = {
  service_disabled:
    "El servicio de emisión no está disponible por el momento. Por favor intente más tarde.",
  rate_limited:
    "Ha realizado demasiadas solicitudes en poco tiempo. Por favor espere un momento e intente nuevamente.",
  upstream_unauthorized:
    "Seguros Caracas rechazó las credenciales de acceso del aplicativo. Por favor contacte a Cabal.",
  daily_cap_reached:
    "El servicio de emisión alcanzó su límite diario. Por favor intente nuevamente mañana.",
  captcha_failed:
    "No se pudo completar la verificación de seguridad. Por favor resuélvala de nuevo e intente otra vez.",
  captcha_unavailable:
    "La verificación de seguridad no está disponible en este momento. Por favor intente en unos minutos.",
  turnstile_not_configured:
    "La verificación de seguridad no está configurada en este momento. Por favor intente más tarde.",
  forbidden_origin:
    "No se pudo validar el origen de la solicitud. Recargue la página e intente nuevamente.",
  unauthorized:
    "No fue posible autorizar la solicitud ante el servicio de emisión. Por favor contacte a soporte.",
  credentials_not_configured:
    "El servicio de Seguros Caracas aún no está configurado para esta operación. Por favor intente más tarde.",
  upstream_unreachable:
    "No fue posible comunicarse con Seguros Caracas. Por favor intente nuevamente en unos minutos.",
  upstream_timeout:
    "Seguros Caracas tardó demasiado en responder. Por favor intente nuevamente.",
  upstream_bad_response:
    "El servicio de Seguros Caracas no está respondiendo correctamente en este momento. Por favor intente nuevamente en unos minutos.",
  upstream_response_too_large:
    "Seguros Caracas devolvió una respuesta demasiado grande para procesar.",
  invalid_parameters:
    "Algunos datos ingresados no son válidos. Revise la información e intente nuevamente.",
  invalid_payload:
    "Algunos datos de la solicitud no son válidos. Revise la información e intente nuevamente.",
  invalid_multipart:
    "No se pudo procesar el formulario adjunto. Recargue la página e intente nuevamente.",
  missing_cedula:
    "Debe adjuntar una imagen o PDF legible de la cédula del asegurado antes de emitir.",
  invalid_cedula:
    "El archivo de cédula adjunto no es válido. Use una imagen JPG/PNG o PDF (máx. 10 MB).",
  invalid_json:
    "La solicitud no pudo ser interpretada. Recargue la página e intente nuevamente.",
  payload_too_large:
    "La solicitud excede el tamaño permitido. Revise los datos ingresados.",
  unsupported_media_type:
    "La solicitud tiene un formato no admitido. Recargue la página e intente nuevamente.",
  invalid_request:
    "La solicitud no es válida. Revise los datos ingresados e intente nuevamente.",
  network_error:
    "No hay conexión con el servidor. Verifique su conexión a internet e intente nuevamente.",
  aborted: "La solicitud fue cancelada. Por favor intente nuevamente.",
  invalid_response:
    "No se pudo confirmar la emisión de la póliza. No repita la operación sin verificar primero con Seguros Caracas.",
  sc_rejected:
    "Seguros Caracas rechazó la operación. Revise los datos e intente nuevamente.",
};

export function describeScError(code: string): string {
  if (typeof code === "string" && Object.prototype.hasOwnProperty.call(MESSAGES, code)) {
    return MESSAGES[code];
  }
  return GENERIC_MESSAGE;
}

/** Strips markup and control chars, collapses whitespace and caps the length. */
export function sanitizeDeError(raw: unknown, max = 300): string {
  if (typeof raw !== "string") return "";
  const cleaned = raw
    .replace(/<[^>]*>/g, "")
    .replace(/\s+/g, " ")
    .replace(/[\u0000-\u001F\u007F-\u009F]/g, "")
    .replace(/[<>]/g, "")
    .trim();
  if (cleaned.length <= max) return cleaned;
  return cleaned.slice(0, max).trimEnd() + "…";
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isNum(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

const MESSAGE_KEYS = ["deError", "mensaje", "message", "deMensaje", "descripcion", "detail", "title", "error"];

/**
 * Seguros Caracas' rejection reason. The spec names it `deError`, but the real
 * service may use other keys or a nested list, so look in the usual places.
 */
export function extractScMessage(body: unknown, depth = 0): string {
  if (depth > 2) return "";
  if (Array.isArray(body)) {
    const parts = body.map((b) => extractScMessage(b, depth + 1)).filter(Boolean);
    return sanitizeDeError(parts.join(" · "));
  }
  if (typeof body === "string") return sanitizeDeError(body);
  if (!isObject(body)) return "";
  for (const k of MESSAGE_KEYS) {
    const v = body[k];
    if (typeof v === "string" && v.trim() && v.trim().toUpperCase() !== "OK") return sanitizeDeError(v);
  }
  for (const v of Object.values(body)) {
    if (Array.isArray(v) || isObject(v)) {
      const m = extractScMessage(v, depth + 1);
      if (m) return m;
    }
  }
  return "";
}

function fail(
  status: number,
  code: string,
  message?: string,
  deError?: string
): EmitirResult {
  return {
    ok: false,
    status,
    code,
    message: message ?? describeScError(code),
    ...(deError ? { deError } : {}),
  };
}

export function classifyEmitirResult(status: number, body: unknown): EmitirResult {
  if (!isObject(body)) return fail(502, "upstream_bad_response");

  if (typeof body.error === "string" && body.error) {
    if (body.error === "sc_rejected") {
      // Idempotent re-classification of the route's own 422 body.
      const deError = sanitizeDeError(body.deError);
      return fail(422, "sc_rejected", deError || describeScError("sc_rejected"), deError);
    }
    return fail(status >= 400 ? status : 502, body.error);
  }

  const cdError = body.cdError;
  if (isNum(cdError) && cdError !== 0) {
    const deError = extractScMessage(body);
    return fail(422, "sc_rejected", deError || describeScError("sc_rejected"), deError);
  }

  if (cdError === 0 && status >= 200 && status < 300) {
    const p = body.poliza;
    if (
      isObject(p) &&
      isNum(p.cdRamo) &&
      isNum(p.cdSucursal) &&
      isNum(p.nuPoliza) &&
      isNum(p.nuRecibo)
    ) {
      return {
        ok: true,
        poliza: {
          cdRamo: p.cdRamo,
          cdSucursal: p.cdSucursal,
          nuPoliza: p.nuPoliza,
          nuRecibo: p.nuRecibo,
        },
      };
    }
  }

  if (status >= 400) return fail(status, "upstream_bad_response");
  return fail(502, "invalid_response");
}

/** Formats a date as "dd/mm/yyyy" and "HH:mm:ss" in America/Caracas. */
export function formatCaracasDateTime(d: Date): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat("es-VE", {
    timeZone: "America/Caracas",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return {
    date: `${get("day")}/${get("month")}/${get("year")}`,
    time: `${get("hour")}:${get("minute")}:${get("second")}`,
  };
}

export function formatPolizaText(
  p: Poliza,
  emittedAt: Date,
  ambiente: EmitirAmbiente
): string {
  const { date, time } = formatCaracasDateTime(emittedAt);
  const lines = [
    "Datos de la póliza HOGAR — Seguros Caracas",
    `Ramo: ${p.cdRamo}`,
    `Sucursal: ${p.cdSucursal}`,
    `Número de póliza: ${p.nuPoliza}`,
    `Número de recibo: ${p.nuRecibo}`,
    `Fecha de registro: ${date}`,
    `Hora de registro: ${time} (hora de Caracas)`,
  ];
  if (ambiente === "pruebas") lines.push("Ambiente: PRUEBAS (sin validez comercial)");
  return lines.join("\n");
}

/**
 * Message for a catalog/lookup result that did not bring the expected data.
 * Prefers Seguros Caracas' own deError (e.g. "IP No autorizada"), sanitised.
 */
export function scResultMessage(
  r: { ok: true; data: unknown } | { ok: false; error: string; deError?: string }
): string {
  const de = r.ok
    ? (r.data as { deError?: unknown } | null)?.deError
    : r.deError;
  if (typeof de === "string" && de.trim()) {
    const clean = de.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 300);
    return `Seguros Caracas respondió: ${clean}`;
  }
  return describeScError(r.ok ? "upstream_bad_response" : r.error);
}
