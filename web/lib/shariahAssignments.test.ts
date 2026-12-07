import assert from "node:assert/strict";

import { statusFromLists } from "./shariahAssignments";

assert.equal(statusFromLists("MIXED", "PURE"), "MIXED");
assert.equal(statusFromLists(null, "PROHIBITED"), "PROHIBITED");
assert.equal(statusFromLists(null, null), null);

console.log("shariah assignments ok");
