import assert from "node:assert/strict";

import { fvgTargetNotice } from "./fvgRadar";

const hit = fvgTargetNotice({ lastPrice: 58.7, target: 58.7, stop: 55 });
assert.equal(hit?.achieved, true);
assert.equal(hit?.stopHit, false);
assert.equal(hit?.remaining, 0);

const above = fvgTargetNotice({ lastPrice: 59.2, target: 58.7, stop: 55 });
assert.equal(above?.achieved, true);
assert.equal(above?.stopHit, false);

const pending = fvgTargetNotice({ lastPrice: 58.1, target: 58.7, stop: 55 });
assert.equal(pending?.achieved, false);
assert.equal(pending?.stopHit, false);
assert.ok(pending != null && Math.abs(pending.remaining - 0.6) < 1e-9);
assert.ok(pending != null && Math.abs(pending.remainingPct - (0.6 / 58.1) * 100) < 1e-9);

const stopped = fvgTargetNotice({ lastPrice: 54.4, target: 58.7, stop: 55 });
assert.equal(stopped?.achieved, false);
assert.equal(stopped?.stopHit, true);
assert.ok(stopped != null && stopped.remaining > 0);

const noStop = fvgTargetNotice({ lastPrice: 58.1, target: 58.7, stop: null });
assert.equal(noStop?.stopHit, false);

assert.equal(fvgTargetNotice({ lastPrice: 58.1, target: null, stop: 55 }), null);

console.log("fvg target notice ok");
