import assert from "node:assert/strict";

import { applyPullbackLivePrice, holdPullbackLevels, parsePullbackDip, pullbackPriceTone, pullbackReadiness } from "./pullbackDip";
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

const fish = {
  symbol: "6050",
  name: "الأسماك",
  sector: "",
  status: "entry" as const,
  kind: "sweep" as const,
  entry: 52.7,
  stop: 51.29,
  target1: 54.45,
  target2: 61.9,
  lastPrice: 52.45,
};
const liveFish = applyPullbackLivePrice(fish, 52.75);
assert.equal(liveFish.lastPrice, 52.75);
assert.equal(liveFish.entry, 52.7);
assert.equal(liveFish.stop, fish.stop);
assert.equal(liveFish.target1, fish.target1);
assert.equal(liveFish.target2, fish.target2);
assert.equal(pullbackReadiness(fish), "waiting");
assert.equal(pullbackReadiness(liveFish), "confirmed");
assert.equal(applyPullbackLivePrice(fish, undefined).lastPrice, 52.45);
assert.equal(applyPullbackLivePrice(fish, 0).lastPrice, 52.45);

const anchored = { ...fish, entry: 52.45, lastPrice: 52.45 };
const opened = holdPullbackLevels(new Map(), [anchored]);
const drifted = { ...fish, entry: 52.6, stop: 51.4, target1: 54.6, target2: 62, lastPrice: 52.6 };
const held = holdPullbackLevels(opened.locks, [drifted]);
assert.equal(held.rows[0].entry, 52.45);
assert.equal(held.rows[0].stop, 51.29);
assert.equal(held.rows[0].target1, 54.45);
assert.equal(held.rows[0].target2, 61.9);
assert.equal(held.rows[0].lastPrice, 52.6);
assert.equal(pullbackReadiness(held.rows[0]), "confirmed");

const stopped = { ...fish, entry: 51.1, stop: 50.2, target1: 53, target2: 56, lastPrice: 51 };
const marked = holdPullbackLevels(held.locks, [stopped]);
assert.equal(marked.rows[0].entry, 52.45);
assert.equal(marked.locks.get("6050")?.invalidated, true);
const replaced = holdPullbackLevels(marked.locks, [stopped]);
assert.equal(replaced.rows[0].entry, 51.1);
assert.equal(replaced.rows[0].stop, 50.2);

const switched = holdPullbackLevels(held.locks, [{ ...fish, kind: "bos", entry: 53, stop: 51, target1: 55, target2: 58, lastPrice: 53.2 }]);
assert.equal(switched.rows[0].entry, 53);
assert.equal(switched.rows[0].kind, "bos");

const ordered = orderPullbackRows(parsed.data, null).map((row) => row.symbol);
assert.deepEqual(ordered, ["2222", "1211"]);
assert.equal(nextPullbackSort(null, "price").dir, "asc");
assert.equal(nextPullbackSort({ column: "price", dir: "asc" }, "price").dir, "desc");

console.log("pullback dip ok");
