import assert from "node:assert/strict";

import { huntPriceTone, huntTargetNotice, parseLiquidityHunt } from "./liquidityHunt";

const parsed = parseLiquidityHunt({
  success: true,
  hint: "",
  scanned_at: "",
  data: [
    {
      symbol: "2222",
      name: "أرامكو السعودية",
      status: "entry",
      support: 10,
      sweep: 9.7,
      structure: 10.95,
      entry: 11.05,
      stop: 9.69,
      target: 11.2,
      target_kind: "liquidity",
      target_hit: false,
      stop_hit: false,
      safe_entry: true,
      last_price: 11.1,
    },
    {
      symbol: "1113",
      name: "صكوك الراجحي",
      status: "entry",
      support: 10,
      sweep: 9.7,
      structure: 10.95,
      entry: 11.05,
      stop: 9.69,
      target: 11.2,
      last_price: 11.1,
    },
    {
      symbol: "4701",
      name: "صندوق الخبير للنمو والدخل المتداول",
      status: "entry",
      support: 10,
      sweep: 9.7,
      structure: 10.95,
      entry: 11.05,
      stop: 9.69,
      target: 11.2,
      last_price: 11.1,
    },
    {
      symbol: "1304",
      name: "اليمامة للحديد",
      status: "watch",
      support: 10,
      sweep: 9.7,
      structure: 10.95,
      entry: null,
      stop: 9.69,
      target: 10.95,
      target_kind: "structure",
      safe_entry: true,
      last_price: 10.55,
    },
  ],
});

assert.deepEqual(
  parsed.data.map((row) => row.symbol),
  ["2222", "1304"],
);
assert.equal(parsed.data[0]?.safeEntry, true);
assert.equal(parsed.data[0]?.entry, 11.05);
assert.equal(parsed.data[1]?.entry, null);
assert.equal(parsed.data[1]?.safeEntry, false);

const pending = huntTargetNotice(parsed.data[0]!);
assert.equal(pending?.achieved, false);
assert.ok((pending?.remaining ?? 0) > 0);

const done = huntTargetNotice({ lastPrice: 11.2, target: 11.2, stop: 9.69 });
assert.equal(done?.achieved, true);
assert.equal(done?.tight, false);

const overlayGap = huntTargetNotice({ lastPrice: 8.02, scanPrice: 1.07, target: 1.11, stop: 1.07, support: 1.08, sweep: 1.07, structure: 1.11 });
assert.equal(overlayGap?.achieved, false);

const staleScanHit = huntTargetNotice({ lastPrice: 26.2, scanPrice: 24.12, target: 24.54, stop: 23.34, support: 23.71, sweep: 23.34, structure: 24.55 });
assert.equal(staleScanHit?.achieved, false);

const alignedHit = huntTargetNotice({ lastPrice: 11.3, scanPrice: 11.3, target: 11.2, stop: 9.69, entry: 11.05, targetHit: true });
assert.equal(alignedHit?.achieved, true);

const touching = huntTargetNotice({ lastPrice: 649.5, target: 650.5, stop: 599.49, entry: 650 });
assert.equal(touching?.atEntry, true);
assert.equal(touching?.tight, true);
assert.equal(touching?.achieved, false);

assert.equal(huntPriceTone({ lastPrice: 649.5, target: 650.5, stop: 599.49, entry: 650 }), "entry");
assert.equal(huntPriceTone({ lastPrice: 751.02, target: 751.02, stop: 599.49, entry: 650 }), "sell");

const separated = huntTargetNotice({ lastPrice: 650, target: 751.02, stop: 599.49, entry: 650 });
assert.equal(separated?.atEntry, true);
assert.equal(separated?.tight, false);
assert.ok((separated?.remainingPct ?? 0) > 10);

console.log("liquidity hunt ok");
