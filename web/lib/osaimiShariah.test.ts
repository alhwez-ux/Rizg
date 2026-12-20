import assert from "node:assert/strict";

import { osaimiCompliant, osaimiLastUpdated, osaimiReference } from "./osaimiShariah";
import { parseShariahFilter, passesShariahFilter, shariahStatus } from "./shariah";

assert.equal(osaimiLastUpdated(), "2026-10-26");
assert.equal(osaimiReference().version, 1);
assert.equal(osaimiReference().companies.length >= 200, true);
assert.equal(osaimiCompliant("7010"), true);
assert.equal(osaimiCompliant("1120"), false);
assert.equal(osaimiCompliant("2222"), false);
assert.equal(osaimiCompliant("4701"), null);

assert.equal(shariahStatus("7010"), "PURE");
assert.equal(shariahStatus("1120"), "MIXED");
assert.equal(shariahStatus("2222"), "MIXED");
assert.equal(shariahStatus("1010"), "PROHIBITED");
assert.equal(shariahStatus("8260"), "PURE");
assert.equal(parseShariahFilter(null), "pure");
assert.equal(parseShariahFilter("all"), "all");
assert.equal(passesShariahFilter("7010", "pure"), true);
assert.equal(passesShariahFilter("1120", "pure"), false);
assert.equal(passesShariahFilter("1120", "all"), true);
assert.equal(passesShariahFilter("1010", "all"), false);
assert.equal(passesShariahFilter("4701", "all"), false);
assert.equal(passesShariahFilter("4071", "pure"), false);
assert.equal(shariahStatus("4071") === "PURE", false);
assert.equal(passesShariahFilter("1113", "all"), false);
assert.equal(passesShariahFilter("9403", "all"), false);

console.log("osaimi shariah ok");
