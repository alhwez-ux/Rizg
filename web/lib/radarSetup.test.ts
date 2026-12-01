import assert from "node:assert/strict";

import { advanceRadarSetup, type RadarSetup } from "./radarSetup";

const day = "2026-11-19";
const born = advanceRadarSetup(null, { lastPrice: 50, atr: 0.4 }, day);
assert.ok(born);
assert.equal(born.status, "active");
assert.equal(born.entry, 50);
assert.equal(born.exit, 49.6);
assert.equal(born.nextResistance, 50.4);
assert.equal(born.second, 50.8);

const up = advanceRadarSetup(born, { lastPrice: 50.15 }, day);
const dip = advanceRadarSetup(up, { lastPrice: 49.9 }, day);
assert.equal(dip, up);
assert.equal(dip?.entry, 50);
assert.equal(dip?.exit, 49.6);
assert.equal(dip?.nextResistance, 50.4);

const poke = advanceRadarSetup(born, { lastPrice: 50.5 }, day);
assert.equal(poke?.entry, 50);
assert.equal(poke?.exit, 49.6);
assert.equal(poke?.nextResistance, 50.4);
assert.equal(poke?.probes, 1);

const confirmed = advanceRadarSetup(poke, { lastPrice: 50.55 }, day);
assert.ok(confirmed);
assert.equal(confirmed.status, "active");
assert.equal(confirmed.entry, 50.55);
assert.equal(confirmed.exit, 50.14);
assert.ok(confirmed.exit > born.exit);
assert.equal(confirmed.nextResistance, 50.96);
assert.equal(confirmed.second, 51.37);
assert.equal(confirmed.probes, 0);

const withVolume = advanceRadarSetup(born, { lastPrice: 50.5, volumeRatio: 1.3 }, day);
assert.equal(withVolume?.entry, 50.5);
assert.ok(withVolume != null && withVolume.exit > born.exit);
assert.ok(withVolume != null && withVolume.nextResistance > withVolume.entry);

const stopped = advanceRadarSetup(born, { lastPrice: 49.6 }, day);
assert.equal(stopped?.status, "invalidated");
assert.equal(stopped?.entry, 50);
assert.equal(stopped?.exit, 49.6);
assert.equal(stopped?.nextResistance, 50.4);

const still = advanceRadarSetup(stopped, { lastPrice: 51, volumeRatio: 2 }, day);
assert.equal(still, stopped);

const nextDay = advanceRadarSetup(stopped, { lastPrice: 51, atr: 0.4 }, "2026-11-20");
assert.equal(nextDay?.status, "active");
assert.equal(nextDay?.entry, 51);
assert.ok(nextDay != null && nextDay.entry > nextDay.exit && nextDay.nextResistance > nextDay.entry);

const quiet = advanceRadarSetup(born, null, day);
assert.equal(quiet, born);

function sameLevels(setup: RadarSetup | null) {
  return setup && { entry: setup.entry, exit: setup.exit, next: setup.nextResistance };
}
assert.deepEqual(sameLevels(dip), sameLevels(born));

console.log("radar setup checks passed");
