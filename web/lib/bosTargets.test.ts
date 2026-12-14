import assert from "node:assert/strict";

import { bosTargets } from "./bosTargets";

const bullish = bosTargets({ direction: "bullish", sweep: 9, bos: 11, bosClose: 12 });
assert.deepEqual(bullish, { target1: 15, target2: 18 });

const bearish = bosTargets({ direction: "bearish", sweep: 14, bos: 11, bosClose: 10 });
assert.deepEqual(bearish, { target1: 6, target2: 2 });

assert.equal(bosTargets({ direction: "bullish", sweep: 12, bos: 11, bosClose: 10 }), null);

console.log("bos targets ok");
