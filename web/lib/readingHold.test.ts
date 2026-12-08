import assert from "node:assert/strict";

import { holdReading } from "./readingHold";

const first = holdReading(null, "مراقبة");
assert.equal(first.published, "مراقبة");
assert.equal(first.votes, 0);

const pending = holdReading(first, "خروج حذر");
assert.equal(pending.published, "مراقبة");
assert.equal(pending.votes, 1);

const back = holdReading(pending, "مراقبة");
assert.equal(back.published, "مراقبة");
assert.equal(back.votes, 0);

const again = holdReading(back, "خروج حذر");
const confirmed = holdReading(again, "خروج حذر");
assert.equal(confirmed.published, "خروج حذر");
assert.equal(confirmed.votes, 0);

console.log("reading hold ok");
