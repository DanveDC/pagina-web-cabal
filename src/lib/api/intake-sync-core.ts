// Pure post-emission intake sync adapter (no server-only import so it can be
// unit-tested with node:test and metadata builder reused in demo preview).

import type { Poliza } from "./emitir-result";
import type {
  CedulaCanonicalExt,
  CedulaExtension,
  CedulaMimeType,
} from "@/lib/security/document-validation";
import type { SuscribirBody } from "./seguros-caracas.schema";

export type IntakeAmbiente = "produccion" | "pruebas";

export type IntakeSyncResult =
  | { estado: "deshabilitado" }
  | { estado: "enviado"; id?: string }
  | { estado: "pendiente_reintento" };

export interface IntakeSyncConfig {
  enabled: boolean;
  allowPruebas: boolean;
  url: string;
  token: string;
  cfAccessClientId: string;
  cfAccessClientSecret: string;
  timeoutMs: number;
  isProd: boolean;
  ambiente: IntakeAmbiente;
}

export interface IntakeDocumentMeta {
  extension: CedulaExtension;
  canonicalExt: CedulaCanonicalExt;
  mimeType: CedulaMimeType;
  sizeBytes: number;
  sha256: string;
  nombreOriginal: string;
}

export interface IntakeDocumentInput extends IntakeDocumentMeta {
  buffer: Uint8Array;
}

export type IntakePedidoSafe = Pick<
  SuscribirBody["pedido"],
  "cdOpcion" | "cdMoneda" | "cdMonedaPago" | "frPago" | "hogar" | "asegurado" | "tomador"
>;

export interface IntakeMetadata {
  schemaVersion: 1;
  origen: "cabal-web";
  ambiente: IntakeAmbiente;
  emitidoEn: string;
  poliza: Poliza;
  pedido: IntakePedidoSafe;
  documento: {
    base: "nacional";
    categoria: "cedula";
    extension: CedulaExtension;
    mimeType: CedulaMimeType;
    sizeBytes: number;
    sha256: string;
    nombreOriginal: string;
  };
}

export interface IntakeSyncPayload {
  poliza: Poliza;
  pedido: SuscribirBody["pedido"];
  documento: IntakeDocumentInput;
  emitidoEn: string;
}

export interface ExecuteIntakeSyncOptions {
  fetchImpl?: typeof fetch;
  logError?: (message: string) => void;
  retryDelayMs?: number;
}

function isBlockedProdHostname(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    h === "localhost" ||
    h.endsWith(".localhost") ||
    h === "0.0.0.0" ||
    h === "::1" ||
    h === "::" ||
    h.startsWith("127.") ||
    h.startsWith("169.254.") ||
    h.startsWith("fe80:")
  ) {
    return true;
  }
  return false;
}

/**
 * Validates the target intake URL: requires `https:` in production (`http:` or
 * `https:` in non-production), forbids embedded URL credentials, and blocks
 * loopback/link-local hostnames in production as SSRF defense-in-depth.
 */
export function isValidIntakeUrl(raw: string, isProd: boolean): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const u = new URL(trimmed);
    if (u.username || u.password) return false;
    if (isProd) {
      if (u.protocol !== "https:") return false;
      if (isBlockedProdHostname(u.hostname)) return false;
      return true;
    }
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

/**
 * Builds the sanitized JSON metadata envelope forwarded to Cabal's internal
 * review queue. Explicitly omits broker secrets (`cdProductor`, `cdConvenio`,
 * `cdUsuario`) and payment/domiciliation details.
 */
export function buildIntakeMetadata(params: {
  ambiente: IntakeAmbiente;
  emitidoEn: string;
  poliza: Poliza;
  pedido: IntakePedidoSafe;
  documento: Omit<IntakeDocumentMeta, "canonicalExt">;
}): IntakeMetadata {
  return {
    schemaVersion: 1,
    origen: "cabal-web",
    ambiente: params.ambiente,
    emitidoEn: params.emitidoEn,
    poliza: {
      cdRamo: params.poliza.cdRamo,
      cdSucursal: params.poliza.cdSucursal,
      nuPoliza: params.poliza.nuPoliza,
      nuRecibo: params.poliza.nuRecibo,
    },
    pedido: {
      cdOpcion: params.pedido.cdOpcion,
      cdMoneda: params.pedido.cdMoneda,
      ...(params.pedido.cdMonedaPago ? { cdMonedaPago: params.pedido.cdMonedaPago } : {}),
      frPago: params.pedido.frPago,
      hogar: params.pedido.hogar,
      asegurado: params.pedido.asegurado,
      tomador: params.pedido.tomador,
    },
    documento: {
      base: "nacional",
      categoria: "cedula",
      extension: params.documento.extension,
      mimeType: params.documento.mimeType,
      sizeBytes: params.documento.sizeBytes,
      sha256: params.documento.sha256,
      nombreOriginal: params.documento.nombreOriginal,
    },
  };
}

function sanitizeOptionalId(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const cleaned = raw.replace(/[\u0000-\u001f\u007f-\u009f]/g, "").trim();
  if (!cleaned) return undefined;
  return cleaned.slice(0, 64);
}

async function sleep(ms: number): Promise<void> {
  if (ms <= 0) return;
  await new Promise((resolve) => setTimeout(resolve, ms));
}

const MAX_INTAKE_RESPONSE_BYTES = 8_192;

async function readBoundedText(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) {
    return (await res.text()).slice(0, maxBytes);
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let finished = false;
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done) {
        finished = true;
        break;
      }
      if (!value || value.byteLength === 0) continue;
      const remaining = maxBytes - total;
      if (value.byteLength > remaining) {
        chunks.push(value.subarray(0, remaining));
        total += remaining;
        break;
      }
      chunks.push(value);
      total += value.byteLength;
    }
    if (!finished) {
      await reader.cancel().catch(() => {});
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total).toString("utf8");
}

function buildFormData(metadataJson: string, doc: IntakeDocumentInput): FormData {
  const form = new FormData();
  form.set("metadata", metadataJson);
  const copy = new Uint8Array(doc.buffer.byteLength);
  copy.set(doc.buffer);
  const blob = new Blob([copy], { type: doc.mimeType });
  form.set("archivo", blob, `cedula.${doc.canonicalExt}`);
  return form;
}

/**
 * Forwards an already-emitted policy + validated cédula document to Cabal's
 * internal review queue. Disabled by default and strictly fault-tolerant:
 * NEVER throws and NEVER masks a successful Seguros Caracas emission.
 */
export async function executeIntakeSync(
  cfg: IntakeSyncConfig,
  payload: IntakeSyncPayload,
  opts: ExecuteIntakeSyncOptions = {}
): Promise<IntakeSyncResult> {
  if (!cfg.enabled || (cfg.ambiente !== "produccion" && !cfg.allowPruebas)) {
    return { estado: "deshabilitado" };
  }

  const logError = opts.logError ?? ((msg: string) => console.error(msg));
  const nuPoliza = payload.poliza.nuPoliza;
  const token = cfg.token.trim();

  if (!isValidIntakeUrl(cfg.url, cfg.isProd) || !token) {
    logError(`[intake-sync] status=misconfigured poliza=${nuPoliza}`);
    return { estado: "pendiente_reintento" };
  }

  const fetchImpl = opts.fetchImpl ?? fetch;
  const retryDelayMs = opts.retryDelayMs ?? 250;

  const metadata = buildIntakeMetadata({
    ambiente: cfg.ambiente,
    emitidoEn: payload.emitidoEn,
    poliza: payload.poliza,
    pedido: payload.pedido,
    documento: payload.documento,
  });
  const metadataJson = JSON.stringify(metadata);

  const headers: Record<string, string> = {
    "X-Intake-Token": token,
    "Idempotency-Key": `sc-${payload.poliza.cdRamo}-${payload.poliza.cdSucursal}-${payload.poliza.nuPoliza}-${payload.poliza.nuRecibo}`,
    Accept: "application/json",
  };
  const cfId = cfg.cfAccessClientId.trim();
  const cfSecret = cfg.cfAccessClientSecret.trim();
  if (cfId && cfSecret) {
    headers["CF-Access-Client-Id"] = cfId;
    headers["CF-Access-Client-Secret"] = cfSecret;
  }

  const maxAttempts = 2; // Initial attempt + 1 retry on network/timeout/5xx.
  let lastStatus: string = "unknown_error";

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), cfg.timeoutMs);
    try {
      const res = await fetchImpl(cfg.url.trim(), {
        method: "POST",
        headers,
        body: buildFormData(metadataJson, payload.documento),
        signal: controller.signal,
        redirect: "error",
      });

      if (res.ok) {
        let id: string | undefined;
        try {
          const text = await readBoundedText(res, MAX_INTAKE_RESPONSE_BYTES);
          if (text) {
            const parsed = JSON.parse(text) as { id?: unknown; revisionId?: unknown };
            if (parsed && typeof parsed === "object") {
              id = sanitizeOptionalId(parsed.id) ?? sanitizeOptionalId(parsed.revisionId);
            }
          }
        } catch {
          // Non-JSON or empty 2xx response still counts as synced.
        }
        return id ? { estado: "enviado", id } : { estado: "enviado" };
      }

      await res.body?.cancel().catch(() => {});
      lastStatus = String(res.status);
      // Never retry 4xx client/auth errors.
      if (res.status >= 400 && res.status < 500) {
        break;
      }
    } catch (err) {
      lastStatus = err instanceof Error ? err.name : "unknown_error";
    } finally {
      clearTimeout(timer);
    }

    if (attempt + 1 < maxAttempts) {
      await sleep(retryDelayMs);
    }
  }

  logError(`[intake-sync] status=${lastStatus} poliza=${nuPoliza}`);
  return { estado: "pendiente_reintento" };
}
