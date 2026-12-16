import assert from "node:assert/strict";

import type { HuntRow } from "./liquidityHunt";
import { nextHuntSort, orderHuntRows } from "./liquidityHuntTableSort";

function row(patch: Partial<HuntRow> & Pick<HuntRow, "symbol" | "status">): HuntRow {
  return {
    name: patch.symbol,
    sector: "",
    support: 10,
    sweep: 9.5,
    structure: 11,
    entry: patch.status === "entry" ? 11 : null,
    stop: 9.4,
    target: 12,
    targetKind: "liquidity",
    targetHit: false,
    stopHit: false,
    safeEntry: false,
    lastPrice: 11.2,
    ...patch,
  };
}

const rows = [
  row({ symbol: "2222", name: "أرامكو", status: "watch", entry: null, lastPrice: 9 }),
  row({ symbol: "1120", name: "الراجحي", status: "entry", lastPrice: 20, entry: 15 }),
  row({ symbol: "4147", name: "سي جي إس", status: "entry", lastPrice: 8, entry: 7 }),
];

const plain = orderHuntRows(rows, null);
assert.deepEqual(plain.map((item) => item.symbol), ["1120", "4147", "2222"]);

const byPrice = orderHuntRows(rows, nextHuntSort(null, "price"));
assert.deepEqual(byPrice.map((item) => item.symbol), ["4147", "2222", "1120"]);
assert.deepEqual(orderHuntRows(rows, nextHuntSort({ column: "price", dir: "asc" }, "price")).map((item) => item.symbol), ["1120", "2222", "4147"]);

const byEntry = orderHuntRows(rows, { column: "entry", dir: "asc" });
assert.equal(byEntry[0]?.symbol, "4147");
assert.equal(byEntry[byEntry.length - 1]?.symbol, "2222");

console.log("liquidity hunt sort ok");
