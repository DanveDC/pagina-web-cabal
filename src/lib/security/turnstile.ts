// Server-side verification of a Cloudflare Turnstile token. Fail-closed.
// Pure module (no server-only import) so it can be unit-tested with node:test.

export type TurnstileOutcome =
  | { ok: true }
  | { ok: false; reason: "missing_token" | "invalid_token" | "unavailable" };

export interface TurnstileVerifyOptions {
  /** Expected Turnstile widget `action` value (enforced for real secrets). */
  expectedAction?: string;
  /** Allowed hostnames from Cloudflare siteverify `hostname` (enforced for real secrets). */
  expectedHostnames?: string[];
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export type TurnstileGateDecision =
  | { mode: "enforce" }
  | { mode: "skip" }
  | { mode: "misconfigured" };

const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

// Official Cloudflare Turnstile dummy test secrets:
//   1x... always passes, 2x... always fails, 3x... token already spent.
// Cloudflare's dummy test endpoint returns `hostname: "example.com"` and may
// omit `action`, so action/hostname enforcement is skipped ONLY for these keys.
const CLOUDFLARE_DUMMY_SECRETS = new Set([
  "1x0000000000000000000000000000000AA",
  "2x0000000000000000000000000000000AA",
  "3x0000000000000000000000000000000AA",
]);

export function isCloudflareDummySecret(secret: string): boolean {
  return CLOUDFLARE_DUMMY_SECRETS.has(secret.trim());
}

/** Extract unique lowercase hostnames from origin URLs (e.g. ALLOWED_ORIGINS). */
export function hostnamesFromOrigins(origins: string[]): string[] {
  const out: string[] = [];
  for (const origin of origins) {
    try {
      const host = new URL(origin).hostname.toLowerCase();
      if (host && !out.includes(host)) out.push(host);
    } catch {
      // Ignore malformed origin entries.
    }
  }
  return out;
}

/**
 * Resolve allowed hostnames for Turnstile verification in production: prefers
 * `ALLOWED_ORIGINS`, falling back to the validated `Host` header (port stripped)
 * so hostname binding is never silently skipped if `ALLOWED_ORIGINS` is unset.
 */
export function resolveExpectedHostnames(
  origins: string[],
  hostHeader: string | null
): string[] {
  const fromOrigins = hostnamesFromOrigins(origins);
  if (fromOrigins.length > 0) return fromOrigins;
  const raw = (hostHeader ?? "").trim();
  if (!raw) return [];
  try {
    const parsed = new URL(`https://${raw}`).hostname.toLowerCase();
    return parsed ? [parsed] : [];
  } catch {
    return [];
  }
}

/**
 * Decides whether Turnstile must be enforced, bypassed (local dev only), or
 * fail closed with 503 when live SC proxy is enabled in production without a
 * real Turnstile secret.
 *
 * In live production (`isProd && scProxyEnabled && scAmbiente === "produccion"`),
 * Cloudflare dummy test secrets are also rejected as `misconfigured` so an
 * always-pass test key can never accidentally disable anti-bot protection.
 */
export function turnstileGateMode(opts: {
  isProd: boolean;
  scProxyEnabled: boolean;
  secretKey: string;
  scAmbiente?: "pruebas" | "produccion";
}): TurnstileGateDecision {
  const secret = opts.secretKey.trim();
  if (!secret) {
    if (opts.isProd && opts.scProxyEnabled) return { mode: "misconfigured" };
    return { mode: "skip" };
  }
  if (
    opts.isProd &&
    opts.scProxyEnabled &&
    opts.scAmbiente === "produccion" &&
    isCloudflareDummySecret(secret)
  ) {
    return { mode: "misconfigured" };
  }
  return { mode: "enforce" };
}

export async function verifyTurnstile(
  token: string | null,
  remoteIp: string,
  secret: string,
  timeoutOrOpts: number | TurnstileVerifyOptions = 5_000,
  fetchImplArg?: typeof fetch
): Promise<TurnstileOutcome> {
  const opts: TurnstileVerifyOptions =
    typeof timeoutOrOpts === "number"
      ? { timeoutMs: timeoutOrOpts, fetchImpl: fetchImplArg }
      : timeoutOrOpts;
  const timeoutMs = opts.timeoutMs ?? 5_000;
  const fetchImpl = opts.fetchImpl ?? fetchImplArg ?? fetch;

  const trimmedToken = token?.trim() ?? "";
  if (!trimmedToken || trimmedToken.length > 2048) {
    return { ok: false, reason: "missing_token" };
  }
  const body = new URLSearchParams({ secret: secret.trim(), response: trimmedToken });
  if (remoteIp && remoteIp !== "no-ip") body.set("remoteip", remoteIp);

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(VERIFY_URL, { method: "POST", body, signal: ctrl.signal });
    if (!res.ok) return { ok: false, reason: "unavailable" };
    const data = (await res.json()) as {
      success?: boolean;
      action?: string;
      hostname?: string;
    };
    if (data.success !== true) return { ok: false, reason: "invalid_token" };

    if (!isCloudflareDummySecret(secret)) {
      if (opts.expectedAction !== undefined && data.action !== opts.expectedAction) {
        return { ok: false, reason: "invalid_token" };
      }
      if (opts.expectedHostnames && opts.expectedHostnames.length > 0) {
        const allowed = opts.expectedHostnames.map((h) => h.toLowerCase());
        const actual = typeof data.hostname === "string" ? data.hostname.toLowerCase() : "";
        if (!actual || !allowed.includes(actual)) {
          return { ok: false, reason: "invalid_token" };
        }
      }
    }

    return { ok: true };
  } catch {
    return { ok: false, reason: "unavailable" };
  } finally {
    clearTimeout(timer);
  }
}
