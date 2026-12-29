"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { useConnectionGuard } from "@/hooks/useConnectionGuard";
import { useQuoteSession } from "@/hooks/useQuoteSession";
import { mergeAlertLog } from "@/lib/alertLog";
import { isAudioUnlocked, playReadyChime } from "@/lib/audio";
import {
  buildFlowSplitRows,
  fetchTapeFlow,
  type FlowCandidate,
  type FlowSplitRow,
  type TapeFlow,
} from "@/lib/flowSplit";
import type { MarketAlert } from "@/lib/notifications";
import { watchQuoteSymbols } from "@/lib/quoteSession";
import { sessionPollMs } from "@/lib/sessionPoll";
import type { ShariahFilter } from "@/lib/shariah";

const POLL_MS = 12_000;
const FLIP_COOLDOWN_MS = 5 * 60_000;

function outflowFlipAlert(row: FlowSplitRow, now: Date): MarketAlert {
  return {
    id: `flow-flip:${row.symbol}:${now.getTime()}`,
    kind: "trap",
    type: "alert",
    symbol: row.symbol,
    name: row.name,
    title: "خروج سيولة",
    message: `${row.name} انقلب تدفق السيولة إلى خروج بعد زخم متفاعل.`,
    at: now.toISOString(),
    time: now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Riyadh" }),
    alertPrice: row.price ?? undefined,
    netFlow: row.netFlow ?? undefined,
  };
}

export function useFlowSplit(candidates: FlowCandidate[], enabled: boolean, shariahFilter: ShariahFilter) {
  const session = useQuoteSession();
  const { isConnected } = useConnectionGuard();
  const [tape, setTape] = useState<Map<string, TapeFlow>>(new Map());
  const priorReactive = useRef(new Set<string>());
  const firedAt = useRef(new Map<string, number>());
  const symbolsKey = candidates.map((row) => row.symbol.trim().toUpperCase()).filter(Boolean).join(",");

  useEffect(() => {
    if (!enabled || !symbolsKey) return;
    watchQuoteSymbols(symbolsKey.split(","));
  }, [enabled, symbolsKey]);

  useEffect(() => {
    if (!enabled || !isConnected) return;
    let alive = true;
    const pull = async () => {
      const next = await fetchTapeFlow();
      if (alive) setTape(next);
    };
    void pull();
    let timer = 0;
    const arm = () => {
      timer = window.setTimeout(() => {
        void pull();
        arm();
      }, sessionPollMs(POLL_MS));
    };
    arm();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [enabled, isConnected]);

  const rows = useMemo(() => {
    if (!enabled) return [];
    return buildFlowSplitRows(candidates, session, tape, shariahFilter, priorReactive.current);
  }, [candidates, enabled, session, shariahFilter, tape]);

  const reactive = useMemo(() => rows.filter((row) => row.kind === "reactive"), [rows]);
  const accumulation = useMemo(() => rows.filter((row) => row.kind === "accumulation"), [rows]);
  const outflow = useMemo(
    () => rows.filter((row) => row.kind === "outflow" || row.flippedOut),
    [rows],
  );

  useEffect(() => {
    if (!enabled) return;
    const now = new Date();
    const fresh: FlowSplitRow[] = [];
    const nextReactive = new Set<string>();
    for (const row of rows) {
      if (row.kind === "reactive") nextReactive.add(row.symbol);
      if (!row.flippedOut) continue;
      const last = firedAt.current.get(row.symbol) ?? 0;
      if (now.getTime() - last < FLIP_COOLDOWN_MS) continue;
      firedAt.current.set(row.symbol, now.getTime());
      fresh.push(row);
    }
    priorReactive.current = nextReactive;
    if (fresh.length === 0) return;
    mergeAlertLog(fresh.map((row) => outflowFlipAlert(row, now)));
    const muted = window.localStorage.getItem("rizg-sound-muted") === "1";
    if (!muted && isAudioUnlocked() && document.visibilityState === "visible") playReadyChime();
  }, [enabled, rows]);

  return { reactive, accumulation, outflow, rows };
}
