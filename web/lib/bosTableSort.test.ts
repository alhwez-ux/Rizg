import assert from "node:assert/strict";

import type { BosRow } from "./bosQuality";
import { nextBosSort, orderBosRows } from "./bosTableSort";

function row(patch: Partial<BosRow> & Pick<BosRow, "symbol" | "direction">): BosRow {
  return {
    name: patch.symbol,
    sector: "",
    inducement: 10,
    sweep: 9,
    bos: 11,
    bosClose: 12,
    lastPrice: 12,
    ...patch,
  };
}

const mixed = [
  row({ symbol: "2222", name: "أرامكو", direction: "bearish", lastPrice: 30, bosClose: 28 }),
  row({ symbol: "1120", name: "الراجحي", direction: "bullish", lastPrice: 60, bosClose: 61 }),
  row({ symbol: "2010", name: "سابك", direction: "bullish", lastPrice: 60, bosClose: 55 }),
];

const resting = orderBosRows(mixed, null).map((item) => item.symbol);
assert.deepEqual(resting, ["1120", "2010", "2222"]);

const byPrice = orderBosRows(mixed, { column: "price", dir: "asc" }).map((item) => item.symbol);
assert.deepEqual(byPrice, ["2222", "1120", "2010"]);

const byPriceDesc = orderBosRows(mixed, { column: "price", dir: "desc" }).map((item) => item.symbol);
assert.deepEqual(byPriceDesc, ["1120", "2010", "2222"]);

const byName = orderBosRows(mixed, { column: "name", dir: "asc" }).map((item) => item.name);
assert.deepEqual(byName, ["أرامكو", "الراجحي", "سابك"]);

const byDirection = orderBosRows(mixed, { column: "direction", dir: "asc" }).map((item) => item.direction);
assert.deepEqual(byDirection, ["bullish", "bullish", "bearish"]);

const bySymbol = orderBosRows(mixed, { column: "symbol", dir: "desc" }).map((item) => item.symbol);
assert.deepEqual(bySymbol, ["2222", "2010", "1120"]);

const byTarget = orderBosRows(
  [
    row({ symbol: "2010", direction: "bullish", sweep: 9, bos: 11, bosClose: 12 }),
    row({ symbol: "1120", direction: "bullish", sweep: 8, bos: 11, bosClose: 12 }),
    row({ symbol: "2222", direction: "bearish", sweep: 9, bos: 11, bosClose: 12 }),
  ],
  { column: "target1", dir: "asc" },
).map((item) => item.symbol);
assert.deepEqual(byTarget, ["2010", "1120", "2222"]);

const byTargetDesc = orderBosRows(
  [
    row({ symbol: "2010", direction: "bullish", sweep: 9, bos: 11, bosClose: 12 }),
    row({ symbol: "1120", direction: "bullish", sweep: 8, bos: 11, bosClose: 12 }),
    row({ symbol: "2222", direction: "bearish", sweep: 9, bos: 11, bosClose: 12 }),
  ],
  { column: "target1", dir: "desc" },
).map((item) => item.symbol);
assert.deepEqual(byTargetDesc, ["1120", "2010", "2222"]);

assert.deepEqual(nextBosSort(null, "price"), { column: "price", dir: "asc" });
assert.deepEqual(nextBosSort({ column: "price", dir: "asc" }, "price"), { column: "price", dir: "desc" });
assert.deepEqual(nextBosSort({ column: "price", dir: "desc" }, "price"), { column: "price", dir: "asc" });
assert.deepEqual(nextBosSort({ column: "price", dir: "desc" }, "name"), { column: "name", dir: "asc" });

console.log("bos table sort ok");
