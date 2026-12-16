import assert from "node:assert/strict";

import { MARKET_LIQUIDITY_LINE, marketLiquidityLabel, parseMarketLiquidity, sumMarketLiquidity } from "./marketLiquidity";

const rows = parseMarketLiquidity({
  data: [
    { symbol: "1120", name: "الراجحي", value_traded: 2_000_000_000 },
    { symbol: "1120", name: "الراجحي", value: 9_000_000_000 },
    { symbol: "2222", name: "أرامكو", value_traded: 1_500_000_000 },
    { symbol: "4701", name: "صندوق الخبير للنمو والدخل المتداول", value_traded: 800_000_000 },
    { symbol: "1113", name: "صكوك", value_traded: 400_000_000 },
    { symbol: "2010", name: "صندوق سابك", value_traded: 300_000_000 },
  ],
});

const total = sumMarketLiquidity(rows, "all");
assert.equal(total, 3_500_000_000);
assert.equal(marketLiquidityLabel(total), "سلبي");
assert.equal(marketLiquidityLabel(MARKET_LIQUIDITY_LINE + 1), "إيجابي");
assert.equal(marketLiquidityLabel(MARKET_LIQUIDITY_LINE), "");
assert.equal(marketLiquidityLabel(0), "");
assert.equal(sumMarketLiquidity(rows, "pure") <= total, true);

console.log("market liquidity ok");
