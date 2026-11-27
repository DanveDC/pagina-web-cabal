// Pure module (no server-only import) so it runs in proxy, route handlers, and node:test.

/**
 * Extract the client IP strictly from the configured trusted proxy header.
 *
 * - If `ipHeader` is explicitly empty (""), returns "no-ip" immediately
 *   (fail-safe when no trusted proxy is in front: all callers share one bucket).
 * - When `ipHeader` is configured (e.g. "do-connecting-ip"), reads ONLY that
 *   header and returns its rightmost non-empty comma-separated entry, or
 *   "no-ip" if absent. Never falls back to unconfigured spoofable headers
 *   (`x-forwarded-for`, `x-real-ip`, `cf-connecting-ip`).
 */
export function resolveClientIp(headers: Headers, ipHeader: string | undefined): string {
  const name = ipHeader === undefined ? "do-connecting-ip" : ipHeader.trim();
  if (!name) return "no-ip";

  const raw = headers.get(name);
  if (!raw) return "no-ip";

  const parts = raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1]! : "no-ip";
}
