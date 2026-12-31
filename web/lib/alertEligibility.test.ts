import assert from "node:assert/strict";

import type { ConfirmHold } from "./alertGate";
import {
  ALERT_COOLDOWN_MS,
  alertDedupeKey,
  alertEligibility,
  lastSuppressedReason,
  priceMismatch,
  prioritizePortfolio,
  quotePrevClose,
  recordSuppressed,
  type AlertCooldownMark,
  type CanonicalFeed,
} from "./alertEligibility";
import type { MarketAlert } from "./notifications";

// Sunday 20 Dec 2026. Riyadh is UTC+3.
const open = new Date("2026-12-20T09:00:00Z");
const auction = new Date("2026-12-20T12:10:00Z");
const afterClose = new Date("2026-12-20T12:40:00Z");

function alert(patch: Partial<MarketAlert> = {}): MarketAlert {
  return {
    id: "surge-7010",
    kind: "surge",
    type: "success",
    symbol: "7010",
    name: "إس تي سي",
    title: "دخول استباقي",
    message: "",
    at: open.toISOString(),
    time: "12:00",
    alertPrice: 40,
    liquidityState: "strong",
    liquidityMultiple: 2,
    ...patch,
  };
}

const feed: CanonicalFeed = {
  live: true,
  stocks: [
    { symbol: "7010", name: null, price: 40.02, change: 0.42, changePct: 1.06, volume: 1, turnover: 5_000_000, trades: null, open: null, high: null, low: null },
    { symbol: "1120", name: null, price: 91.35, change: -0.15, changePct: -0.16, volume: 1, turnover: 200_000, trades: null, open: null, high: null, low: null },
  ],
};

function run(
  item: MarketAlert,
  opts: {
    feed?: CanonicalFeed;
    now?: Date;
    confirm?: Map<string, ConfirmHold>;
    seen?: Set<string>;
    tick?: string;
    filter?: "all" | "pure";
    cooldown?: Map<string, AlertCooldownMark>;
  } = {},
) {
  return alertEligibility({
    alert: item,
    feed: opts.feed ?? feed,
    shariahFilter: opts.filter ?? "all",
    confirm: opts.confirm ?? new Map(),
    tick: opts.tick ?? "1",
    seen: opts.seen ?? new Set(),
    cooldown: opts.cooldown,
    now: opts.now ?? open,
  });
}

assert.equal(priceMismatch(40, 40.05), false);
assert.equal(priceMismatch(40, 41), true);
assert.equal(priceMismatch(null, 41), false);

// Stale feed and missing rows block during the session.
assert.deepEqual(run(alert(), { feed: { live: false, stocks: feed.stocks } }), { ok: false, reason: "FEED_STALE" });
assert.deepEqual(run(alert({ symbol: "2222", id: "surge-2222" })), { ok: false, reason: "ROW_MISSING" });
// Screen price far from the canonical quote is MISMATCH.
assert.deepEqual(run(alert({ alertPrice: 42 })), { ok: false, reason: "MISMATCH" });
// Prohibited, unlisted, and sukuk names never pass.
assert.deepEqual(run(alert({ symbol: "1010", id: "x" })), { ok: false, reason: "SHARIAH_BLOCKED" });
assert.deepEqual(run(alert({ symbol: "4701", id: "y" })), { ok: false, reason: "SHARIAH_BLOCKED" });
assert.deepEqual(run(alert({ symbol: "4071", id: "z" })), { ok: false, reason: "SHARIAH_BLOCKED" });
assert.deepEqual(run(alert({ symbol: "1113", id: "w" })), { ok: false, reason: "SHARIAH_BLOCKED" });
// نقية فقط hides a mixed name.
assert.deepEqual(run(alert({ symbol: "1120", id: "m", alertPrice: 91.35 }), { filter: "pure" }), { ok: false, reason: "SHARIAH_BLOCKED" });

// One tick is a wick; the second consecutive tick confirms.
const confirm = new Map<string, ConfirmHold>();
const seen = new Set<string>();
assert.deepEqual(run(alert(), { confirm, seen, tick: "1" }), { ok: false, reason: "UNCONFIRMED_TICK" });
const passed = run(alert(), { confirm, seen, tick: "2" });
assert.equal(passed.ok, true);
assert.equal(passed.ok && passed.alert.title, "دخول استباقي");
// Same level in the same session is a duplicate.
assert.deepEqual(run(alert(), { confirm, seen, tick: "3" }), { ok: false, reason: "DUPLICATE" });
assert.equal(alertDedupeKey(alert(), "2026-12-20"), "2026-12-20:7010:surge:40.00");

// Weak liquidity downgrades to دخول حذر.
const weakConfirm = new Map<string, ConfirmHold>();
run(alert({ liquidityState: "absent" }), { confirm: weakConfirm, tick: "1" });
const weak = run(alert({ liquidityState: "absent" }), { confirm: weakConfirm, tick: "2" });
assert.equal(weak.ok && weak.alert.title, "دخول حذر");
assert.equal(weak.ok && weak.downgrade, "LIQUIDITY_BELOW_FLOOR");

// خروج كلي on one tick is shown as خروج حذر.
const exit = run(alert({ kind: "trap", id: "trap-7010", title: "خروج كلي", alertPrice: 40 }), { tick: "1" });
assert.equal(exit.ok && exit.alert.title, "خروج حذر");
assert.equal(exit.ok && exit.downgrade, "SINGLE_WICK_EXIT");

// Close recommendations: locked in session, not final in the auction, allowed after the close.
const close = alert({ kind: "opportunity", id: "reco-7010", title: "توصية إغلاق — اختراق" });
assert.deepEqual(run(close), { ok: false, reason: "CLOSE_LOCKED" });
assert.deepEqual(run(close, { now: auction }), { ok: false, reason: "AUCTION_NOT_FINAL" });
assert.equal(run(close, { now: afterClose, feed: { live: false, stocks: [] } }).ok, true);

// TickerChart closed or logged out: the cached snapshot never fires new entry/exit alerts, in or after the session.
const closedFeed: CanonicalFeed = { live: false, stocks: feed.stocks, sourceState: "cached_closed" };
assert.deepEqual(run(alert(), { feed: closedFeed }), { ok: false, reason: "SOURCE_CLOSED" });
assert.deepEqual(run(alert({ id: "late" }), { feed: closedFeed, now: afterClose }), { ok: false, reason: "SOURCE_CLOSED" });
assert.deepEqual(
  run(alert({ kind: "trap", id: "trap-closed", title: "خروج كلي" }), { feed: closedFeed, now: afterClose }),
  { ok: false, reason: "SOURCE_CLOSED" },
);
// The released close recommendation still passes on the saved close snapshot.
assert.equal(run(close, { now: afterClose, feed: closedFeed }).ok, true);

// `قراءة محفوظة`: only the stale-tagged symbol is blocked; live breakouts, exits, and close recommendations pass.
const staleSurge = alert({ id: "surge-stale", isStaleSnapshot: true, readDate: "2026-10-21" });
assert.deepEqual(run(staleSurge, { tick: "1" }), { ok: false, reason: "STALE_CACHED_QUOTE" });
assert.deepEqual(run({ ...close, id: "reco-stale", isStaleSnapshot: true }, { now: afterClose }), {
  ok: false,
  reason: "STALE_CACHED_QUOTE",
});
const breakoutConfirm = new Map<string, ConfirmHold>();
run(alert({ id: "surge-live", title: "الانطلاقة اللحظية", isStaleSnapshot: false }), { confirm: breakoutConfirm, tick: "1" });
assert.equal(
  run(alert({ id: "surge-live", title: "الانطلاقة اللحظية", isStaleSnapshot: false }), { confirm: breakoutConfirm, tick: "2" }).ok,
  true,
);
assert.equal(run(alert({ kind: "trap", id: "trap-fresh", title: "خروج كلي", alertPrice: 40 }), { tick: "1" }).ok, true);
const missingDepth = run(
  alert({
    kind: "trap",
    id: "exit-critical-7010",
    title: "خروج سيولة طارئ · بيانات عمق ناقصة",
    alertPrice: 40.02,
  }),
);
assert.equal(missingDepth.ok, true);
assert.equal(missingDepth.ok && missingDepth.alert.title.includes("ثقة منخفضة"), true);
assert.equal(missingDepth.ok && missingDepth.downgrade, "MISSING_DEPTH");
assert.deepEqual(
  run(
    alert({
      kind: "trap",
      id: "exit-critical-closed",
      title: "خروج سيولة طارئ · بيانات عمق ناقصة",
      alertPrice: 40.02,
    }),
    { feed: closedFeed },
  ),
  { ok: false, reason: "SOURCE_CLOSED" },
);
assert.equal(run({ ...close, id: "reco-fresh" }, { now: afterClose }).ok, true);

// Previous close comes from the canonical change; without it nothing fires in session.
assert.equal(quotePrevClose({ price: 12.18, change: -0.18, changePct: -1.46 })?.toFixed(2), "12.36");
assert.equal(quotePrevClose({ price: 12.18, change: null, changePct: -1.46 })?.toFixed(2), "12.36");
assert.equal(quotePrevClose({ price: 12.18, change: null, changePct: null }), null);
const noPrev: CanonicalFeed = { live: true, stocks: [{ ...feed.stocks[0], change: null, changePct: null }] };
assert.deepEqual(run(alert({ id: "surge-noprev" }), { feed: noPrev }), { ok: false, reason: "PREV_CLOSE_MISSING" });
assert.deepEqual(run(alert({ kind: "trap", id: "trap-noprev", title: "خروج كلي" }), { feed: noPrev }), {
  ok: false,
  reason: "PREV_CLOSE_MISSING",
});
const noPrice: CanonicalFeed = { live: true, stocks: [{ ...feed.stocks[0], price: 0 }] };
assert.deepEqual(run(alert({ id: "surge-noprice" }), { feed: noPrice }), { ok: false, reason: "PRICE_MISSING" });

// Negative or flat net flow never fires a top-priority entry; exits are not flow-gated.
assert.deepEqual(run(alert({ id: "surge-neg", netFlow: -250_000 })), { ok: false, reason: "NEGATIVE_FLOW" });
assert.deepEqual(run(alert({ id: "surge-flat", netFlow: 0 })), { ok: false, reason: "FLOW_MISSING" });
assert.equal(run(alert({ kind: "trap", id: "trap-neg", title: "خروج كلي", netFlow: -250_000 }), { tick: "1" }).ok, true);

// Cooldown: a second alert on the same symbol and kind waits 10 minutes unless the price moves 0.5%.
const cooldown = new Map<string, AlertCooldownMark>();
const coolConfirm = new Map<string, ConfirmHold>();
run(alert({ id: "surge-c1", alertPrice: 40 }), { cooldown, confirm: coolConfirm, tick: "1" });
assert.equal(run(alert({ id: "surge-c1", alertPrice: 40 }), { cooldown, confirm: coolConfirm, tick: "2" }).ok, true);
const later = new Date(open.getTime() + 60_000);
assert.deepEqual(run(alert({ id: "surge-c2", alertPrice: 40.04 }), { cooldown, confirm: coolConfirm, tick: "3", now: later }), {
  ok: false,
  reason: "COOLDOWN",
});
const movedFeed: CanonicalFeed = { live: true, stocks: [{ ...feed.stocks[0], price: 40.3 }] };
assert.equal(
  run(alert({ id: "surge-c3", alertPrice: 40.3 }), { cooldown, confirm: coolConfirm, tick: "4", now: later, feed: movedFeed }).ok,
  true,
);
const afterWindow = new Date(open.getTime() + ALERT_COOLDOWN_MS + 120_000);
const flatFeed: CanonicalFeed = { live: true, stocks: [{ ...feed.stocks[0], price: 40.31 }] };
assert.equal(
  run(alert({ id: "surge-c4", alertPrice: 40.31 }), { cooldown, confirm: coolConfirm, tick: "5", now: afterWindow, feed: flatFeed }).ok,
  true,
);

// The per-symbol diagnostics read the newest held reason.
recordSuppressed(alert({ id: "surge-diag", symbol: "4061" }), "NEGATIVE_FLOW", open);
assert.equal(lastSuppressedReason("4061"), "NEGATIVE_FLOW");
assert.equal(lastSuppressedReason("9999"), null);

// محفظة رزق holdings first.
assert.deepEqual(
  prioritizePortfolio([{ symbol: "1120" }, { symbol: "7010" }, { symbol: "2222" }], new Set(["7010"])).map((row) => row.symbol),
  ["7010", "1120", "2222"],
);

console.log("alert eligibility ok");
