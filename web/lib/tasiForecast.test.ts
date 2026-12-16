import assert from "node:assert/strict";

import { MARKET_LIQUIDITY_LINE } from "./marketLiquidity";
import { cautionGauge, nearCycleReference, parseTasiForecast } from "./tasiForecast";

const calm = cautionGauge({
  extension: 0,
  position: 0.4,
  liquidityRatio: 1.2,
  sessionLiquidity: MARKET_LIQUIDITY_LINE + 1,
});
assert.equal(calm.band, "low");
assert.equal(calm.level < 35, true);

const stretched = cautionGauge({
  extension: 1.35,
  position: 0.5,
  liquidityRatio: 1.1,
  sessionLiquidity: MARKET_LIQUIDITY_LINE + 1,
});
assert.equal(stretched.band, "high");
assert.equal(stretched.reasons.includes("تمدد سعري"), true);

const thinBook = cautionGauge({
  extension: 0,
  position: 0.4,
  liquidityRatio: 1.1,
  sessionLiquidity: 700_000_000,
});
assert.equal(thinBook.band, "high");
assert.equal(thinBook.reasons.includes("سيولة دون 4 مليار"), true);

const softInflow = cautionGauge({
  extension: 0,
  position: 0.4,
  liquidityRatio: 0.5,
  sessionLiquidity: null,
});
assert.equal(softInflow.band, "high");
assert.equal(softInflow.reasons.includes("ضعف تدفق السيولة"), true);

const eased = cautionGauge({
  extension: 0.2,
  position: 0.6,
  liquidityRatio: 1,
  sessionLiquidity: 3_900_000_000,
});
assert.notEqual(eased.band, "high");

const parsed = parseTasiForecast({
  direction: "up",
  stance: "opportunity",
  coverage: "decade",
  extension: 0.2,
  position: 0.3,
  liquidity_ratio: 1.1,
  last: 11000,
  support: 9000,
  upside: 12000,
  caution_level: 13000,
});
assert.equal(parsed.direction, "up");
assert.equal(parsed.extension, 0.2);
assert.equal(parsed.cautionLevel, 13000);
assert.equal(parsed.upside, 12000);
assert.equal(parsed.support, 9000);

assert.equal(nearCycleReference(10550, 10400, "above"), 10550);
assert.equal(nearCycleReference(10300, 10400, "above"), null);
assert.equal(nearCycleReference(10280, 10400, "below"), 10280);
assert.equal(nearCycleReference(10600, 10400, "below"), null);
assert.equal(nearCycleReference(null, 10400, "above"), null);

console.log("tasi forecast gauge ok");
