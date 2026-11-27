# Security overview — Cabal Corretaje web

## Threat model

Public marketing site plus a `/cotizar` quote flow that, when enabled, brokers
requests to the **Seguros Caracas HOGAR web service**. Seguros Caracas authorises
callers by **server-IP allowlist**, so every upstream call must originate from
this server. The browser never talks to Seguros Caracas directly and never
receives the broker credentials.

Assets to protect:

| Asset | Risk |
| --- | --- |
| Broker credentials (`SC_PRODUCTOR`, `SC_CONVENIO`) | Impersonation of the broker; fraudulent policy issuance |
| `POST /suscribir` | **Writes** — issues a real policy |
| `GET /cliente` | Returns PII (name, DOB, sex, civil status) by national ID |
| Server IP reputation | Abuse of our allowlisted IP as an open relay to SC |

## Controls in place

### Network / transport
- HSTS (`max-age=63072000; includeSubDomains; preload`)
- `upgrade-insecure-requests` in the CSP (production)
- TLS terminated by DigitalOcean; app binds `0.0.0.0:3000` inside the container only

### HTTP response headers (`next.config.ts` + `src/proxy.ts`)
- **Content-Security-Policy** — per-request script **nonce** + `strict-dynamic`;
  `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`,
  `frame-ancestors 'none'`. `style-src` keeps `'unsafe-inline'` — the UI is built
  almost entirely with inline `style={{}}` and framer-motion runtime styles, which
  a nonce cannot cover. Scripts do **not** allow `unsafe-inline`.
- `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `Permissions-Policy` denies camera/mic/geo/payment/usb
- `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy: same-origin`
- `X-Powered-By` removed

### API proxy (`src/app/api/seguros-caracas/[...path]/route.ts`)
Defense in depth, in order:
1. **Kill-switch** — `SC_PROXY_ENABLED=false` **or** `SC_BASE_URL` unset → every
   route returns `503` (fails loud; never silently hits a default host).
2. **Allowed-origin check** — the request `Origin`/`Referer` must match
   `ALLOWED_ORIGINS` (or same-origin when unset). **Catalog routes reject
   requests with no `Origin`/`Referer`** (curl/scripts) — no anonymous scraping
   of proposal pricing. Sensitive routes allow a missing origin because the
   bearer token is the real gate there.
3. **Bearer-token gate** — `suscribir` and `cliente` require
   `Authorization: Bearer <SC_PROXY_TOKEN>`. Both sides are SHA-256'd to a fixed
   length and compared with `timingSafeEqual` (no length/content timing leak).
4. **Rate limiting** — per client IP, fixed window. Catalog `60/min`, sensitive
   `10/min` (tunable). Buckets are **namespaced by auth state**
   (`auth` / `anon` / `pub`) so an unauthenticated flood cannot exhaust a
   legitimate caller's quota. Client IP is read **strictly** from `IP_HEADER`
   (default `do-connecting-ip`, taking the rightmost entry) with no fallback to
   unconfigured spoofable headers (`x-forwarded-for`, `x-real-ip`,
   `cf-connecting-ip`). Setting `IP_HEADER=""` returns `"no-ip"` immediately
   (fail-safe single bucket). The bucket map is swept every 15s and hard-capped
   at 50k keys. Returns `429` + `Retry-After`.
5. **Method + segment allowlist** — only single-segment mapped routes
   (`path.length === 1`, case-sensitive, prototype-safe `hasOwnProperty`); `GET`
   for catalog, `POST` only for `suscribir`; everything else `404`/`405`.
6. **Schema validation** — every client-controlled value is parsed with Zod
   (`*.schema.ts`); unexpected keys are rejected (`.strict()`); catalog codes
   are alphanumeric-only; `documentos` is capped at `max(0)` until allowlisted
   document upload is built (preventing blind SSRF).
   The browser runs the **same schemas** (`src/lib/validation/seguros-caracas.ts`)
   plus field-level sanitisation before any request is sent — a known-bad
   request never leaves the client, and the server re-validates regardless.
7. **Server-side credential injection** — `cdProductor` / `cdConvenio` /
   `cdUsuario` are set from env *after* the spread of client data; the client
   cannot supply or override them.
8. **Shared upstream client (`src/lib/api/sc-upstream.ts`)** — internal routes
   (`/api/consultar-cliente`, `/api/emitir/hogar`, `/api/mcp`,
   `/api/seguros-caracas/*`) call Seguros Caracas directly through a single
   hardened server module (no HTTP loopback hops): fixed base URL, percent-encoded
   query, `redirect: "error"`, `AbortController` timeout, JSON content-type check,
   and response-size cap.
9. **Error & log hygiene** — upstream errors log only the query-free path and
   error name (never query strings, raw error objects, or PII); responses carry
   only a short machine code (`{ "error": "upstream_timeout" }`) and
   `Cache-Control: no-store`.

### Supply chain
- `npm audit --omit=dev --audit-level=high` is clean; wired as `npm run audit:ci`.
- Pinned Next.js; Docker base image `node:22-alpine`.

### Container
- Multi-stage build, `output: "standalone"`, runs as non-root `nextjs` user,
  no dev dependencies in the runtime image, `HEALTHCHECK` on `/api/health`.

### Emisión & client-lookup anti-abuse (`/api/emitir/hogar`, `/api/consultar-cliente`)

- **Per-IP limit:** `RL_EMIT_MAX` emissions per `RL_WINDOW_MS` (default 3/min);
  `RL_SENSITIVE_MAX` lookups per `RL_WINDOW_MS` (default 10/min).
- **Global daily cap:** `EMIT_DAILY_MAX` (default 50) per America/Caracas day,
  enforced on both `/api/emitir/hogar` and `/api/mcp` (`suscribir`) only **after**
  service readiness and Zod schema validation pass, with rollback on `400`/`503`
  config/validation failures. Logs `[ALERTA-EMISION]` at 80% and when the cap is
  hit. In-memory: resets on redeploy, single instance.
- **Cloudflare Turnstile:** protects both `POST /api/emitir/hogar`
  (`action: "emitir_hogar"`) and `GET /api/consultar-cliente`
  (`action: "consultar_cliente"`) via `x-turnstile-token`. Verifies `action` and
  `hostname` (from `ALLOWED_ORIGINS` in prod) for real secrets. **Fail-closed in
  production**: if `SC_PROXY_ENABLED=true` and `TURNSTILE_SECRET_KEY` is missing,
  both routes return `503 turnstile_not_configured`.
- **Order (`/api/emitir/hogar`):** service & credentials ready → origin → per-IP
  limit → Turnstile → multipart size cap → JSON + Zod body validation + cédula
  magic-byte validation → daily cap → SC upstream → optional post-emission
  intake sync.
- **Caching:** all responses include `Cache-Control: no-store`.

### Cédula upload validation & post-emission intake sync

- **Mandatory cédula document (`src/lib/security/document-validation.ts`):**
  every `POST /api/emitir/hogar` request requires `multipart/form-data` with
  `payload` (JSON) and `cedula` (`jpg`, `jpeg`, `png`, or `pdf`, max
  `CEDULA_MAX_BYTES` = 10 MB default, clamped 1–25 MB). Both client and server
  inspect binary magic bytes (`FF D8 FF`, `89 50 4E 47 0D 0A 1A 0A`, `%PDF-`)
  and reject mismatched extensions or spoofed MIME types. Filenames are
  sanitized for display/metadata only (never used in filesystem paths) and
  hashed server-side with SHA-256. Both the Zod payload and the document are
  validated **before** consuming the daily emission cap.
- **Post-emission intake sync (`src/lib/api/intake-sync.ts`):** disabled by
  default (`INTAKE_SYNC_ENABLED=false`) and gated on
  `NEXT_PUBLIC_SC_AMBIENTE=produccion` (unless `INTAKE_SYNC_ALLOW_PRUEBAS=true`).
  Runs **only after** Seguros Caracas confirms `cdError: 0` with `poliza`. Sends
  `POST ${INTAKE_SYNC_URL}` as `multipart/form-data` (`metadata` JSON without
  broker secrets + `archivo` binary as `cedula.<ext>`) with headers
  `X-Intake-Token`, `Idempotency-Key: sc-<cdRamo>-<cdSucursal>-<nuPoliza>-<nuRecibo>`,
  and optional `CF-Access-Client-Id` / `CF-Access-Client-Secret`. Enforces
  `https://` in production (rejecting loopback/link-local hosts),
  `redirect: "error"`, `AbortController` timeout (`1000..10000` ms), bounded
  response reading (8 KB), and 1 retry on network/timeout/5xx (no retry on 4xx).
  Strictly fault-tolerant: intake sync failures never hide an emitted SC policy, log only
  `[intake-sync] status=<status|err.name> poliza=<nuPoliza>` (zero PII/tokens),
  and return `{ revision: { estado: "pendiente_reintento" } }`.

### Private link & access gate for `/emitir` (`EMITIR_ACCESS_KEY`)

When set (runtime secret), `src/proxy.ts` gates `/emitir`, `/api/emitir/*`
(except `POST /api/emitir/acceso`) and `/api/consultar-cliente`. Users can
authenticate via `POST /api/emitir/acceso` (form on `/acceso-restringido`) or
legacy `?acceso=<key>` links. Key and cookie comparisons use constant-time
SHA-256 digests (`safeEqual`), failed attempts are rate-limited per IP, and
responses carry `Cache-Control: no-store` and `Referrer-Policy: no-referrer`.
Prefetch requests are not exempt from the proxy. Rotating the key revokes every
issued cookie.

### Demo mode (`NEXT_PUBLIC_SC_DEMO=true`)

`/emitir` uses `src/lib/api/seguros-caracas-demo.ts` (sample data from SC's spec,
no `fetch`) and, instead of emitting, shows the exact `suscribir` body with
`cdProductor`/`cdConvenio`/`cdUsuario` as placeholders. Ignored when
`NEXT_PUBLIC_SC_ENABLED=true`. Server routes are unchanged.

## Known limitations / follow-ups

- **Rate limiter is in-memory** — correct for a single instance. Scaling past one
  instance needs a shared store (Redis/Upstash); the `rateLimit()` interface is
  drop-in compatible. It also assumes a trusted proxy sets `IP_HEADER` /
  `X-Forwarded-For`; if the container is ever exposed with **no** proxy in front,
  set `IP_HEADER=""` (all clients then share one bucket — fail safe).
- **`style-src 'unsafe-inline'`** is a deliberate tradeoff for the inline
  `style={{}}` + framer-motion UI. Tech debt: migrate to CSS modules / hashed
  styles to remove it. `script-src` is nonce-locked with no `unsafe-inline`.
- **No end-user authentication.** The quote flow is intentionally public. The
  sensitive SC operations are gated by the shared `SC_PROXY_TOKEN`, meant for a
  trusted backend/agent caller — not for direct browser use. If the browser must
  call `suscribir`/`cliente` directly, add real user auth + per-user
  authorisation first.
- **CAPTCHA / bot mitigation** not included. Add Turnstile/hCaptcha on the public
  quote submission if abuse appears.
- The public contact/quote forms on the landing page are currently inert
  (front-end only) — no backend, no data stored.

## Reporting

Email `central@cabalasesores.com` with `[SECURITY]` in the subject.
