import assert from "node:assert/strict";

import type { ExpectedRatioRow } from "./expectedRatios";
import { nextRatioSort, orderExpectedRows } from "./expectedRatiosTableSort";

function row(patch: Partial<ExpectedRatioRow> & Pick<ExpectedRatioRow, "symbol">): ExpectedRatioRow {
  return {
    name: patch.symbol,
    confidence: 80,
    expectedLow: 2,
    expectedHigh: 4,
    expectedLabel: "+2.0% إلى +4.0%",
    triggerPrice: "10.00",
    reason: "",
    closePrice: 9,
    sessionDate: "",
    shariahStatus: null,
    shariahLabel: "",
    origin: "prior_close",
    badge: "مرشح إغلاق سابق",
    reboundBadge: "",
    previousClose: null,
    changePercent: null,
    ...patch,
  };
}

const mixed = [
  row({ symbol: "2222", name: "أرامكو", confidence: 81, expectedLow: 2.4, closePrice: 25.7, triggerPrice: "26.10" }),
  row({ symbol: "1120", name: "الراجحي", confidence: 92, expectedLow: 5.8, closePrice: 65.2, triggerPrice: "66.40", reboundBadge: "ارتداد" }),
  row({ symbol: "4147", name: "سي جي إس", confidence: 58, expectedLow: 2.1, closePrice: 7.11, triggerPrice: "7.18" }),
];

assert.deepEqual(
  orderExpectedRows(mixed, null).map((item) => item.symbol),
  ["2222", "1120", "4147"],
);

assert.deepEqual(
  orderExpectedRows(mixed, { column: "confidence", dir: "desc" }).map((item) => item.symbol),
  ["1120", "2222", "4147"],
);

assert.deepEqual(
  orderExpectedRows(mixed, { column: "gain", dir: "asc" }).map((item) => item.symbol),
  ["4147", "2222", "1120"],
);

assert.deepEqual(
  orderExpectedRows(mixed, { column: "close", dir: "asc" }).map((item) => item.symbol),
  ["4147", "2222", "1120"],
);

assert.deepEqual(
  orderExpectedRows(mixed, { column: "verified", dir: "desc" }, new Set(["4147"])).map((item) => item.symbol),
  ["4147", "2222", "1120"],
);
assert.deepEqual(
  orderExpectedRows(mixed, { column: "verified", dir: "asc" }, new Set(["1120"])).map((item) => item.symbol),
  ["2222", "4147", "1120"],
);

assert.deepEqual(nextRatioSort(null, "gain"), { column: "gain", dir: "asc" });
assert.deepEqual(nextRatioSort({ column: "gain", dir: "asc" }, "gain"), { column: "gain", dir: "desc" });
assert.deepEqual(nextRatioSort({ column: "gain", dir: "desc" }, "name"), { column: "name", dir: "asc" });

console.log("expected ratios table sort ok");
