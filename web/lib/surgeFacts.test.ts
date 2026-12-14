import assert from "node:assert/strict";

import { parseLiveAlert } from "./notifications";
import { formatSurgePrice, surgeFactView, surgeUpsideRoom } from "./surgeFacts";

assert.equal(surgeUpsideRoom(5.1, 5.2), "+1.96%");
assert.equal(surgeUpsideRoom(5.1, 5.1), null);
assert.equal(surgeUpsideRoom(5.1, 5.0), null);
assert.equal(formatSurgePrice(5.1), "5.10");

const parsed = parseLiveAlert({
  id: "surge-2200-1",
  kind: "surge",
  symbol: "2200",
  name: "أنابيب",
  title: "انطلاقة لحظية",
  message: "تراجع دون سعر الإشارة 5.10 — أنابيب (2200) — السعر 5.00",
  at: "2026-12-14T08:28:00.000Z",
  alert_price: 5.1,
  last_price: 5,
  target_price: 5.2,
  liquidity_state: "strong",
  liquidity_multiple: 2,
  retrace: true,
});
assert.ok(parsed);
assert.equal(parsed.alertPrice, 5.1);
assert.equal(parsed.targetPrice, 5.2);
assert.equal(parsed.liquidityState, "strong");
assert.equal(parsed.liquidityMultiple, 2);
assert.equal(parsed.retrace, true);
assert.equal(surgeUpsideRoom(parsed.alertPrice, parsed.targetPrice), "+1.96%");

const quiet = parseLiveAlert({
  id: "surge-1831-1",
  kind: "surge",
  symbol: "1831",
  name: "مهارة",
  title: "انطلاقة لحظية",
  message: "مهارة",
  at: "2026-12-14T08:00:00.000Z",
  alert_price: 3.14,
  liquidity_state: "absent",
});
assert.ok(quiet);
assert.equal(quiet.liquidityState, "absent");
assert.equal(quiet.liquidityMultiple, undefined);
assert.equal(quiet.retrace, undefined);

const stored = surgeFactView({
  message: "المواساة (4002) — السعر 57.65 · +1.05% · زخم فوق الافتتاح",
});
assert.equal(stored.price, "57.65");
assert.equal(stored.target, null);
assert.equal(stored.liquidity, null);
assert.equal(stored.retrace, false);

const carried = surgeFactView({
  message: "أنابيب (2200) — السعر 5.10 · +2.00% · زخم فوق الافتتاح · الهدف 5.20 · السيولة غير متوفرة",
});
assert.equal(carried.price, "5.10");
assert.equal(carried.target, "5.20");
assert.equal(carried.room, "+1.96%");
assert.equal(carried.liquidity, "غير متوفرة");

const pulled = surgeFactView({
  message: "تراجع دون سعر الإشارة 5.10 — أنابيب (2200) — السعر 5.00",
});
assert.equal(pulled.price, "5.10");
assert.equal(pulled.retrace, true);
