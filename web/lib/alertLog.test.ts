import assert from "node:assert/strict";

import { keepSessionAlerts, mergeAlerts, shownAlertsForSession } from "./alertLog";
import type { MarketAlert } from "./notifications";

function alert(id: string, at: string, symbol = "1120"): MarketAlert {
  return {
    id,
    kind: "surge",
    type: "success",
    symbol,
    name: "الراجحي",
    title: "انطلاقة لحظية",
    message: "اختراق",
    at,
    time: "10:15",
  };
}

const kept = mergeAlerts([alert("a", "2026-12-07T07:00:00Z")], [], new Set());
assert.deepEqual(kept.map((item) => item.id), ["a"]);

const merged = mergeAlerts(
  [alert("a", "2026-12-07T07:00:00Z")],
  [alert("b", "2026-12-07T08:00:00Z", "2222"), { ...alert("a", "2026-12-07T09:00:00Z"), time: "12:00" }],
  new Set(),
);
assert.deepEqual(
  merged.map((item) => item.id),
  ["b", "a"],
);
assert.equal(merged[1]?.at, "2026-12-07T07:00:00Z");
assert.equal(merged[1]?.time, "10:15");

const removed = mergeAlerts([alert("a", "2026-12-07T07:00:00Z"), alert("b", "2026-12-07T08:00:00Z", "2222")], [alert("a", "2026-12-07T07:00:00Z")], new Set(["a"]));
assert.deepEqual(removed.map((item) => item.id), ["b"]);

const session = new Date("2026-12-07T10:00:00Z");
const today = keepSessionAlerts(
  [alert("a", "2026-12-07T07:00:00Z"), alert("b", "2026-12-06T08:00:00Z", "2222")],
  session,
);
assert.deepEqual(today.map((item) => item.id), ["a"]);
assert.deepEqual(keepSessionAlerts([alert("c", "not-a-date")], session), []);

const shown = shownAlertsForSession(
  [alert("saved", "2026-12-07T06:00:00Z")],
  [alert("visible", "2026-12-06T08:00:00Z", "2222"), alert("saved", "2026-12-07T09:00:00Z")],
);
assert.deepEqual(
  shown.map((item) => item.id),
  ["saved", "visible"],
);

console.log("alert log ok");
