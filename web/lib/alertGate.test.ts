import assert from "node:assert/strict";

import {
  confirmSignal,
  liveFeedCoverageIncomplete,
  liveFeedExpectedCount,
  liveFeedFidelityLabel,
  liveFeedTurnoverSar,
  tickerchartAlertsAllowed,
} from "./alertGate";

const session = new Date("2026-12-20T07:20:00Z");

assert.equal(
  tickerchartAlertsAllowed({ feed: "tickerchart-web", receivedAt: "2026-12-20T07:19:50Z", now: session }),
  true,
);
assert.equal(
  tickerchartAlertsAllowed({ feed: "tickerchart-web", receivedAt: "2026-12-20T07:19:00Z", now: session }),
  false,
);
assert.equal(tickerchartAlertsAllowed({ feed: "yahoo", receivedAt: "2026-12-20T07:19:50Z", now: session }), false);
assert.equal(tickerchartAlertsAllowed({ feed: null, receivedAt: "2026-12-20T07:19:50Z", now: session }), false);

const holds = new Map<string, { count: number; tick: string }>();
assert.equal(confirmSignal(holds, "1120", true, 2, "t1"), false);
assert.equal(confirmSignal(holds, "1120", true, 2, "t1"), false);
assert.equal(confirmSignal(holds, "1120", true, 2, "t2"), true);
assert.equal(confirmSignal(holds, "1120", false), false);
assert.equal(confirmSignal(holds, "1120", true, 2, "t3"), false);

assert.equal(liveFeedExpectedCount({ advances: 261, unchanged: 2, declines: 8 }), 271);
assert.equal(liveFeedExpectedCount({ expectedCount: 228 }), 228);
assert.equal(liveFeedCoverageIncomplete(40, 261), true);
assert.equal(liveFeedCoverageIncomplete(190, 261), false);
assert.equal(liveFeedCoverageIncomplete(40, null), true);
assert.equal(liveFeedCoverageIncomplete(200, null), false);

assert.equal(
  liveFeedTurnoverSar({ live: true, tasi: { turnover: 1_206_709_191, liquidity: 1_206_709_191, marketFlowPct: 60.52 } }),
  1_206_709_191,
);
assert.equal(liveFeedTurnoverSar({ live: true, tasi: { turnover: 60.52, liquidity: 60.52, marketFlowPct: 60.52 } }), null);
assert.equal(liveFeedTurnoverSar({ live: false, tasi: { turnover: 1_206_709_191 } }), null);
assert.equal(liveFeedFidelityLabel("watch"), "متابع السوق (تقديري)");
assert.equal(liveFeedFidelityLabel("depth"), "صفقات تفصيلية / عمق السوق");
assert.equal(liveFeedFidelityLabel("trades"), "صفقات تفصيلية / عمق السوق");

console.log("alert gate ok");
