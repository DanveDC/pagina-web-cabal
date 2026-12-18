import "server-only";
import { parseScAmbiente } from "@/lib/sc-ambiente";

// ─── Server-side configuration ──────────────────────────────────────────────
// Central, validated access to environment. Never import this from a Client
// Component — `server-only` will make the build fail if you try.

function bool(value: string | undefined, fallback = false): boolean {
  if (value === undefined) return fallback;
  return ["1", "true", "yes", "on"].includes(value.trim().toLowerCase());
}

function int(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

function clampInt(
  value: string | undefined,
  fallback: number,
  min: number,
  max: number
): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(max, Math.max(min, Math.floor(n)));
}

function list(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export const isProd = process.env.NODE_ENV === "production";

/** Origins allowed to call our API routes (CSRF / cross-site abuse defense). */
export const ALLOWED_ORIGINS: string[] = (() => {
  const configured = list(process.env.ALLOWED_ORIGINS);
  if (configured.length > 0) return configured;
  return isProd ? [] : ["http://localhost:3000", "http://127.0.0.1:3000"];
})();

/** True in production when no allowlist is configured (same-origin-only fallback). */
export const ALLOWED_ORIGINS_UNSET = isProd && ALLOWED_ORIGINS.length === 0;

export const security = {
  /**
   * Header the trusted proxy uses to convey the real client IP. Explicitly empty
   * string disables platform-header trust entirely (use when no proxy is in front).
   */
  ipHeader:
    process.env.IP_HEADER === undefined ? "do-connecting-ip" : process.env.IP_HEADER.trim(),
} as const;

export const segurosCaracas = {
  /** Base URL of the Seguros Caracas web service. No default — must be set. */
  baseUrl: (process.env.SC_BASE_URL ?? "").trim().replace(/\/+$/, ""),
  /** Broker credentials — injected server-side, never shipped to the browser. */
  productor: (process.env.SC_PRODUCTOR ?? "").trim(),
  convenio: (process.env.SC_CONVENIO ?? "").trim(),
  /** Shared secret required for sensitive operations (suscribir / consultarCliente). */
  proxyToken: (process.env.SC_PROXY_TOKEN ?? "").trim(),
  /** SC API credentials, sent as x-api-key / x-secret-id on every upstream call. */
  apiKey: (process.env.SC_API_KEY ?? "").trim(),
  secretId: (process.env.SC_SECRET_ID ?? process.env.SC_API_SECRET ?? "").trim(),
  /** cdUsuario for suscribir. Defaults to the productor code until SC specifies it. */
  usuario: (process.env.SC_USUARIO ?? "").trim(),
  /** Target SC environment ("pruebas" | "produccion"). */
  ambiente: parseScAmbiente(process.env.NEXT_PUBLIC_SC_AMBIENTE),
  /** Master switch. When false the proxy returns 503 for every route. */
  enabled: bool(process.env.SC_PROXY_ENABLED, !isProd),
  /** Upstream request timeout. */
  timeoutMs: int(process.env.SC_TIMEOUT_MS, 12_000),
  /** Max upstream response size we will buffer (bytes) — anti memory-exhaustion. */
  maxResponseBytes: int(process.env.SC_MAX_RESPONSE_BYTES, 2_000_000),
} as const;

export const rateLimit = {
  /** Requests allowed per window, per client IP, for catalog (GET) routes. */
  catalogMax: int(process.env.RL_CATALOG_MAX, 60),
  /** Requests allowed per window, per client IP, for sensitive routes. */
  sensitiveMax: int(process.env.RL_SENSITIVE_MAX, 10),
  /** Window length in milliseconds. */
  windowMs: int(process.env.RL_WINDOW_MS, 60_000),
  /** Policy emissions allowed per window, per client IP (stricter than sensitiveMax). */
  emitMax: int(process.env.RL_EMIT_MAX, 3),
  /** Global cap on policy emissions per calendar day (America/Caracas), all IPs combined. */
  emitDailyMax: int(process.env.EMIT_DAILY_MAX, 50),
} as const;

export const turnstile = {
  /** Cloudflare Turnstile secret. Empty = verification disabled. */
  secretKey: (process.env.TURNSTILE_SECRET_KEY ?? "").trim(),
  timeoutMs: clampInt(process.env.TURNSTILE_TIMEOUT_MS, 8_000, 1_000, 15_000),
} as const;

export const intakeSync = {
  /** Post-emission sync to Cabal's internal review queue. Disabled by default. */
  enabled: bool(process.env.INTAKE_SYNC_ENABLED, false),
  /** Explicit opt-in to allow intake sync when SC_AMBIENTE is "pruebas". */
  allowPruebas: bool(process.env.INTAKE_SYNC_ALLOW_PRUEBAS, false),
  /** Target internal review queue URL (must be https:// in production). */
  url: (process.env.INTAKE_SYNC_URL ?? "").trim(),
  /** Shared secret sent as X-Intake-Token. */
  token: (process.env.INTAKE_SYNC_TOKEN ?? "").trim(),
  /** Optional Cloudflare Access service token credentials. */
  cfAccessClientId: (process.env.INTAKE_CF_ACCESS_CLIENT_ID ?? "").trim(),
  cfAccessClientSecret: (process.env.INTAKE_CF_ACCESS_CLIENT_SECRET ?? "").trim(),
  /** Per-attempt timeout in ms (clamped 1000..10000; bounded so 1 retry stays below ingress timeout). */
  timeoutMs: clampInt(process.env.INTAKE_SYNC_TIMEOUT_MS, 8_000, 1_000, 10_000),
  /** Max cédula upload size in bytes (clamped 1 MB..25 MB, default 10 MB). */
  cedulaMaxBytes: clampInt(
    process.env.CEDULA_MAX_BYTES,
    10 * 1024 * 1024,
    1 * 1024 * 1024,
    25 * 1024 * 1024
  ),
} as const;
