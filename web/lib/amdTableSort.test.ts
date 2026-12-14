import assert from "node:assert/strict";

import type { AmdRow } from "./amdRadar";
import { nextAmdSort, orderAmdRows } from "./amdTableSort";

function row(patch: Partial<AmdRow> & Pick<AmdRow, "symbol" | "status">): AmdRow {
  return {
    name: patch.symbol,
    sector: "",
    rangeLow: 10,
    rangeHigh: 12,
    sweep: 9,
    bms: 12,
    fvgLow: 11,
    fvgHigh: 12,
    entry: 11.5,
    stop: 9,
    target: 14,
    targetKind: "liquidity",
    rr: 2,
    lastPrice: 12,
    ...patch,
  };
}

const mixed = [
  row({ symbol: "2222", name: "أرامكو", status: "watch", entry: null, lastPrice: 30, target: 40, rangeLow: 20 }),
  row({ symbol: "1120", name: "الراجحي", status: "entry", lastPrice: 15, target: 14, rangeLow: 8 }),
  row({ symbol: "2010", name: "سابك", status: "entry", lastPrice: 12, target: 14, rangeLow: 9 }),
];

assert.deepEqual(
  orderAmdRows(mixed, null).map((item) => item.symbol),
  ["1120", "2010", "2222"],
);

assert.deepEqual(
  orderAmdRows(mixed, { column: "price", dir: "asc" }).map((item) => item.symbol),
  ["2010", "1120", "2222"],
);

assert.deepEqual(
  orderAmdRows(mixed, { column: "phase", dir: "asc" }).map((item) => item.symbol),
  ["1120", "2010", "2222"],
);

assert.deepEqual(
  orderAmdRows(mixed, { column: "status", dir: "asc" }).map((item) => item.symbol),
  ["1120", "2222", "2010"],
);

assert.deepEqual(
  orderAmdRows(mixed, { column: "range", dir: "desc" }).map((item) => item.symbol),
  ["2222", "2010", "1120"],
);

assert.deepEqual(nextAmdSort(null, "target"), { column: "target", dir: "asc" });
assert.deepEqual(nextAmdSort({ column: "target", dir: "asc" }, "target"), { column: "target", dir: "desc" });
assert.deepEqual(nextAmdSort({ column: "target", dir: "desc" }, "sweep"), { column: "sweep", dir: "asc" });

console.log("amd table sort ok");
