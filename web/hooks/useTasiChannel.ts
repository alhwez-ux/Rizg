"use client";

import { useEffect, useState } from "react";

import { type OhlcBar } from "@/lib/dailySeries";
import { fetchSectorRotation, type SectorData } from "@/lib/sectorRotation";
import { cachedTasiHistory, fetchTasiHistory } from "@/lib/tasiHistory";
import {
  channelConfidenceNote,
  readChannel,
  readChannelOverride,
  type ChannelOverride,
  type ChannelReading,
} from "@/lib/tasiChannel";

const SECTOR_MS = 60_000;

let sectorCache: { at: number; sectors: SectorData[] } | null = null;

async function loadHistory(): Promise<OhlcBar[]> {
  const history = await fetchTasiHistory();
  return history.bars;
}

async function loadSectors(): Promise<SectorData[]> {
  if (sectorCache && Date.now() - sectorCache.at < SECTOR_MS) return sectorCache.sectors;
  try {
    const payload = await fetchSectorRotation();
    const sectors = Array.isArray(payload.sectors) ? payload.sectors : [];
    sectorCache = { at: Date.now(), sectors };
    return sectors;
  } catch {
    return sectorCache?.sectors ?? [];
  }
}

function breadth(sectors: SectorData[]): { up: number; down: number } | null {
  if (sectors.length === 0) return null;
  let up = 0;
  let down = 0;
  for (const sector of sectors) {
    if (sector.avg_price_change > 0) up += 1;
    else if (sector.avg_price_change < 0) down += 1;
  }
  return { up, down };
}

/** Shared TASI channel reading for the forecast card and the index alert. */
export function useTasiChannel(
  enabled: boolean,
  live: number | null,
  extras: {
    liquidity: number | null;
    advances: number | null;
    declines: number | null;
  },
): { reading: ChannelReading | null; override: ChannelOverride; setOverride: (next: ChannelOverride) => void; bars: number } {
  const [bars, setBars] = useState<OhlcBar[]>(() => cachedTasiHistory()?.bars ?? []);
  const [sectors, setSectors] = useState<SectorData[]>(() => sectorCache?.sectors ?? []);
  const [override, setOverrideState] = useState<ChannelOverride>({ support: null, resistance: null });

  useEffect(() => {
    setOverrideState(readChannelOverride());
  }, []);

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    void loadHistory().then((next) => {
      if (alive) setBars(next);
    });
    void loadSectors().then((next) => {
      if (alive) setSectors(next);
    });
    return () => {
      alive = false;
    };
  }, [enabled]);

  const sectorBreadth = breadth(sectors);
  const note = channelConfidenceNote({
    liquidity: extras.liquidity,
    advances: extras.advances,
    declines: extras.declines,
    sectorsUp: sectorBreadth?.up ?? null,
    sectorsDown: sectorBreadth?.down ?? null,
  });
  const reading = readChannel({ bars, live, override, note });

  return {
    reading,
    override,
    setOverride: (next) => {
      setOverrideState(next);
    },
    bars: bars.length,
  };
}
