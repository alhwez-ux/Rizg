import assert from "node:assert/strict";

import { amdTargetNotice } from "./amdRadar";

const hit = amdTargetNotice({ lastPrice: 21.9, target: 21.8, stop: 19.84 });
assert.equal(hit?.achieved, true);
assert.equal(hit?.stopHit, false);

const pending = amdTargetNotice({ lastPrice: 21.48, target: 21.8, stop: 19.84 });
assert.equal(pending?.achieved, false);
assert.equal(pending?.stopHit, false);
assert.ok(pending != null && Math.abs(pending.remaining - 0.32) < 1e-9);

const stopped = amdTargetNotice({ lastPrice: 19.5, target: 21.8, stop: 19.84 });
assert.equal(stopped?.achieved, false);
assert.equal(stopped?.stopHit, true);

assert.equal(amdTargetNotice({ lastPrice: 21.48, target: null, stop: 19.84 }), null);

console.log("amd target notice ok");
