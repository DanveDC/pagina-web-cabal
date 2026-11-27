// ─── Proxy → Seguros Caracas HOGAR web service ─────────────────────────────
// Seguros Caracas authorises callers by server-IP allowlist, so every call
// MUST originate from this server. The browser never talks to SC directly and
// never sees the broker credentials.
//
// Defense in depth applied here:
//   1. Master kill-switch (SC_PROXY_ENABLED)
//   2. Allowed-origin check (anti cross-site abuse)
//   3. Per-IP rate limiting
//   4. Strict method + single-segment allowlist
//   5. Bearer-token gate on sensitive ops (suscribir writes; cliente exposes PII)
//   6. Zod validation of everything the client can influence
//   7. Server-side credential injection
//   8. Upstream timeout + response-size cap + content-type check (sc-upstream.ts)
//   9. Sanitised errors & PII-safe logging

import { NextResponse } from "next/server";
import { createHash, timingSafeEqual, randomUUID } from "node:crypto";
import { segurosCaracas, rateLimit as rlConfig } from "@/lib/security/env";
import { rateLimit, clientIp } from "@/lib/security/rate-limit";
import { consumeDailyEmission, refundDailyEmission } from "@/lib/security/daily-cap";
import { isAllowedOrigin } from "@/lib/security/origin";
import { catalogQuery, suscribirBody, type CatalogSegment } from "@/lib/api/seguros-caracas.schema";
import {
  SC_ROUTE_MAP,
  checkScServiceReady,
  scConsultarCatalogo,
  scConsultarCliente,
  scSuscribir,
  type ScSegment,
  type ScUpstreamResult,
} from "@/lib/api/sc-upstream";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const GET_SEGMENTS: ScSegment[] = ["listas", "ciudades", "sectores", "propuestas", "cliente"];
const SENSITIVE: ScSegment[] = ["suscribir", "cliente"];
const CACHEABLE: ScSegment[] = ["listas", "ciudades", "sectores"];

// ─── helpers ───────────────────────────────────────────────────────────────

function fail(status: number, code: string, extraHeaders?: Record<string, string>) {
  return NextResponse.json(
    { error: code, cdError: -1 },
    {
      status,
      headers: {
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        // DigitalOcean replaces 5xx bodies with its own page; keep the code visible.
        "X-SC-Error": code,
        ...extraHeaders,
      },
    }
  );
}

function fromUpstream(result: ScUpstreamResult, cacheable: boolean): NextResponse {
  if (!result.ok) return fail(result.status, result.code);
  return NextResponse.json(result.data, {
    status: result.status,
    headers: {
      "X-Content-Type-Options": "nosniff",
      // Cache catalog answers only when SC confirms success (cdError 0); never
      // cache "IP No autorizada" or any other cdError for minutes in the browser.
      "Cache-Control":
        cacheable && result.okBody
          ? "private, max-age=300, stale-while-revalidate=600"
          : "no-store",
    },
  });
}

function tokenOk(header: string | null): boolean {
  const expected = segurosCaracas.proxyToken;
  if (!expected) return false; // not configured → sensitive ops disabled
  const got = header?.replace(/^Bearer\s+/i, "").trim() ?? "";
  // Hash both sides to a fixed length so the compare leaks neither length nor
  // content via timing.
  const a = createHash("sha256").update(got).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

function isSegment(v: string | undefined): v is ScSegment {
  return v !== undefined && Object.prototype.hasOwnProperty.call(SC_ROUTE_MAP, v);
}

// ─── gate shared by GET and POST ───────────────────────────────────────────

function gate(req: Request, segment: ScSegment, method: "GET" | "POST"): NextResponse | null {
  const ready = checkScServiceReady(`/api/seguros-caracas/${segment}`, { apiAuth: false });
  if (!ready.ok) return fail(ready.status, ready.code);

  const sensitive = SENSITIVE.includes(segment);

  // Catalog routes: must come from an allowed origin (no anonymous scraping).
  // Sensitive routes: origin may be absent (server-to-server) — the token is
  // the real gate.
  if (!isAllowedOrigin(req, { allowMissing: sensitive })) return fail(403, "forbidden_origin");

  const authed = sensitive && tokenOk(req.headers.get("authorization"));

  // Namespace the rate-limit bucket by auth state so an unauthenticated flood
  // (e.g. bad-token probing) cannot consume the legitimate caller's quota.
  const ns = sensitive ? (authed ? "auth" : "anon") : "pub";
  const limitMax =
    segment === "suscribir"
      ? rlConfig.emitMax
      : sensitive
        ? rlConfig.sensitiveMax
        : rlConfig.catalogMax;
  const rl = rateLimit(`${method}:${segment}:${ns}:${clientIp(req)}`, limitMax, rlConfig.windowMs);
  if (!rl.ok) {
    return fail(429, "rate_limited", {
      "Retry-After": String(rl.retryAfterSec),
      "RateLimit-Limit": String(rl.limit),
      "RateLimit-Remaining": "0",
    });
  }

  if (sensitive && !authed) return fail(401, "unauthorized");

  return null;
}

// ─── GET (catalog reads + client lookup) ───────────────────────────────────

export async function GET(
  req: Request,
  { params }: { params: Promise<{ path: string[] }> }
) {
  const rid = randomUUID();
  const { path } = await params;
  if (!path || path.length !== 1) return fail(404, "unknown_route");
  const segment = path[0];

  if (!isSegment(segment) || !GET_SEGMENTS.includes(segment)) return fail(404, "unknown_route");

  const blocked = gate(req, segment, "GET");
  if (blocked) return blocked;

  const rawParams = Object.fromEntries(new URL(req.url).searchParams);
  const parsed = catalogQuery[segment as CatalogSegment].safeParse(rawParams);
  if (!parsed.success) {
    console.warn(`[sc-proxy ${rid}] invalid query for ${segment}`);
    return fail(400, "invalid_parameters");
  }

  if (segment === "cliente") {
    const result = await scConsultarCliente(
      parsed.data as { nacionalidad: "V" | "E" | "J" | "G"; cedulaRif: string },
      "/api/seguros-caracas/cliente"
    );
    return fromUpstream(result, false);
  }

  const result = await scConsultarCatalogo(
    segment as Exclude<CatalogSegment, "cliente">,
    parsed.data as Record<string, string>,
    `/api/seguros-caracas/${segment}`
  );
  return fromUpstream(result, CACHEABLE.includes(segment));
}

// ─── POST (suscribir — creates a policy) ───────────────────────────────────

export async function POST(
  req: Request,
  { params }: { params: Promise<{ path: string[] }> }
) {
  const rid = randomUUID();
  const { path } = await params;
  if (!path || path.length !== 1) return fail(404, "unknown_route");
  const segment = path[0];

  if (segment !== "suscribir") return fail(404, "unknown_route");

  const blocked = gate(req, "suscribir", "POST");
  if (blocked) return blocked;

  if (req.headers.get("content-type")?.includes("application/json") !== true) {
    return fail(415, "unsupported_media_type");
  }

  let json: unknown;
  try {
    const text = await req.text();
    if (text.length > 200_000) return fail(413, "payload_too_large");
    json = JSON.parse(text);
  } catch {
    return fail(400, "invalid_json");
  }

  const parsed = suscribirBody.safeParse(json);
  if (!parsed.success) {
    console.warn(`[sc-proxy ${rid}] invalid suscribir body`);
    return fail(400, "invalid_parameters");
  }

  // Verify SC credentials BEFORE consuming the shared global daily emission cap.
  const ready = checkScServiceReady("/api/seguros-caracas/suscribir", {
    productor: true,
    convenio: true,
  });
  if (!ready.ok) return fail(ready.status, ready.code);

  const cap = consumeDailyEmission(rlConfig.emitDailyMax);
  if (!cap.ok) {
    return fail(429, "daily_cap_reached", {
      "Retry-After": String(cap.retryAfterSec),
    });
  }

  const result = await scSuscribir(parsed.data.pedido, "/api/seguros-caracas/suscribir");
  if (
    (!result.ok && (result.status === 503 || result.status === 400)) ||
    (result.ok && result.status === 400)
  ) {
    refundDailyEmission(cap.day);
  }
  return fromUpstream(result, false);
}

// ─── everything else ───────────────────────────────────────────────────────

export function PUT() {
  return fail(405, "method_not_allowed", { Allow: "GET, POST" });
}
export const DELETE = PUT;
export const PATCH = PUT;
