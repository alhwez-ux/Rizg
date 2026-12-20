import assert from "node:assert/strict";

import listedNames from "@/prisma/tasi-listed-names.json";

import { accumulationBoard } from "./institutionalMatrix";
import { displayCompanyTitle } from "./listedCompanies";
import { GENUINE_BUY_LIMIT, rankGenuineBuys, type SmartMoneyRow } from "./smartMoney";
import { isBlockedSymbol, passesShariahFilter } from "./shariah";

function money(patch: Partial<SmartMoneyRow> & Pick<SmartMoneyRow, "symbol">): SmartMoneyRow {
  return {
    name: patch.name || patch.symbol,
    sector: "",
    last_price: 10,
    institutional_flow_score: 1,
    inst_share_pct: 0,
    retail_share_pct: 0,
    institutional_mfi: null,
    retail_mfi: null,
    block_trades: 0,
    last_block_value: null,
    clustered: 0,
    clustered_buys: 0,
    cluster_run: 0,
    near_bid_wall: false,
    signal: "",
    signal_kind: "accumulation",
    badge: "",
    reason: "",
    entry: null,
    target: null,
    stop: null,
    plan_ok: false,
    score: 1,
    net_flow: 1,
    genuine: true,
    genuine_tier: "verified",
    genuine_badge: "شراء مؤسسي/كتل موثق",
    ...patch,
  };
}

const ranked = rankGenuineBuys(
  [
    money({ symbol: "2222", name: "أرامكو السعودية", buy_value: 5_000_000, buy_volume: 100, genuine_rank: 2, net_flow: 5_000_000 }),
    money({
      symbol: "1120",
      name: "1120",
      buy_value: 9_000_000,
      buy_volume: 50,
      genuine_rank: 1,
      net_flow: 9_000_000,
      genuine_badge: "شراء مؤسسي/كتل موثق",
    }),
    money({
      symbol: "1211",
      name: "معادن",
      buy_value: 8_000_000,
      buy_volume: 80,
      genuine_rank: 3,
      genuine_tier: "estimated",
      genuine_badge: "تقدير شراء كبير مؤكد",
      net_flow: 2_000_000,
    }),
    money({ symbol: "2010", name: "سابك", signal_kind: "distribution", net_flow: -4_000_000, buy_value: 20_000_000, genuine: true }),
    money({ symbol: "1010", name: "بنك الرياض", buy_value: 30_000_000, net_flow: 30_000_000, genuine: true }),
    money({ symbol: "1901", name: "1901", buy_value: 40_000_000, net_flow: 40_000_000, genuine: true }),
    money({ symbol: "1120", name: "صكوك الراجحي", buy_value: 50_000_000, net_flow: 50_000_000, genuine: true }),
  ],
  "all",
);

assert.deepEqual(
  ranked.map((row) => row.symbol),
  ["1120", "1211", "2222"],
);
assert.equal(displayCompanyTitle("1120", "1120"), "الراجحي");
assert.ok(ranked.every((row) => displayCompanyTitle(row.symbol, row.name)));
assert.equal(rankGenuineBuys(ranked, "pure").map((row) => row.symbol).join(","), "");
assert.equal(
  rankGenuineBuys(
    [...ranked, money({ symbol: "7010", name: "اس تي سي", buy_value: 1_000_000, net_flow: 1_000_000, genuine: true })],
    "pure",
  )
    .map((row) => row.symbol)
    .join(","),
  "7010",
);

const pool = Object.entries(listedNames as Record<string, string>)
  .filter(([symbol, name]) => passesShariahFilter(symbol, "all") && !isBlockedSymbol(symbol, null, name) && displayCompanyTitle(symbol, name))
  .slice(0, GENUINE_BUY_LIMIT + 1)
  .map(([symbol, name], index) =>
    money({
      symbol,
      name,
      buy_value: (index + 1) * 100_000,
      buy_volume: index + 1,
      net_flow: (index + 1) * 80_000,
      genuine_rank: GENUINE_BUY_LIMIT + 1 - index,
    }),
  );

const top = rankGenuineBuys(pool, "all");
assert.equal(top.length, GENUINE_BUY_LIMIT);
assert.equal(top[0]?.symbol, pool[pool.length - 1]?.symbol);
assert.equal(top[top.length - 1]?.symbol, pool[1]?.symbol);
assert.ok(top.every((row, index) => index === 0 || (row.buy_value ?? 0) <= (top[index - 1]?.buy_value ?? 0)));

const legacy = accumulationBoard(
  [
    money({ symbol: "1120", signal_kind: "accumulation", plan_ok: true, institutional_flow_score: 3, genuine: undefined }),
    money({ symbol: "7010", signal_kind: "accumulation", plan_ok: false, institutional_flow_score: 9, genuine: undefined }),
  ],
  "all",
);
assert.deepEqual(
  legacy.map((card) => card.symbol),
  ["1120"],
);

const board = accumulationBoard(
  [
    money({ symbol: "2222", name: "أرامكو السعودية", buy_value: 2_000_000, net_flow: 2_000_000 }),
    money({ symbol: "1120", name: "مصرف الراجحي", buy_value: 8_000_000, net_flow: 8_000_000, genuine_badge: "شراء مؤسسي/كتل موثق" }),
    money({ symbol: "2010", name: "سابك", signal_kind: "distribution", net_flow: -1, buy_value: 9_000_000 }),
  ],
  "all",
);
assert.deepEqual(
  board.map((card) => card.symbol),
  ["1120", "2222"],
);
assert.equal(board[0]?.badge, "شراء مؤسسي/كتل موثق");
assert.equal(board[0]?.name, "مصرف الراجحي");

console.log("genuine buy ranking checks passed");
