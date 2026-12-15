import assert from "node:assert/strict";

import { earlyIndexWarning, holdEarlyWarning, holdIndexStructure, indexPathLevels, indexQuoteStale, indexStructureReading } from "./indexStructure";

const down = indexStructureReading({ live: 10050, change: -40, support: 10000, resistance: 10200, state: "continue_down" });
assert.equal(down?.side, "down");
assert.equal(down?.note, "profit");
assert.equal(down?.level, 10000);
assert.equal(down?.points, 50);

const broken = indexStructureReading({ live: 9900, change: -80, support: 10000, resistance: 10200, state: "continue_down" });
assert.equal(broken?.note, "correction");
assert.equal(broken?.points, 100);

const confirmed = indexStructureReading({ live: 10050, change: -20, support: 10000, resistance: 10200, state: "confirmed" });
assert.equal(confirmed?.side, "down");
assert.equal(confirmed?.note, "correction");

const up = indexStructureReading({ live: 10050, change: 30, support: 9900, resistance: 10100, state: "continue_up" });
assert.equal(up?.side, "up");
assert.equal(up?.note, "room");
assert.equal(up?.points, 50);

const through = indexStructureReading({ live: 10120, change: 40, support: 9900, resistance: 10100, state: "continue_up" });
assert.equal(through?.note, "breakout");
assert.equal(through?.points, 20);

assert.deepEqual(indexPathLevels({ live: 10050, change: -40, support: 10000, resistance: 10200 }), {
  rebound: 10000,
  continuation: 10000,
});
assert.deepEqual(indexPathLevels({ live: 9900, change: -80, support: 10000, resistance: 10200 }), {
  rebound: 10000,
  continuation: null,
});
assert.deepEqual(indexPathLevels({ live: 10050, change: 30, support: 9900, resistance: 10100 }), {
  rebound: 9900,
  continuation: 10100,
});
assert.deepEqual(indexPathLevels({ live: 10120, change: 40, support: 9900, resistance: 10100 }), {
  rebound: 9900,
  continuation: null,
});
assert.deepEqual(indexPathLevels({ live: 10000, change: 0, support: 9900, resistance: 10100 }), {
  rebound: null,
  continuation: null,
});
assert.deepEqual(indexPathLevels({ live: 9900, change: -10, support: null, resistance: 10100 }), {
  rebound: null,
  continuation: null,
});

assert.equal(indexStructureReading({ live: 10000, change: 0, support: 9900, resistance: 10100 }), null);
assert.equal(indexStructureReading({ live: 9900, change: -10, support: null, resistance: 10100 }), null);

const first = holdIndexStructure(null, null, 0, down);
assert.equal(first.published?.note, "profit");
const once = holdIndexStructure(first.published, first.pendingKey, first.votes, broken);
assert.equal(once.published?.note, "profit");
assert.equal(once.votes, 1);
const twice = holdIndexStructure(once.published, once.pendingKey, once.votes, broken);
assert.equal(twice.published?.note, "correction");

const open = new Date("2026-12-14T09:00:00Z");
assert.equal(indexQuoteStale("2026-12-14T08:00:00Z", open), true);
assert.equal(indexQuoteStale("2026-12-14T08:50:00Z", open), false);
const closed = new Date("2026-12-14T13:00:00Z");
assert.equal(indexQuoteStale("2026-12-14T10:00:00Z", closed), false);

const leadDrop = earlyIndexWarning({
  live: 10120,
  change: -18,
  support: 10000,
  resistance: 10400,
  state: "safe",
});
assert.equal(leadDrop?.kind, "pre_drop");
assert.equal(leadDrop?.level, 10000);
assert.equal(leadDrop?.points, 120);

const leadRebound = earlyIndexWarning({
  live: 10050,
  change: -12,
  support: 10000,
  resistance: 10400,
  state: "safe",
});
assert.equal(leadRebound?.kind, "pre_rebound");
assert.equal(leadRebound?.points, 50);

const far = earlyIndexWarning({
  live: 10300,
  change: -10,
  support: 10000,
  resistance: 10600,
  state: "safe",
});
assert.equal(far, null);

const rejected = earlyIndexWarning({
  live: 10100,
  change: -4,
  support: 9900,
  resistance: 10140,
  state: "continue_up",
});
assert.equal(rejected?.kind, "pre_drop");
assert.equal(rejected?.points, 200);

const upDay = earlyIndexWarning({
  live: 10050,
  change: 20,
  support: 10000,
  resistance: 10200,
  state: "continue_up",
});
assert.equal(upDay, null);

const locked = earlyIndexWarning({
  live: 10050,
  change: -20,
  support: 10000,
  resistance: 10200,
  state: "confirmed",
});
assert.equal(locked, null);

const lateCite = earlyIndexWarning({
  live: 10080,
  change: -30,
  support: 10000,
  resistance: 10300,
  state: "continue_down",
  citedLevel: 10105.27,
});
assert.equal(lateCite?.kind, "pre_rebound");
assert.equal(lateCite?.points, 80);

const brokenLevel = earlyIndexWarning({
  live: 9980,
  change: -40,
  support: 10000,
  resistance: 10300,
  state: "continue_down",
  citedLevel: 10105.27,
});
assert.equal(brokenLevel, null);

const opened = holdEarlyWarning(null, null, 0, leadDrop);
assert.equal(opened.published?.kind, "pre_drop");
const updated = holdEarlyWarning(opened.published, opened.pendingKey, opened.votes, { kind: "pre_drop", level: 10000, points: 110 });
assert.equal(updated.published?.points, 110);
assert.equal(updated.votes, 0);
const switching = holdEarlyWarning(updated.published, updated.pendingKey, updated.votes, leadRebound);
assert.equal(switching.published?.kind, "pre_drop");
assert.equal(switching.votes, 1);
const switched = holdEarlyWarning(switching.published, switching.pendingKey, switching.votes, leadRebound);
assert.equal(switched.published?.kind, "pre_rebound");
const clearing = holdEarlyWarning(switched.published, switched.pendingKey, switched.votes, null);
assert.equal(clearing.published?.kind, "pre_rebound");
const cleared = holdEarlyWarning(clearing.published, clearing.pendingKey, clearing.votes, null);
assert.equal(cleared.published, null);
