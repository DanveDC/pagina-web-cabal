// ─── Internal route: consultar cliente (PII lookup) ────────────────────────
// The browser calls this route. It validates origin, rate limits per client IP,
// enforces Cloudflare Turnstile (fail-closed in production), validates query
// params with Zod, and calls Seguros Caracas directly via sc-upstream.ts
// (no HTTP loopback hop, broker credentials stay server-side).

import { NextRequest, NextResponse } from "next/server";
import { rateLimit, clientIp } from "@/lib/security/rate-limit";
import {
  ALLOWED_ORIGINS,
  isProd,
  rateLimit as rlConfig,
  segurosCaracas,
  turnstile as turnstileConfig,
} from "@/lib/security/env";
import { isAllowedOrigin } from "@/lib/security/origin";
import {
  resolveExpectedHostnames,
  turnstileGateMode,
  verifyTurnstile,
} from "@/lib/security/turnstile";
import { catalogQuery } from "@/lib/api/seguros-caracas.schema";
import { checkScServiceReady, scConsultarCliente } from "@/lib/api/sc-upstream";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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
  extraHeaders?: Record<string, string>
): NextResponse {
  return json({ error: code }, status, { "X-SC-Error": code, ...extraHeaders });
}

export async function GET(req: NextRequest) {
  const ready = checkScServiceReady("/api/consultar-cliente", { productor: true });
  if (!ready.ok) {
    return fail(ready.status, ready.code);
  }

  // Browser-only entry point: a real Origin/Referer is required.
  if (!isAllowedOrigin(req)) {
    return fail(403, "forbidden_origin");
  }

  const ip = clientIp(req);
  const rl = rateLimit(
    `GET:consultar-cliente:${ip}`,
    rlConfig.sensitiveMax,
    rlConfig.windowMs
  );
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
        expectedAction: "consultar_cliente",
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

  const rawParams = Object.fromEntries(new URL(req.url).searchParams);
  const parsed = catalogQuery.cliente.safeParse(rawParams);
  if (!parsed.success) {
    return fail(400, "invalid_parameters");
  }

  const upstream = await scConsultarCliente(parsed.data, "/api/consultar-cliente");
  if (!upstream.ok) {
    return fail(upstream.status, upstream.code);
  }

  return json(upstream.data, upstream.status);
}

export function POST() {
  return fail(405, "method_not_allowed", { Allow: "GET" });
}
export const PUT = POST;
export const DELETE = POST;
export const PATCH = POST;
