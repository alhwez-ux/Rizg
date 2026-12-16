import assert from "node:assert/strict";

import { parsePullbackDip, pullbackPriceTone, pullbackReadiness } from "./pullbackDip";
import { nextPullbackSort, orderPullbackRows, pullbackKindLabel } from "./pullbackTableSort";

const parsed = parsePullbackDip({
  data: [
    { symbol: "2222", name: "أرامكو", kind: "sweep", status: "entry", entry: 21.2, stop: 20.39, target1: 22.4, target2: 25, last_price: 22.1 },
    { symbol: "4701", name: "صندوق الخبير للنمو والدخل المتداول", kind: "sweep", status: "entry", entry: 21.2, stop: 20, target1: 23, target2: 25, last_price: 22 },
    { symbol: "1120", name: "صندوق الراجحي", kind: "bos", status: "entry", entry: 21, stop: 20, target1: 23, target2: 25, last_price: 22 },
    { symbol: "1113", name: "صكوك", kind: "support", status: "entry", entry: 10, stop: 9, target1: 12, target2: 14, last_price: 11 },
    { symbol: "1211", name: "معادن", kind: "bos", status: "near", entry: 30, stop: 28, target1: 33, target2: 36, last_price: 29 },
  ],
});

assert.deepEqual(
  parsed.data.map((row) => row.symbol),
  ["2222", "1211"],
);

assert.equal(pullbackPriceTone({ lastPrice: 22.1, entry: 21.2, target1: 23 }), "entry");
assert.equal(pullbackPriceTone({ lastPrice: 23, entry: 21.2, target1: 23 }), "sell");
assert.equal(pullbackPriceTone({ lastPrice: 20, entry: 21.2, target1: 23 }), null);
assert.equal(pullbackReadiness({ lastPrice: 22.1, entry: 21.2, target1: 23 }), "confirmed");
assert.equal(pullbackReadiness({ lastPrice: 21.2, entry: 21.2, target1: 23 }), "confirmed");
assert.equal(pullbackReadiness({ lastPrice: 20, entry: 21.2, target1: 23 }), "waiting");
assert.equal(pullbackReadiness({ lastPrice: 23, entry: 21.2, target1: 23 }), "target");
assert.equal(pullbackKindLabel("sweep"), "سحب سيولة");
assert.equal(pullbackKindLabel("bos"), "كسر هيكل");

const ordered = orderPullbackRows(parsed.data, null).map((row) => row.symbol);
assert.deepEqual(ordered, ["2222", "1211"]);
assert.equal(nextPullbackSort(null, "price").dir, "asc");
assert.equal(nextPullbackSort({ column: "price", dir: "asc" }, "price").dir, "desc");

console.log("pullback dip ok");
