// ─── Private-link gate for the emission module ──────────────────────────────
// When EMITIR_ACCESS_KEY is set, /emitir and the APIs it uses require either
// `?acceso=<key>` (once, which sets a cookie), POST /api/emitir/acceso, or that
// cookie. The cookie holds an HMAC of the key, never the key itself. Pure module
// (Web Crypto only) so it runs in the proxy and in node:test.

export const ACCESS_COOKIE = "cabal_emitir_acceso";
export const ACCESS_PARAM = "acceso";
export const ACCESS_MAX_AGE_SEC = 30 * 24 * 60 * 60; // 30 days
export const ACCESS_FAIL_LIMIT = 10;
export const ACCESS_FAIL_WINDOW_MS = 15 * 60_000; // 15 minutes

const PROTECTED_PAGES = ["/emitir"];
const PROTECTED_APIS = ["/api/emitir", "/api/consultar-cliente"];
const UNPROTECTED_APIS = ["/api/emitir/acceso"];

const under = (pathname: string, base: string) =>
  pathname === base || pathname.startsWith(base + "/");

export function protectedKind(pathname: string): "page" | "api" | null {
  if (UNPROTECTED_APIS.some((b) => under(pathname, b))) return null;
  if (PROTECTED_PAGES.some((b) => under(pathname, b))) return "page";
  if (PROTECTED_APIS.some((b) => under(pathname, b))) return "api";
  return null;
}

/** Hex HMAC-SHA256(key, "cabal-emitir-access-v1"). */
export async function accessToken(key: string): Promise<string> {
  const enc = new TextEncoder();
  const k = await crypto.subtle.importKey(
    "raw",
    enc.encode(key),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", k, enc.encode("cabal-emitir-access-v1"));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Constant-time equality over fixed-length SHA-256 digests (no length leak). */
export async function safeEqual(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [da, db] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(a)),
    crypto.subtle.digest("SHA-256", enc.encode(b)),
  ]);
  const ba = new Uint8Array(da);
  const bb = new Uint8Array(db);
  let diff = 0;
  for (let i = 0; i < ba.length; i++) diff |= ba[i]! ^ bb[i]!;
  return diff === 0;
}
