import assert from "node:assert/strict";

import { overlayTickOnReport, type LiveRadarReport } from "./liveRadar";
import { buildStockDossier, liquidityScore, resolveTapePath, sessionPath, valuationStance } from "./stockDossier";
import type { LiquidityTick } from "./liquidity";

const rajhi = buildStockDossier("1120", 100, {
  quote_mode: "live",
  buy_ratio: 0.8,
  volume_ratio: 2,
  block_trades: 3,
});

assert.equal(rajhi.shariah, "MIXED");
assert.equal(buildStockDossier("7010", 40, null).shariah, "PURE");
assert.equal(rajhi.peRatio, 15.56);
assert.equal(rajhi.dividendYieldPct, 1.65);
assert.equal(rajhi.debtToMarket, 0.04);
assert.equal(rajhi.fairValue, 62.85);
assert.equal(valuationStance(100, rajhi.fairValue), "over");
assert.equal(valuationStance(60, buildStockDossier("1120", 60, null).fairValue), "attractive");
assert.ok((buildStockDossier("2010", 49.5, null).healthScore ?? 100) < (buildStockDossier("1120", 65.2, null).healthScore ?? 0));
assert.equal(rajhi.healthScore, 71.2);
assert.equal(rajhi.liquidityScore, 72.5);

const waiting = buildStockDossier("1120", null, {
  quote_mode: "last_close",
  buy_ratio: 0.9,
  volume_ratio: 4,
  block_trades: 5,
});
assert.equal(waiting.fairValue, 62.85);
assert.equal(waiting.liquidityScore, null);

assert.equal(buildStockDossier("1010", 40, null).shariah, "PROHIBITED");
assert.equal(liquidityScore({ quote_mode: "live", buy_ratio: 0.9, volume_ratio: 8, block_trades: 0 }), 75.5);

const report = {
  symbol: "4263",
  signal: "neutral",
  entry: false,
  exit: false,
  trap: null,
  flow_verified: false,
  score: 0,
  net_flow: 10,
  inflow: 10,
  outflow: 0,
  buy_volume: 1,
  sell_volume: 1,
  buy_ratio: 0.99,
  sell_ratio: 0.01,
  last_price: 9,
  vwap: null,
  atr: null,
  suggested_entry: null,
  suggested_exit: null,
  target_price: null,
  stop_loss: null,
  change_percent: 4,
  trade_count: 1,
  reasons: [],
  quote_mode: "last_close",
} satisfies LiveRadarReport;

const tick = {
  type: "tick",
  symbol: "4263",
  netFlow: 250_000,
  inflow: 250_000,
  outflow: 0,
  buyVolume: 300,
  sellVolume: 100,
  lastPrice: 18.42,
  lastSide: "BUY",
  tick: null,
  side: "BUY",
  price: 18.42,
  volume: 400,
  moneyFlow: null,
  tradeCount: 4,
  timestamp: null,
  recommendation: null,
} satisfies LiquidityTick;

const overlaid = overlayTickOnReport(report, tick);
assert.equal(overlaid.last_price, 18.42);
assert.equal(overlaid.quote_mode, "live");
assert.equal(overlaid.buy_ratio, 0.75);
assert.equal(overlaid.sell_ratio, 0.25);
assert.equal(overlayTickOnReport(report, null).last_price, 9);
assert.equal(overlayTickOnReport(report, null).quote_mode, "last_close");
assert.equal(overlayTickOnReport(report, null).net_flow, 10);

assert.equal(valuationStance(106, 100), "over");
assert.equal(valuationStance(100, 100), "attractive");
assert.equal(valuationStance(97, 100), "attractive");
assert.equal(valuationStance(90, 100), "attractive");
assert.equal(valuationStance(104, 100), "near");
assert.equal(valuationStance(null, 100), "pending");
assert.equal(sessionPath(100, 100), "up");
assert.equal(sessionPath(101, 100), "up");
assert.equal(sessionPath(99, 100), "down");
assert.equal(sessionPath(null, 100), "unknown");
assert.equal(sessionPath(100, null), "unknown");
assert.equal(resolveTapePath({ quoteMode: "live", phase: "open", price: 105, vwap: 100 }).mode, "live");
assert.equal(resolveTapePath({ quoteMode: "live", phase: "open", price: 105, vwap: 100 }).path, "up");
const closed = resolveTapePath({ quoteMode: "last_close", phase: "closed", price: 173, vwap: null, high: 174.7, low: 168.1 });
assert.equal(closed.mode, "post");
assert.equal(closed.price, 173);
assert.equal(closed.anchor, 171.4);
assert.equal(closed.anchorSource, "range");
assert.equal(closed.path, "up");
const closeOnly = resolveTapePath({ quoteMode: "last_close", phase: "preopen", price: 173, vwap: null });
assert.equal(closeOnly.anchor, 173);
assert.equal(closeOnly.anchorSource, "close");
assert.equal(closeOnly.path, "unknown");
const liveMissing = resolveTapePath({ quoteMode: "live", phase: "open", price: 105, vwap: null, high: 110, low: 100 });
assert.equal(liveMissing.anchor, null);
assert.equal(liveMissing.anchorSource, null);
assert.equal(liveMissing.path, "unknown");
const aboveVwap = resolveTapePath({ quoteMode: "last_close", phase: "closed", price: 173, vwap: 170.5, high: 174.7, low: 168.1 });
assert.equal(aboveVwap.path, "up");
assert.equal(aboveVwap.anchor, 170.5);
assert.equal(aboveVwap.anchorSource, "vwap");
const belowVwap = resolveTapePath({ quoteMode: "last_close", phase: "closed", price: 169, vwap: 170.5 });
assert.equal(belowVwap.path, "down");
assert.equal(belowVwap.anchorSource, "vwap");

const filled = buildStockDossier("9999", 50, null, { peRatio: 10, dividendYieldPct: 1.5, settled: true });
assert.equal(filled.peRatio, 10);
assert.equal(filled.dividendYieldPct, 1.5);
assert.equal(filled.fairValue, 75);
assert.equal(filled.peState, "ready");
assert.equal(valuationStance(50, filled.fairValue), "attractive");

const waitingFields = buildStockDossier("9999", 50, { quote_mode: "waiting", buy_ratio: null }, { settled: false });
assert.equal(waitingFields.peState, "updating");
assert.equal(waitingFields.fairState, "updating");
assert.equal(waitingFields.liquidityState, "updating");

const absent = buildStockDossier("9999", 50, { quote_mode: "live", buy_ratio: null }, { settled: true });
assert.equal(absent.peState, "missing");
assert.equal(absent.fairState, "missing");
assert.equal(absent.liquidityState, "missing");

console.log("stock dossier checks passed");
