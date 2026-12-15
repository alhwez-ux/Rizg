import assert from "node:assert/strict";

import type { ReversalRow } from "./reversalRadar";
import { reversalIsComplete, reversalProgress } from "./reversalRadar";
import { nextReversalSort, orderReversalRows } from "./reversalRadarTableSort";

function row(patch: Partial<ReversalRow> & Pick<ReversalRow, "symbol">): ReversalRow {
  return {
    name: patch.symbol,
    sector: "",
    timeframe: "daily",
    lastPrice: 10,
    ema200: 9,
    rsi: 40,
    lower: 8,
    middle: 10,
    upper: 12,
    entryReady: false,
    exitReady: false,
    partialReady: false,
    stop: 7.5,
    breakeven: null,
    stopHit: false,
    liquidity: "thin",
    entryChecks: [
      { id: "ema", label: "فوق المتوسط", met: true },
      { id: "lower", label: "الحد السفلي", met: false },
    ],
    exitChecks: [{ id: "upper", label: "الحد العلوي", met: false }],
    partialLabel: "",
    ...patch,
  };
}

const wide = row({
  symbol: "4337",
  name: "العزيزية",
  rsi: 32,
  lastPrice: 8.4,
  entryChecks: [
    { id: "ema", label: "فوق المتوسط", met: true },
    { id: "lower", label: "الحد السفلي", met: true },
    { id: "rsi", label: "آر إس آي", met: true },
    { id: "reclaim", label: "استعادة", met: false },
  ],
  exitChecks: [{ id: "upper", label: "الحد العلوي", met: false }],
});
const ready = row({
  symbol: "1120",
  name: "الراجحي",
  entryReady: true,
  liquidity: "confirmed",
  lastPrice: 60,
  entryChecks: [
    { id: "ema", label: "فوق المتوسط", met: true },
    { id: "lower", label: "الحد السفلي", met: true },
  ],
});
const quiet = row({ symbol: "2280", name: "المراعي", rsi: 55, lastPrice: 40 });

assert.equal(reversalIsComplete(ready), true);
assert.equal(reversalIsComplete(wide), false);
assert.deepEqual(reversalProgress(wide), { met: 3, total: 5 });

assert.deepEqual(
  orderReversalRows([quiet, wide, ready], null).map((item) => item.symbol),
  ["4337", "1120", "2280"],
);
assert.deepEqual(
  orderReversalRows([quiet, wide], null).map((item) => item.symbol),
  ["4337", "2280"],
);
assert.deepEqual(
  orderReversalRows([wide, quiet], { column: "rsi", dir: "asc" }).map((item) => item.symbol),
  ["4337", "2280"],
);
assert.deepEqual(nextReversalSort(null, "price"), { column: "price", dir: "asc" });
assert.deepEqual(nextReversalSort({ column: "price", dir: "asc" }, "price"), { column: "price", dir: "desc" });

console.log("reversal table sort ok");
