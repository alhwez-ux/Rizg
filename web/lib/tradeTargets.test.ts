import assert from "node:assert/strict";

import { buildRadarTradePlan, graduatedTargets } from "./tradeTargets";

const plan = graduatedTargets(63.45, 62.82);
assert.deepEqual(plan, { t1: 64.05, t2: 64.7, t3: 65.3 });

const tightResistance = graduatedTargets(100, 98, [100.1, 111]);
assert.deepEqual(tightResistance, { t1: 102, t2: 104, t3: 106 });

const limited = buildRadarTradePlan({ lastPrice: 21.5, atr: 1.2, changePercent: 7.5 });
assert.equal(limited, null);

const wideAtr = buildRadarTradePlan({ lastPrice: 10, atr: 0.9 });
assert.equal(wideAtr?.stop, 9.2);

const withRange = graduatedTargets(100, 98, [101.2, 106]);
assert.equal(withRange?.t1, 101.2);
assert.equal(withRange?.t2, 104);
assert.equal(withRange?.t3, 106);

assert.equal(graduatedTargets(10, 10), null);
assert.equal(graduatedTargets(10, 11), null);

const fromTape = buildRadarTradePlan({ lastPrice: 50, atr: 0.4 });
assert.deepEqual(fromTape, { entry: 50, stop: 49.6, first: 50.4, second: 50.8 });

const pullback = buildRadarTradePlan({ lastPrice: 50, vwap: 49.5, atr: 0.4 });
assert.equal(pullback?.entry, 49.5);
assert.equal(pullback?.stop, 49.1);
assert.ok(pullback != null && pullback.first > pullback.entry && pullback.second > pullback.first);

const quoted = buildRadarTradePlan({
  lastPrice: 24.52,
  suggestedEntry: 24.5,
  stopLoss: 24.1,
  targetPrice: 25.2,
  resistance: 24.9,
});
assert.deepEqual(quoted, { entry: 24.5, stop: 24.1, first: 24.9, second: 25.2 });

const supported = buildRadarTradePlan({ lastPrice: 50, atr: 0.5, support: 49.7 });
assert.equal(supported?.entry, 50);
assert.equal(supported?.stop, 49.44);
assert.ok(supported != null && supported.first > 50 && supported.second > supported.first);

const repaired = buildRadarTradePlan({ lastPrice: 10, suggestedEntry: 10, targetPrice: 9, stopLoss: 11 });
assert.equal(repaired?.entry, 10);
assert.ok(repaired != null && repaired.first > repaired.entry && repaired.entry > repaired.stop);

assert.equal(buildRadarTradePlan(null), null);
assert.equal(buildRadarTradePlan({}), null);
assert.equal(buildRadarTradePlan({ lastPrice: Number.NaN, atr: 1 }), null);
assert.equal(buildRadarTradePlan({ atr: 1, support: 10, resistance: 12 }), null);
assert.equal(buildRadarTradePlan({ lastPrice: 0, vwap: "nope" }), null);

console.log("trade target checks passed");
