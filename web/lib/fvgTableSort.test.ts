import assert from "node:assert/strict";

import type { FvgRow } from "./fvgRadar";
import { nextFvgSort, orderFvgRows } from "./fvgTableSort";

function row(patch: Partial<FvgRow> & Pick<FvgRow, "symbol" | "status">): FvgRow {
  return {
    name: patch.symbol,
    sector: "",
    fvgLow: 10,
    fvgHigh: 11,
    entry: 10.5,
    stop: 9,
    target: 14,
    targetKind: "pool",
    lastPrice: 12,
    ...patch,
  };
}

const mixed = [
  row({ symbol: "2222", name: "أرامكو", status: "watch", entry: null, stop: null, lastPrice: 30, target: 40 }),
  row({ symbol: "1120", name: "الراجحي", status: "entry", lastPrice: 15, target: 14, fvgLow: 8 }),
  row({ symbol: "2010", name: "سابك", status: "entry", lastPrice: 12, target: 14, fvgLow: 9 }),
];

assert.deepEqual(
  orderFvgRows(mixed, null).map((item) => item.symbol),
  ["1120", "2010", "2222"],
);

assert.deepEqual(
  orderFvgRows(mixed, { column: "price", dir: "asc" }).map((item) => item.symbol),
  ["2010", "1120", "2222"],
);

assert.deepEqual(
  orderFvgRows(mixed, { column: "status", dir: "asc" }).map((item) => item.symbol),
  ["1120", "2222", "2010"],
);

assert.deepEqual(
  orderFvgRows(mixed, { column: "zone", dir: "asc" }).map((item) => item.symbol),
  ["1120", "2010", "2222"],
);

const missingEntry = orderFvgRows(
  [row({ symbol: "2010", status: "entry", entry: 11 }), row({ symbol: "1120", status: "watch", entry: null, stop: null })],
  { column: "entry", dir: "asc" },
).map((item) => item.symbol);
assert.deepEqual(missingEntry, ["2010", "1120"]);

assert.deepEqual(nextFvgSort(null, "target"), { column: "target", dir: "asc" });
assert.deepEqual(nextFvgSort({ column: "target", dir: "asc" }, "target"), { column: "target", dir: "desc" });

console.log("fvg table sort ok");
