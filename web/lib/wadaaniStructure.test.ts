import assert from "node:assert/strict";

import {
  INDEX_EXTENSION,
  INDEX_RESISTANCE,
  INDEX_SUPPORT,
  chartSwing,
  fibonacciLevels,
  indexChartSwing,
  indexRetestPressure,
  indexSwingScenario,
  nearFirstTarget,
  nearInvalidation,
  rsi,
  zigzagAnchors,
} from "./wadaaniStructure";

const rejection = indexSwingScenario(INDEX_RESISTANCE);
assert.equal(rejection?.kind, "rejection");

const breakout = indexSwingScenario(INDEX_RESISTANCE * 1.002);
assert.equal(breakout?.kind, "breakout");

const hold = indexSwingScenario(9800);
assert.equal(hold?.kind, "hold");

const retest = indexSwingScenario(INDEX_SUPPORT + 10);
assert.equal(retest?.kind, "retest");
assert.equal(indexRetestPressure(INDEX_SUPPORT + 10), true);
assert.equal(indexRetestPressure(9800), false);

const broken = indexSwingScenario(INDEX_SUPPORT - 40);
assert.equal(broken?.kind, "breakdown");
assert.match(broken?.note ?? "", /9090/);

const extended = indexSwingScenario(INDEX_EXTENSION - 5);
assert.equal(extended?.kind, "extension");
assert.equal(indexSwingScenario(null), null);

const swing = indexChartSwing();
assert.equal(swing.high, 10342.06);
assert.equal(swing.low, 9367.91);
const fib = fibonacciLevels(swing);
assert.equal(fib.find((level) => level.ratio === 0.5)?.price, 9854.99);
assert.ok((fib.find((level) => level.ratio === 1.272)?.price ?? 0) < INDEX_SUPPORT);

const anchors = zigzagAnchors([10, 10.1, 10.4, 12, 11.5, 9, 9.2, 11], 0.03);
assert.ok(anchors);
assert.ok((anchors?.high ?? 0) > (anchors?.low ?? 0));

const session = chartSwing("session", [10, 11, 12], { high: 8, low: 7 });
assert.deepEqual(session, { high: 8, low: 7 });
assert.deepEqual(chartSwing("session", [10, 11], { high: 8, low: 8 }), zigzagAnchors([10, 11], 0.012));

const flat = Array.from({ length: 20 }, () => 10);
const rising = flat.map((price, index) => price + index * 0.4);
const momentum = rsi(rising);
assert.ok(momentum != null && momentum > 50);
assert.equal(rsi([1, 2, 3]), null);

assert.equal(nearInvalidation(100.4, 100), true);
assert.equal(nearInvalidation(102, 100), false);
assert.equal(nearInvalidation(99, 100), true);
assert.equal(indexSwingScenario(INDEX_SUPPORT - 5)?.kind, "retest");

const upLeg = fibonacciLevels({ high: 12, low: 10, up: true });
assert.equal(upLeg.find((level) => level.ratio === 0.236)?.price, 11.53);
assert.equal(upLeg.find((level) => level.ratio === 1.272)?.price, 12.54);
assert.equal(zigzagAnchors([10, 10.5, 11, 11.5, 12], 0.03)?.up, true);
assert.equal(nearFirstTarget(99.2, 100), true);
assert.equal(nearFirstTarget(98, 100), false);
assert.equal(nearFirstTarget(100, 100), false);

console.log("wadaani structure ok");
