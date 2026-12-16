import assert from "node:assert/strict";

import type { AmdRow } from "./amdRadar";
import type { BosRow } from "./bosQuality";
import type { FvgRow } from "./fvgRadar";
import {
  RIZG_SWING_REFERENCE,
  buildStrategyRows,
  liquidityKeeps,
  strategyEntryBuy,
  strategyPriceTone,
  swingFramework,
} from "./rizgStrategy";
import { nextStrategySort, orderStrategyRows } from "./rizgStrategyTableSort";

const reference = swingFramework(1.62, 2.72);
assert.equal(reference?.low, RIZG_SWING_REFERENCE.low);
assert.equal(reference?.high, RIZG_SWING_REFERENCE.high);
assert.equal(reference?.range, RIZG_SWING_REFERENCE.range);
assert.equal(reference?.movePct, RIZG_SWING_REFERENCE.movePct);
assert.equal(reference?.fib382, RIZG_SWING_REFERENCE.fib382);
assert.equal(reference?.fib500, RIZG_SWING_REFERENCE.fib500);
assert.equal(reference?.fib618, RIZG_SWING_REFERENCE.fib618);
assert.equal(reference?.ext1272, RIZG_SWING_REFERENCE.ext1272);
assert.equal(reference?.ext1618, RIZG_SWING_REFERENCE.ext1618);

function bos(partial: Partial<BosRow> & Pick<BosRow, "symbol" | "direction" | "sweep" | "bos" | "bosClose" | "lastPrice">): BosRow {
  return {
    name: partial.name ?? partial.symbol,
    sector: "",
    inducement: partial.inducement ?? partial.sweep,
    ...partial,
  };
}

const planned = buildStrategyRows({
  bos: [bos({ symbol: "1325", name: "حديد وطني", direction: "bullish", sweep: 1.62, bos: 2.72, bosClose: 2.5, lastPrice: 2.4 })],
  fvg: [],
  amd: [],
});
assert.equal(planned.length, 1);
assert.equal(planned[0]?.entry, 2.3);
assert.equal(planned[0]?.stop, 1.62);
assert.equal(planned[0]?.target1, 3.02);
assert.equal(planned[0]?.target2, 3.4);
assert.equal(planned[0]?.fib, "38.2%");
assert.equal(planned[0]?.confirm, "سحب + BOS");
assert.equal(planned[0]?.liquidity, "pending");
assert.match(planned[0]?.note ?? "", /بانتظار السيولة/);

const withFvg = buildStrategyRows({
  bos: [bos({ symbol: "1325", name: "حديد وطني", direction: "bullish", sweep: 1.62, bos: 2.72, bosClose: 2.5, lastPrice: 2.4 })],
  fvg: [
    {
      symbol: "1325",
      name: "حديد وطني",
      sector: "",
      status: "entry",
      fvgLow: 2.2,
      fvgHigh: 2.35,
      entry: 2.3,
      stop: 2.1,
      target: 2.72,
      targetKind: "prior_high",
      lastPrice: 2.4,
    } satisfies FvgRow,
  ],
  amd: [],
  liquidity: new Map([["1325", { value: 4_000_000, inflow: null, outflow: null }]]),
});
assert.equal(withFvg.length, 1);
assert.equal(withFvg[0]?.confirm, "سحب + BOS + FVG");
assert.equal(withFvg[0]?.liquidity, "strong");

assert.equal(
  buildStrategyRows({
    bos: [bos({ symbol: "2222", name: "أرامكو", direction: "bearish", sweep: 28, bos: 27, bosClose: 26.5, lastPrice: 26 })],
    fvg: [],
    amd: [],
  }).length,
  0,
);

assert.equal(
  buildStrategyRows({
    bos: [bos({ symbol: "4701", name: "صندوق الخبير للنمو والدخل المتداول", direction: "bullish", sweep: 1.62, bos: 2.72, bosClose: 2.5, lastPrice: 2.4 })],
    fvg: [],
    amd: [],
  }).length,
  0,
);

assert.equal(
  buildStrategyRows({
    bos: [bos({ symbol: "1113", name: "صكوك الراجحي", direction: "bullish", sweep: 1.62, bos: 2.72, bosClose: 2.5, lastPrice: 2.4 })],
    fvg: [],
    amd: [],
  }).length,
  0,
);

assert.equal(liquidityKeeps(undefined), true);
assert.equal(liquidityKeeps({ value: null, inflow: null, outflow: null }), true);
assert.equal(liquidityKeeps({ value: 0, inflow: 0, outflow: 0 }), true);
assert.equal(liquidityKeeps({ value: null, inflow: null, outflow: 80 }), false);
assert.equal(liquidityKeeps({ value: 10, inflow: null, outflow: 80 }), true);

const drained = buildStrategyRows({
  bos: [bos({ symbol: "1325", name: "حديد وطني", direction: "bullish", sweep: 1.62, bos: 2.72, bosClose: 2.5, lastPrice: 2.4 })],
  fvg: [],
  amd: [],
  liquidity: new Map([["1325", { value: null, inflow: null, outflow: 5 }]]),
});
assert.equal(drained.length, 0);

const amdOnly: AmdRow = {
  symbol: "2280",
  name: "المراعي",
  sector: "",
  status: "watch",
  rangeLow: 50,
  rangeHigh: 60,
  sweep: 49,
  bms: 58,
  fvgLow: 54,
  fvgHigh: 55,
  entry: null,
  stop: 48.5,
  target: 62,
  targetKind: "range",
  rr: null,
  lastPrice: 56,
};
const amdRows = buildStrategyRows({ bos: [], fvg: [], amd: [amdOnly] });
assert.equal(amdRows.length, 1);
assert.equal(amdRows[0]?.stop, 49);
assert.equal(amdRows[0]?.confirm, "سحب + AMD");
assert.ok((amdRows[0]?.target2 ?? 0) > (amdRows[0]?.target1 ?? 0));

const entryBuy = strategyEntryBuy({ symbol: "1120", name: "الراجحي", entry: 26.1, target1: 30, stop: 24.5 });
assert.equal(entryBuy?.price, 26.1);
assert.equal(entryBuy?.targetPrice, 30);
assert.equal(entryBuy?.stopPrice, 24.5);
assert.equal(strategyEntryBuy({ symbol: "1120", name: "الراجحي", entry: 0, target1: 30, stop: 24 }), null);

assert.equal(strategyPriceTone({ price: 2.4, entry: 2.3, target1: 3.02 }), "entry");
assert.equal(strategyPriceTone({ price: 3.02, entry: 2.3, target1: 3.02 }), "sell");
assert.equal(strategyPriceTone({ price: 2.1, entry: 2.3, target1: 3.02 }), null);

const ordered = orderStrategyRows(
  [
    { ...planned[0]!, symbol: "2222", price: 2.1 },
    { ...planned[0]!, symbol: "1120", price: 3.1 },
  ],
  null,
);
assert.equal(ordered[0]?.symbol, "1120");
const byEntry = orderStrategyRows(ordered, nextStrategySort(null, "entry"));
assert.equal(byEntry[0]?.entry, 2.3);
const flipped = orderStrategyRows(ordered, nextStrategySort({ column: "entry", dir: "asc" }, "entry"));
assert.equal(flipped[0]?.entry, 2.3);

console.log("rizg strategy ok");
