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
  /** Safe warning logger for secret/PII-free verification diagnostics. */
  logWarn?: (msg: string) => void;
  /** Delay in ms before retrying a transient network/5xx failure (default 200ms). */
  retryDelayMs?: number;
}

export type TurnstileGateDecision =
  | { mode: "enforce" }
  | { mode: "skip" }
  | { mode: "misconfigured" };

const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const DEFAULT_TIMEOUT_MS = 8_000;
const DEFAULT_RETRY_DELAY_MS = 200;
const MAX_ATTEMPTS = 2;

const SAFE_CODE_RE = /^[a-z0-9_-]{1,48}$/i;
const SAFE_CAUSE_CODE_RE = /^[a-z0-9_]{1,40}$/i;
const SAFE_HOSTNAME_RE = /^[a-z0-9.-]{1,120}$/;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractErrorName(err: unknown): string {
  if (!(err instanceof Error)) return "unknown_error";
  return SAFE_CODE_RE.test(err.name) ? err.name : "Error";
}

function extractCauseCode(err: unknown): string {
  if (!(err instanceof Error)) return "";
  const cause = (err as Error & { cause?: unknown }).cause;
  if (!cause || typeof cause !== "object") return "";
  const code = (cause as { code?: unknown }).code;
  return typeof code === "string" && SAFE_CAUSE_CODE_RE.test(code) ? code : "";
}

function sanitizeErrorCodes(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item === "string" && SAFE_CODE_RE.test(item)) {
      out.push(item);
      if (out.length >= 6) break;
    }
  }
  return out;
}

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
  timeoutOrOpts: number | TurnstileVerifyOptions = DEFAULT_TIMEOUT_MS,
  fetchImplArg?: typeof fetch
): Promise<TurnstileOutcome> {
  const opts: TurnstileVerifyOptions =
    typeof timeoutOrOpts === "number"
      ? { timeoutMs: timeoutOrOpts, fetchImpl: fetchImplArg }
      : timeoutOrOpts;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const fetchImpl = opts.fetchImpl ?? fetchImplArg ?? fetch;
  const logWarn = opts.logWarn ?? ((m: string) => console.warn(m));
  const retryDelayMs = Math.max(0, opts.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS);

  const warn = (msg: string) => {
    try {
      logWarn(msg);
    } catch {
      // Never allow diagnostic logging to interrupt verification.
    }
  };

  const trimmedToken = token?.trim() ?? "";
  if (!trimmedToken || trimmedToken.length > 2048) {
    return { ok: false, reason: "missing_token" };
  }
  const body = new URLSearchParams({ secret: secret.trim(), response: trimmedToken });
  if (remoteIp && remoteIp !== "no-ip") body.set("remoteip", remoteIp);

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    let shouldRetry = false;

    try {
      const res = await fetchImpl(VERIFY_URL, {
        method: "POST",
        body,
        headers: { Accept: "application/json" },
        redirect: "error",
        signal: ctrl.signal,
      });

      if (!res.ok) {
        await res.body?.cancel().catch(() => {});
        warn(`[turnstile] siteverify http=${res.status} attempt=${attempt}`);
        if (res.status >= 500 && attempt < MAX_ATTEMPTS) {
          shouldRetry = true;
        } else {
          return { ok: false, reason: "unavailable" };
        }
      } else {
        const data = (await res.json()) as {
          success?: boolean;
          action?: unknown;
          hostname?: unknown;
          "error-codes"?: unknown;
        };

        if (data.success !== true) {
          const codes = sanitizeErrorCodes(data["error-codes"]);
          warn(`[turnstile] siteverify rejected codes=[${codes.join(",")}]`);
          return { ok: false, reason: "invalid_token" };
        }

        if (!isCloudflareDummySecret(secret)) {
          if (opts.expectedAction !== undefined && data.action !== opts.expectedAction) {
            const actualAction =
              typeof data.action === "string" && SAFE_CODE_RE.test(data.action)
                ? data.action
                : "";
            warn(
              `[turnstile] siteverify action_mismatch expected=${opts.expectedAction} got=${actualAction || "none"}`
            );
            return { ok: false, reason: "invalid_token" };
          }
          if (opts.expectedHostnames && opts.expectedHostnames.length > 0) {
            const allowed = opts.expectedHostnames.map((h) => h.toLowerCase());
            const rawHost = typeof data.hostname === "string" ? data.hostname.toLowerCase() : "";
            if (!rawHost || !allowed.includes(rawHost)) {
              const actualHost = SAFE_HOSTNAME_RE.test(rawHost) ? rawHost : "";
              warn(`[turnstile] siteverify hostname_mismatch got=${actualHost || "none"}`);
              return { ok: false, reason: "invalid_token" };
            }
          }
        }

        return { ok: true };
      }
    } catch (err) {
      const errName = extractErrorName(err);
      const causeCode = extractCauseCode(err);
      warn(
        `[turnstile] siteverify error=${errName}${causeCode ? ` cause=${causeCode}` : ""} attempt=${attempt}`
      );
      if (attempt < MAX_ATTEMPTS) {
        shouldRetry = true;
      } else {
        return { ok: false, reason: "unavailable" };
      }
    } finally {
      clearTimeout(timer);
    }

    if (shouldRetry && retryDelayMs > 0) {
      await sleep(retryDelayMs);
    }
  }

  return { ok: false, reason: "unavailable" };
}
