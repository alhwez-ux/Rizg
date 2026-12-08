import assert from "node:assert/strict";

import { continuationRead } from "./continuation";
import { anchorIndexLevel, indexAlertState } from "./tasiCorrection";

assert.equal(anchorIndexLevel(10240, 10208.54, 10208.54), 10240);
assert.equal(anchorIndexLevel(10240, 10310.2, 10310.2), 10240);
assert.equal(anchorIndexLevel(10000, 10000, 10208.54), 10208.54);
assert.equal(anchorIndexLevel(8000, 10000, 10208.54), null);
assert.equal(anchorIndexLevel(null, 10208.54, 10208.54), null);
assert.equal(indexAlertState("ending", 10204.3, 10183.56, -0.36), "confirmed");
assert.equal(indexAlertState("ending", 10204.3, 10200, -0.05), "ending");
assert.equal(indexAlertState("ending", 10204.3, 10183.56, 0.2), "ending");
assert.equal(indexAlertState("continue_down", 10204.3, 10183.56, -0.36), "continue_down");

assert.deepEqual(continuationRead({ price: 25, vwap: 24.5, high: 25.2, low: 24.4, change: 0.4 }), {
  kind: "up",
  level: 24.5,
});
assert.deepEqual(continuationRead({ price: 25, vwap: 25.4, high: 25.6, low: 24.8, change: -0.3 }), {
  kind: "down",
  level: 25.4,
});
assert.deepEqual(continuationRead({ price: 25, vwap: 25, high: 25.2, low: 24.8, change: 0.1 }), {
  kind: "range",
  low: 24.8,
  high: 25.2,
});
