import "server-only";
import { security } from "./env";
import { resolveClientIp } from "./client-ip";

export { rateLimit, checkRateLimit, type RateLimitResult } from "./rate-limit-core";

/**
 * Client IP for rate-limit keying.
 *
 * Reads strictly from the configured trusted proxy header (`IP_HEADER`, default
 * `do-connecting-ip`). Never falls back to unconfigured spoofable headers.
 * If `IP_HEADER=""`, returns `"no-ip"` immediately (fail-safe single bucket).
 */
export function clientIp(req: Request): string {
  return resolveClientIp(req.headers, security.ipHeader);
}
