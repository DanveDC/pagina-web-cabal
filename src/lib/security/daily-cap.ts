// Pure module (no server-only import) so it can be unit-tested with node:test.
// ─── Global daily cap (all IPs) ─────────────────────────────────────────────
// Anchored on globalThis via Symbol.for so all Next.js route bundles
// (/api/emitir/hogar, /api/mcp, /api/seguros-caracas/[...path]) share one
// in-process counter. Single instance; resets on redeploy. Day boundaries follow
// America/Caracas (UTC-4, no DST).

const CARACAS_OFFSET_MS = -4 * 60 * 60 * 1000;

export function caracasDayKey(now: number): string {
  return new Date(now + CARACAS_OFFSET_MS).toISOString().slice(0, 10);
}

/** Milliseconds until the next Caracas midnight. */
export function msUntilCaracasMidnight(now: number): number {
  const local = now + CARACAS_OFFSET_MS;
  const nextMidnight = Math.floor(local / 86_400_000) * 86_400_000 + 86_400_000;
  return nextMidnight - local;
}

type DailyState = {
  day: string;
  count: number;
  warned: boolean;
  alerted: boolean;
};

const DAILY_CAP_SYMBOL = Symbol.for("cabal.dailyEmissionCap");

function getDaily(): DailyState {
  const g = globalThis as Record<symbol, DailyState | undefined>;
  let state = g[DAILY_CAP_SYMBOL];
  if (!state) {
    state = { day: "", count: 0, warned: false, alerted: false };
    g[DAILY_CAP_SYMBOL] = state;
  }
  return state;
}

export interface DailyCapResult {
  ok: boolean;
  day: string;
  count: number;
  max: number;
  retryAfterSec: number;
}

/** Consume one emission from today's global budget. */
export function consumeDailyEmission(max: number, now: number = Date.now()): DailyCapResult {
  const daily = getDaily();
  const day = caracasDayKey(now);
  if (daily.day !== day) {
    daily.day = day;
    daily.count = 0;
    daily.warned = false;
    daily.alerted = false;
  }
  const retryAfterSec = Math.max(1, Math.ceil(msUntilCaracasMidnight(now) / 1000));
  if (daily.count >= max) {
    if (!daily.alerted) {
      daily.alerted = true;
      console.error(
        `[ALERTA-EMISION] Tope diario alcanzado (${max}). Emisiones bloqueadas hasta medianoche (Caracas).`
      );
    }
    return { ok: false, day, count: daily.count, max, retryAfterSec };
  }
  daily.count += 1;
  if (!daily.warned && daily.count >= Math.ceil(max * 0.8)) {
    daily.warned = true;
    console.warn(`[ALERTA-EMISION] ${daily.count}/${max} emisiones hoy (80% del tope diario).`);
  }
  return { ok: true, day, count: daily.count, max, retryAfterSec };
}

/**
 * Roll back one emission slot for `consumedDay` (returned by
 * `consumeDailyEmission`) when a request could not be submitted due to a
 * 400/503 configuration or validation error. Only decrements if the active
 * counter and current Caracas day still match `consumedDay` (prevents midnight
 * cross-day under-counting or underflow).
 */
export function refundDailyEmission(
  consumedDay: string,
  now: Date | number = Date.now()
): void {
  const daily = getDaily();
  const ts = now instanceof Date ? now.getTime() : now;
  const currentDay = caracasDayKey(ts);
  if (daily.day === consumedDay && currentDay === consumedDay && daily.count > 0) {
    daily.count -= 1;
    daily.alerted = false;
  }
}

/** Test helper. */
export function __resetDailyEmissions(): void {
  const daily = getDaily();
  daily.day = "";
  daily.count = 0;
  daily.warned = false;
  daily.alerted = false;
}
