// ─── Internal route: Emitir póliza HOGAR ────────────────────────────────────
// The browser calls this route with `multipart/form-data` containing `payload`
// (JSON string) and `cedula` (mandatory ID image/PDF). It validates origin,
// rate limits per client IP, enforces Cloudflare Turnstile (fail-closed in
// production), validates BOTH the Zod schema and the cédula magic bytes BEFORE
// consuming the global daily emission cap, emits directly in Seguros Caracas
// via sc-upstream.ts, and—only after SC confirms emission—forwards the policy +
// cédula to Cabal's internal review queue when intake sync is enabled.

import { NextRequest, NextResponse } from "next/server";
import { rateLimit, clientIp } from "@/lib/security/rate-limit";
import { consumeDailyEmission, refundDailyEmission } from "@/lib/security/daily-cap";
import {
  ALLOWED_ORIGINS,
  intakeSync as intakeConfig,
  isProd,
  rateLimit as rlConfig,
  segurosCaracas,
  turnstile as turnstileConfig,
} from "@/lib/security/env";
import {
  resolveExpectedHostnames,
  turnstileGateMode,
  verifyTurnstile,
} from "@/lib/security/turnstile";
import { isAllowedOrigin } from "@/lib/security/origin";
import { CEDULA_MULTIPART_OVERHEAD_BYTES } from "@/lib/security/document-validation";
import {
  readBoundedMultipartFormData,
  validateCedulaFileServer,
} from "@/lib/security/document-validation-server";
import { classifyEmitirResult, describeScError } from "@/lib/api/emitir-result";
import { suscribirBody } from "@/lib/api/seguros-caracas.schema";
import { checkScServiceReady, scConsultarUrlPago, scSuscribir } from "@/lib/api/sc-upstream";
import { resolveScPaymentLink, type CdMonedaPago } from "@/lib/api/sc-pago";
import { syncEmittedPolicyToIntake, type IntakeSyncResult } from "@/lib/api/intake-sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_JSON_PAYLOAD_BYTES = 200_000;

function json(
  body: unknown,
  status: number,
  extraHeaders?: Record<string, string>
): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...extraHeaders,
    },
  });
}

function fail(
  status: number,
  code: string,
  extraHeaders?: Record<string, string>,
  message?: string
): NextResponse {
  return json(
    { error: code, ...(message ? { message } : {}) },
    status,
    { "X-SC-Error": code, ...extraHeaders }
  );
}

export async function POST(req: NextRequest) {
  // Check master kill-switch & SC credentials BEFORE consuming daily quota.
  const ready = checkScServiceReady("/api/emitir/hogar", {
    productor: true,
    convenio: true,
  });
  if (!ready.ok) {
    return fail(ready.status, ready.code);
  }

  // Browser-only entry point: a real Origin/Referer is required (anti-CSRF).
  if (!isAllowedOrigin(req)) {
    return fail(403, "forbidden_origin");
  }

  const ip = clientIp(req);
  const rl = rateLimit(`POST:emitir-hogar:${ip}`, rlConfig.emitMax, rlConfig.windowMs);
  if (!rl.ok) {
    return fail(429, "rate_limited", {
      "Retry-After": String(rl.retryAfterSec),
      "RateLimit-Limit": String(rl.limit),
      "RateLimit-Remaining": "0",
    });
  }

  // Anti-bot: fail-closed in production when live SC proxy is enabled.
  const gate = turnstileGateMode({
    isProd,
    scProxyEnabled: segurosCaracas.enabled,
    secretKey: turnstileConfig.secretKey,
    scAmbiente: segurosCaracas.ambiente,
  });
  if (gate.mode === "misconfigured") {
    return fail(503, "turnstile_not_configured");
  }
  if (gate.mode === "enforce") {
    const check = await verifyTurnstile(
      req.headers.get("x-turnstile-token"),
      ip,
      turnstileConfig.secretKey,
      {
        timeoutMs: turnstileConfig.timeoutMs,
        expectedAction: "emitir_hogar",
        expectedHostnames: isProd
          ? resolveExpectedHostnames(ALLOWED_ORIGINS, req.headers.get("host"))
          : undefined,
      }
    );
    if (!check.ok) {
      return check.reason === "unavailable"
        ? fail(503, "captcha_unavailable")
        : fail(403, "captcha_failed");
    }
  }

  // Require multipart/form-data (`payload` JSON + mandatory `cedula` File) and
  // stream through a hard byte-capped reader to prevent chunked OOM DoS.
  const maxBodyBytes = intakeConfig.cedulaMaxBytes + CEDULA_MULTIPART_OVERHEAD_BYTES;
  const multipart = await readBoundedMultipartFormData(req, maxBodyBytes);
  if (!multipart.ok) {
    return fail(multipart.status, multipart.code);
  }
  const { formData } = multipart;

  // Reject missing or duplicate `payload` / `cedula` parts.
  const payloadParts = formData.getAll("payload");
  if (payloadParts.length !== 1) {
    return fail(400, "invalid_payload");
  }
  const rawPayload = payloadParts[0];
  if (typeof rawPayload !== "string" || !rawPayload.trim()) {
    return fail(400, "invalid_payload");
  }
  if (Buffer.byteLength(rawPayload, "utf8") > MAX_JSON_PAYLOAD_BYTES) {
    return fail(413, "payload_too_large");
  }

  let body: unknown;
  try {
    body = JSON.parse(rawPayload);
  } catch {
    return fail(400, "invalid_json");
  }

  // Validate BOTH the Zod payload AND the cédula document BEFORE consuming the
  // global daily emission cap (preserves H-3 anti-DoS guarantee).
  const parsed = suscribirBody.safeParse(body);
  if (!parsed.success) {
    return fail(400, "invalid_payload");
  }

  const cedulaParts = formData.getAll("cedula");
  if (cedulaParts.length === 0) {
    return fail(400, "missing_cedula");
  }
  if (cedulaParts.length !== 1 || !(cedulaParts[0] instanceof File)) {
    return fail(400, "invalid_cedula");
  }

  const docCheck = await validateCedulaFileServer(cedulaParts[0], intakeConfig.cedulaMaxBytes);
  if (!docCheck.ok) {
    if (docCheck.code === "file_too_large") {
      return fail(413, "payload_too_large", undefined, docCheck.message);
    }
    return fail(400, "invalid_cedula", undefined, docCheck.message);
  }

  // Global daily cap: counted only for fully validated requests ready to reach SC.
  const cap = consumeDailyEmission(rlConfig.emitDailyMax);
  if (!cap.ok) {
    return fail(429, "daily_cap_reached", {
      "Retry-After": String(cap.retryAfterSec),
    });
  }

  const upstream = await scSuscribir(parsed.data.pedido, "/api/emitir/hogar");
  if (!upstream.ok) {
    if (upstream.status === 503 || upstream.status === 400) {
      refundDailyEmission(cap.day);
    }
    return json(
      { error: upstream.code, message: describeScError(upstream.code) },
      upstream.status,
      { "X-SC-Error": upstream.code }
    );
  }

  if (upstream.status === 400) {
    refundDailyEmission(cap.day);
  }

  const result = classifyEmitirResult(upstream.status, upstream.data);
  if (!result.ok) {
    // SC's own reason (no credentials in it): keys + sanitized message, to diagnose rejections.
    const keys =
      upstream.data && typeof upstream.data === "object"
        ? Object.keys(upstream.data as object).join(",")
        : typeof upstream.data;
    const cdErr =
      upstream.data && typeof upstream.data === "object"
        ? (upstream.data as { cdError?: unknown }).cdError
        : undefined;
    console.warn(
      `[emitir] not ok: ${result.code} http=${upstream.status} cdError=${cdErr} keys=[${keys}] msg=${JSON.stringify(result.deError ?? "")}`
    );
  }
  if (result.ok) {
    const cdMonedaPago: CdMonedaPago =
      parsed.data.pedido.cdMonedaPago ?? parsed.data.pedido.cdMoneda;

    const revisionPromise: Promise<IntakeSyncResult> = syncEmittedPolicyToIntake({
      poliza: result.poliza,
      pedido: parsed.data.pedido,
      documento: docCheck,
      emitidoEn: new Date().toISOString(),
    }).catch((err: unknown) => {
      const errName = err instanceof Error ? err.name : "unknown_error";
      console.error(`[intake-sync] status=${errName} poliza=${result.poliza.nuPoliza}`);
      return { estado: "pendiente_reintento" as const };
    });

    const pagoPromise = resolveScPaymentLink(
      () =>
        scConsultarUrlPago(
          {
            cdSucursal: result.poliza.cdSucursal,
            nuRecibo: result.poliza.nuRecibo,
            cdMonedaPago,
          },
          "/api/emitir/hogar"
        ),
      {
        cdMonedaPago,
        nuPoliza: result.poliza.nuPoliza,
      }
    );

    const [revision, pago] = await Promise.all([revisionPromise, pagoPromise]);
    const baseData =
      upstream.data && typeof upstream.data === "object" && !Array.isArray(upstream.data)
        ? (upstream.data as Record<string, unknown>)
        : {};
    return json({ ...baseData, revision, pago }, upstream.status);
  }

  return json(
    {
      error: result.code,
      message: result.message,
      ...(result.code === "sc_rejected"
        ? {
            cdError: (upstream.data as { cdError?: number }).cdError,
            ...(result.deError ? { deError: result.deError } : {}),
          }
        : {}),
    },
    result.status,
    { "X-SC-Error": result.code }
  );
}

export function GET() {
  return fail(405, "method_not_allowed", { Allow: "POST" });
}
export const PUT = GET;
export const DELETE = GET;
export const PATCH = GET;
