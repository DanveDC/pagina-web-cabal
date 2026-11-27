// ─── POST /api/emitir/acceso ─────────────────────────────────────────────────
// Exchanges the private EMITIR_ACCESS_KEY via POST body (never in URL/logs) for
// the httpOnly access cookie. Legacy `?acceso=` links remain supported in proxy.

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  ACCESS_COOKIE,
  ACCESS_FAIL_LIMIT,
  ACCESS_FAIL_WINDOW_MS,
  ACCESS_MAX_AGE_SEC,
  accessToken,
  safeEqual,
} from "@/lib/security/access-gate";
import { isProd } from "@/lib/security/env";
import { isAllowedOrigin } from "@/lib/security/origin";
import { checkRateLimit, clientIp, rateLimit } from "@/lib/security/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
} as const;

const bodySchema = z
  .object({
    clave: z.string().trim().min(1).max(256),
  })
  .strict();

export async function POST(req: NextRequest) {
  if (!isAllowedOrigin(req)) {
    return NextResponse.json(
      { error: "forbidden_origin" },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  const accessKey = (process.env.EMITIR_ACCESS_KEY ?? "").trim();
  if (!accessKey) {
    return NextResponse.json({ ok: true }, { status: 200, headers: NO_STORE_HEADERS });
  }

  const ip = clientIp(req);
  const failKey = `ACCESS:fail:${ip}`;
  const preCheck = checkRateLimit(failKey, ACCESS_FAIL_LIMIT);
  if (!preCheck.ok) {
    return NextResponse.json(
      { error: "rate_limited" },
      {
        status: 429,
        headers: {
          ...NO_STORE_HEADERS,
          "Retry-After": String(preCheck.retryAfterSec),
          "RateLimit-Limit": String(preCheck.limit),
          "RateLimit-Remaining": "0",
        },
      }
    );
  }

  let raw: unknown;
  try {
    const text = await req.text();
    if (text.length > 2_048) {
      return NextResponse.json(
        { error: "payload_too_large" },
        { status: 413, headers: NO_STORE_HEADERS }
      );
    }
    raw = JSON.parse(text);
  } catch {
    return NextResponse.json(
      { error: "invalid_json" },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "invalid_parameters" },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  if (!(await safeEqual(parsed.data.clave, accessKey))) {
    const failed = rateLimit(failKey, ACCESS_FAIL_LIMIT, ACCESS_FAIL_WINDOW_MS);
    if (!failed.ok) {
      return NextResponse.json(
        { error: "rate_limited" },
        {
          status: 429,
          headers: {
            ...NO_STORE_HEADERS,
            "Retry-After": String(failed.retryAfterSec),
            "RateLimit-Limit": String(failed.limit),
            "RateLimit-Remaining": "0",
          },
        }
      );
    }
    return NextResponse.json(
      { error: "invalid_access_key" },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  const expected = await accessToken(accessKey);
  const res = NextResponse.json({ ok: true }, { status: 200, headers: NO_STORE_HEADERS });
  res.cookies.set(ACCESS_COOKIE, expected, {
    httpOnly: true,
    secure: isProd,
    sameSite: "lax",
    path: "/",
    maxAge: ACCESS_MAX_AGE_SEC,
  });
  return res;
}

export function GET() {
  return NextResponse.json(
    { error: "method_not_allowed" },
    { status: 405, headers: { ...NO_STORE_HEADERS, Allow: "POST" } }
  );
}
export const PUT = GET;
export const DELETE = GET;
export const PATCH = GET;
