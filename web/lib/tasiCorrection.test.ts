import assert from "node:assert/strict";

import { continuationRead } from "./continuation";
import { anchorIndexLevel } from "./tasiCorrection";

assert.equal(anchorIndexLevel(10240, 10208.54, 10208.54), 10240);
assert.equal(anchorIndexLevel(10240, 10310.2, 10310.2), 10240);
assert.equal(anchorIndexLevel(10000, 10000, 10208.54), 10208.54);
assert.equal(anchorIndexLevel(8000, 10000, 10208.54), null);
assert.equal(anchorIndexLevel(null, 10208.54, 10208.54), null);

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
