import { test } from "node:test";
import assert from "node:assert/strict";
import {
  consumeDailyEmission,
  refundDailyEmission,
  caracasDayKey,
  msUntilCaracasMidnight,
  __resetDailyEmissions,
} from "./daily-cap";

test("daily cap is anchored on globalThis, allows N emissions, blocks N+1, resets next Caracas day", () => {
  __resetDailyEmissions();
  const gState = (globalThis as Record<symbol, unknown>)[Symbol.for("cabal.dailyEmissionCap")];
  assert.ok(gState && typeof gState === "object");

  const t0 = Date.UTC(2026, 9, 14, 15, 0, 0); // 11:00 Caracas
  for (let i = 0; i < 5; i++) {
    const r = consumeDailyEmission(5, t0 + i);
    assert.ok(r.ok);
    assert.equal(r.day, "2026-10-14");
  }
  const blocked = consumeDailyEmission(5, t0 + 10);
  assert.equal(blocked.ok, false);
  assert.ok(blocked.retryAfterSec > 0);
  const nextDay = Date.UTC(2026, 9, 15, 4, 0, 1); // 00:00:01 Caracas next day
  const rolled = consumeDailyEmission(5, nextDay);
  assert.ok(rolled.ok);
  assert.equal(rolled.day, "2026-10-15");
});

test("refundDailyEmission restores a slot only for matching consumedDay and prevents midnight cross-day race", () => {
  __resetDailyEmissions();
  const t0 = Date.UTC(2026, 9, 14, 15, 0, 0);
  // Refunding before any consumption is a safe no-op.
  refundDailyEmission("2026-10-14", new Date(t0));

  const first = consumeDailyEmission(2, t0);
  assert.equal(first.count, 1);
  const second = consumeDailyEmission(2, t0 + 1);
  assert.equal(second.count, 2);
  assert.equal(consumeDailyEmission(2, t0 + 2).ok, false);

  // Refund one failed submission on the same day → next valid attempt succeeds.
  refundDailyEmission(second.day, new Date(t0 + 3));
  const retried = consumeDailyEmission(2, t0 + 4);
  assert.equal(retried.ok, true);
  assert.equal(retried.count, 2);

  // Midnight race: a request started on 2026-10-14 fails AFTER Caracas midnight (2026-10-15).
  const afterMidnight = new Date(Date.UTC(2026, 9, 15, 4, 0, 2)); // 00:00:02 Caracas 2026-10-15
  // 1) Even before any day-2 traffic, refunding day-1 after midnight does not corrupt state.
  refundDailyEmission(retried.day, afterMidnight);
  // 2) Day-2 consumes slot 1; late refund for day-1 MUST NOT decrement day-2's slot!
  const day2First = consumeDailyEmission(2, afterMidnight.getTime());
  assert.equal(day2First.day, "2026-10-15");
  assert.equal(day2First.count, 1);
  refundDailyEmission(retried.day, new Date(afterMidnight.getTime() + 1000));
  const day2Second = consumeDailyEmission(2, afterMidnight.getTime() + 2000);
  assert.equal(day2Second.count, 2);
});

test("Caracas day boundaries (UTC-4)", () => {
  assert.equal(caracasDayKey(Date.UTC(2026, 9, 15, 3, 59, 59)), "2026-10-14");
  assert.equal(caracasDayKey(Date.UTC(2026, 9, 15, 4, 0, 0)), "2026-10-15");
  assert.equal(msUntilCaracasMidnight(Date.UTC(2026, 9, 15, 3, 0, 0)), 3_600_000);
});
