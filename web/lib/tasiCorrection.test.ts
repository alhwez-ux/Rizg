import assert from "node:assert/strict";

import { anchorIndexLevel } from "./tasiCorrection";

assert.equal(anchorIndexLevel(10240, 10208.54, 10208.54), 10240);
assert.equal(anchorIndexLevel(10000, 10000, 10208.54), 10208.54);
assert.equal(anchorIndexLevel(8000, 10000, 10208.54), null);
assert.equal(anchorIndexLevel(null, 10208.54, 10208.54), null);
