import assert from "node:assert/strict";

import { MARKET_LIQUIDITY_LINE, displaySessionLiquidity, formatLiquidityAmount, marketLiquidityLabel, parseMarketLiquidity, publishedSessionTurnover, sumFullSessionLiquidity, sumMarketLiquidity, turnoverFromMarketSummary } from "./marketLiquidity";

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
const noonThursday = new Date("2026-12-24T09:00:00Z");
assert.equal(marketLiquidityLabel(MARKET_LIQUIDITY_LINE * 0.6, noonThursday), "إيجابي");
assert.equal(marketLiquidityLabel(MARKET_LIQUIDITY_LINE * 0.6, new Date("2026-12-24T13:00:00Z")), "سلبي");
assert.equal(sumMarketLiquidity(rows, "pure") <= total, true);

const fuller = parseMarketLiquidity({
  liquidity: [
    { symbol: "1120", name: "الراجحي", session_liquidity: 2_400_000_000, value_traded: 18_000_000 },
    { symbol: "2222", name: "أرامكو", session_liquidity: 1_800_000_000 },
    { symbol: "4701", name: "صندوق الخبير للنمو والدخل المتداول", session_liquidity: 900_000_000 },
    { symbol: "1113", name: "صكوك", session_liquidity: 400_000_000 },
  ],
  data: [
    { symbol: "1120", name: "الراجحي", value_traded: 18_000_000 },
    { symbol: "1211", name: "معادن", value_traded: 250_000_000 },
  ],
});
assert.equal(sumMarketLiquidity(fuller, "all"), 4_450_000_000);
const withBank = parseMarketLiquidity({
  liquidity: [
    { symbol: "1120", name: "الراجحي", session_liquidity: 2_400_000_000 },
    { symbol: "1180", name: "الأهلي", session_liquidity: 1_700_000_000 },
    { symbol: "4701", name: "صندوق الخبير للنمو والدخل المتداول", session_liquidity: 900_000_000 },
  ],
});
assert.equal(sumMarketLiquidity(withBank, "all"), 2_400_000_000);
assert.equal(sumFullSessionLiquidity(withBank), 4_100_000_000);
assert.equal(marketLiquidityLabel(sumFullSessionLiquidity(withBank)), "إيجابي");

const official = 4_118_531_206.77;
const partialBook = {
  session_turnover: official,
  liquidity: [{ symbol: "1120", name: "الراجحي", session_liquidity: 2_900_000_000 }],
};
assert.equal(publishedSessionTurnover(partialBook), official);
assert.equal(displaySessionLiquidity(partialBook), official);
assert.equal(marketLiquidityLabel(displaySessionLiquidity(partialBook)), "إيجابي");
assert.equal(displaySessionLiquidity({ liquidity: [{ symbol: "1120", name: "الراجحي", session_liquidity: 2_900_000_000 }] }), 2_900_000_000);
assert.equal(publishedSessionTurnover({ session_turnover: 0 }), null);
assert.equal(turnoverFromMarketSummary({ value: official, total_volume: 203_560_856 }), official);
assert.equal(turnoverFromMarketSummary({ total_volume: 203_560_856 }), null);
assert.equal(marketLiquidityLabel(official), "إيجابي");

const millions = formatLiquidityAmount(626_770_000);
assert.equal(millions?.amount.includes("626.77"), true);
assert.equal(millions?.unit, "مليون ريال");
assert.equal(formatLiquidityAmount(4_200_000_000)?.unit, "مليار ريال");
assert.equal(formatLiquidityAmount(0), null);

console.log("market liquidity ok");
