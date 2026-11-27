// ─── MCP Gateway — Claude Desktop agent access ──────────────────────────────
// Server-to-server endpoint: no Origin check required (MCP runs locally).
// All calls to Seguros Caracas are made server-side through sc-upstream.ts;
// credentials never leave this server. Requires Bearer MCP_TOKEN in
// Authorization header, per-IP rate limiting, Zod validation, and daily
// emission cap enforcement.

import { NextRequest, NextResponse } from "next/server";
import { createHash, timingSafeEqual } from "node:crypto";
import { rateLimit as rlConfig } from "@/lib/security/env";
import { clientIp, rateLimit } from "@/lib/security/rate-limit";
import { consumeDailyEmission, refundDailyEmission } from "@/lib/security/daily-cap";
import {
  checkScServiceReady,
  scConsultarCatalogo,
  scConsultarCliente,
  scSuscribir,
  type ScUpstreamResult,
} from "@/lib/api/sc-upstream";
import { parseMcpEnvelope, validateMcpAction } from "@/lib/api/mcp-validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// ─── helpers ─────────────────────────────────────────────────────────────────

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

function fromUpstream(result: ScUpstreamResult): NextResponse {
  if (!result.ok) {
    return json({ error: result.code }, result.status, { "X-SC-Error": result.code });
  }
  return json(result.data, result.status);
}

// ─── auth ────────────────────────────────────────────────────────────────────

function tokenOk(header: string | null): boolean {
  const expected = (process.env.MCP_TOKEN ?? "").trim();
  if (!expected) return false;
  const got = header?.replace(/^Bearer\s+/i, "").trim() ?? "";
  // Hash both sides to fixed length — no timing leak on length mismatch.
  const a = createHash("sha256").update(got).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

// ─── actions ─────────────────────────────────────────────────────────────────

type Params = Record<string, unknown>;

async function handleAction(action: string, params: Params, ip: string): Promise<NextResponse> {
  const validated = validateMcpAction(action, params);
  if (!validated.ok) {
    return json(validated.body, validated.status);
  }

  switch (validated.kind) {
    case "catalog": {
      const result = await scConsultarCatalogo(
        validated.segment,
        validated.params,
        `/api/mcp:${validated.segment}`
      );
      return fromUpstream(result);
    }

    case "cliente": {
      const result = await scConsultarCliente(
        validated.params,
        "/api/mcp:consultar_cliente"
      );
      return fromUpstream(result);
    }

    case "suscribir": {
      // Check SC availability & credentials before consuming emission budgets.
      const ready = checkScServiceReady("/api/mcp:suscribir", {
        productor: true,
        convenio: true,
      });
      if (!ready.ok) {
        return json({ error: ready.code }, ready.status, { "X-SC-Error": ready.code });
      }

      const emitRl = rateLimit(`POST:mcp:suscribir:${ip}`, rlConfig.emitMax, rlConfig.windowMs);
      if (!emitRl.ok) {
        return json(
          { error: "rate_limited" },
          429,
          {
            "Retry-After": String(emitRl.retryAfterSec),
            "RateLimit-Limit": String(emitRl.limit),
            "RateLimit-Remaining": "0",
          }
        );
      }

      const cap = consumeDailyEmission(rlConfig.emitDailyMax);
      if (!cap.ok) {
        return json(
          { error: "daily_cap_reached" },
          429,
          { "Retry-After": String(cap.retryAfterSec) }
        );
      }

      const result = await scSuscribir(validated.pedido, "/api/mcp:suscribir");
      if ((!result.ok && (result.status === 503 || result.status === 400)) || (result.ok && result.status === 400)) {
        refundDailyEmission(cap.day);
      }
      return fromUpstream(result);
    }
  }
}

// ─── route handler ───────────────────────────────────────────────────────────

export async function POST(req: NextRequest) {
  const ip = clientIp(req);
  const authed = tokenOk(req.headers.get("authorization"));

  // Namespace rate-limit buckets by auth state so unauthenticated brute-force
  // probes cannot starve legitimate authenticated requests.
  const rl = rateLimit(
    `POST:mcp:${authed ? "auth" : "anon"}:${ip}`,
    authed ? rlConfig.catalogMax : rlConfig.sensitiveMax,
    rlConfig.windowMs
  );
  if (!rl.ok) {
    return json(
      { error: "rate_limited" },
      429,
      {
        "Retry-After": String(rl.retryAfterSec),
        "RateLimit-Limit": String(rl.limit),
        "RateLimit-Remaining": "0",
      }
    );
  }

  if (!authed) {
    return json({ error: "unauthorized" }, 401);
  }

  let raw: unknown;
  try {
    const text = await req.text();
    if (text.length > 50_000) return json({ error: "payload_too_large" }, 413);
    raw = JSON.parse(text);
  } catch {
    return json({ error: "invalid_json" }, 400);
  }

  const envelope = parseMcpEnvelope(raw);
  if (!envelope.ok) {
    return json(envelope.body, envelope.status);
  }

  return handleAction(envelope.action, envelope.params, ip);
}

// Other methods not allowed
export function GET() {
  return json({ error: "method_not_allowed" }, 405, { Allow: "POST" });
}
export const PUT = GET;
export const DELETE = GET;
export const PATCH = GET;
