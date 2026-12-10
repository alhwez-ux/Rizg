"use client";

import { useEffect, useMemo, useState } from "react";

import { CompanyName } from "@/components/CompanyName";
import { GuidanceBadge } from "@/components/GuidanceBadge";
import { useConnectionGuard } from "@/hooks/useConnectionGuard";
import { readFollowedCompanies } from "@/hooks/useMarketRadarList";
import { useTapeLastPrices } from "@/hooks/useTapeLastPrices";
import { ar } from "@/lib/ar";
import type { GuidanceReading } from "@/lib/followedGuidance";
import { fetchLiveRadar } from "@/lib/liveRadar";
import {
  applyAdvisorBuys,
  applyAutoExits,
  applyGiftBuys,
  applyTaggedBuys,
  availableCash,
  CLOSE_SOURCE,
  closePosition,
  removeClosedTrade,
  removePosition,
  DEFAULT_CAPITAL,
  emptyBook,
  FOLLOWED_SOURCE,
  marketValue,
  PAPER_KEY,
  planAdvisorBuys,
  planCloseBuys,
  planPreopenBuys,
  planSurgeBuys,
  PREOPEN_SOURCE,
  SURGE_SOURCE,
  planGiftBuys,
  planPercentBuys,
  readAdvisorOrders,
  roundRiyal,
  totalPnl,
  totalPnlPercent,
  winRate,
  type ClosePick,
  type PreopenPick,
  type SurgePick,
  type PaperBook,
} from "@/lib/paperPortfolio";
import { fetchPreOpenScan, type PreOpenRow } from "@/lib/preopen";
import { collectSurgeQuotes } from "@/lib/notifications";
import { fetchMarketRecommendations, type MarketRecommendation } from "@/lib/recommendations";
import { isPostCloseSession, isPreOpenSession, isSurgeSession } from "@/lib/tasiClock";
import { isBlockedSymbol, isDebtInstrument, isUnlistedSymbol, passesShariahFilter, type ShariahFilter } from "@/lib/shariah";
import { signedClass } from "@/lib/market-tone";
import { shortCompanyName } from "@/lib/shortCompanyName";
import { fetchWeeklyGift } from "@/lib/weeklyGift";

const AUTO_EXIT_KEY = "rizg-paper-auto-exit";

function readBook(): PaperBook {
  if (typeof window === "undefined") return emptyBook();
  try {
    const raw = JSON.parse(window.localStorage.getItem(PAPER_KEY) || "null") as Partial<PaperBook> | null;
    if (!raw || typeof raw !== "object") return emptyBook();
    const capital = Number(raw.capital);
    return {
      capital: Number.isFinite(capital) && capital > 0 ? capital : DEFAULT_CAPITAL,
      positions: Array.isArray(raw.positions) ? raw.positions.filter((item) => item && item.id && item.symbol) : [],
      closed: Array.isArray(raw.closed) ? raw.closed.filter((item) => item && item.id && item.symbol) : [],
    };
  } catch {
    return emptyBook();
  }
}

function writeBook(book: PaperBook): void {
  try {
    window.localStorage.setItem(PAPER_KEY, JSON.stringify(book));
  } catch {
    /* the open page still shows the trades of this visit */
  }
}

function money(value: number | null): string {
  if (value == null || !Number.isFinite(value)) return "—";
  const shown = value === 0 ? 0 : value;
  return shown.toLocaleString("ar-SA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function stamp(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("ar-SA", {
    timeZone: "Asia/Riyadh",
    hour: "2-digit",
    minute: "2-digit",
    day: "numeric",
    month: "short",
  }).format(date);
}

export function PaperPortfolioCard({ shariahFilter }: { shariahFilter: ShariahFilter }) {
  const [book, setBook] = useState<PaperBook>(emptyBook);
  const [ready, setReady] = useState(false);
  const [allocation, setAllocation] = useState("");
  const [percentMode, setPercentMode] = useState(false);
  const [percents, setPercents] = useState<Record<string, string>>({});
  const [capitalDraft, setCapitalDraft] = useState(String(DEFAULT_CAPITAL));
  const [note, setNote] = useState("");
  const [autoExit, setAutoExit] = useState(true);
  const [busy, setBusy] = useState(false);
  const [reports, setReports] = useState<Record<string, GuidanceReading>>({});
  const [followed, setFollowed] = useState<{ symbol: string; symbolName: string }[]>([]);
  const [chosen, setChosen] = useState<string[]>([]);
  const [closeRows, setCloseRows] = useState<ClosePick[]>([]);
  const [preopenRows, setPreopenRows] = useState<PreopenPick[]>([]);
  const [surgeRows, setSurgeRows] = useState<SurgePick[]>([]);
  const { isConnected } = useConnectionGuard();
  const symbols = useMemo(() => book.positions.map((item) => item.symbol), [book.positions]);
  const quoteSymbols = useMemo(
    () => [...new Set([...symbols, ...followed.map((item) => item.symbol)])],
    [followed, symbols],
  );
  const marks = useTapeLastPrices(quoteSymbols);

  useEffect(() => {
    const stored = readBook();
    setBook(stored);
    setCapitalDraft(String(stored.capital));
    try {
      if (window.localStorage.getItem(AUTO_EXIT_KEY) === "0") setAutoExit(false);
    } catch {
      /* automatic selling stays on for this visit */
    }
    setFollowed(readFollowedCompanies());
    setReady(true);
  }, []);

  useEffect(() => {
    if (ready) writeBook(book);
  }, [book, ready]);

  useEffect(() => {
    if (!ready) return;
    try {
      window.localStorage.setItem(AUTO_EXIT_KEY, autoExit ? "1" : "0");
    } catch {
      /* the switch still applies for this visit */
    }
  }, [autoExit, ready]);

  useEffect(() => {
    if (!ready || !autoExit || !isConnected) return;
    const result = applyAutoExits(book, marks);
    if (result.book === book) return;
    setBook(result.book);
    if (result.notes.length) setNote(result.notes.join(" · "));
  }, [autoExit, book, isConnected, marks, ready]);

  useEffect(() => {
    if (!isConnected || symbols.length === 0) return;
    let alive = true;
    const load = async () => {
      const next: Record<string, GuidanceReading> = {};
      await Promise.all(
        symbols.map(async (symbol) => {
          try {
            const payload = await fetchLiveRadar(symbol);
            if (payload?.analysis) next[symbol] = payload.analysis;
          } catch {
            /* the next pass retries the guidance badge */
          }
        }),
      );
      if (alive) setReports(next);
    };
    void load();
    const timer = window.setInterval(() => void load(), 60_000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [isConnected, symbols]);

  const cash = availableCash(book);
  const value = marketValue(book, marks);
  const pnl = totalPnl(book, marks);
  const pnlPct = totalPnlPercent(book, marks);
  const wins = winRate(book);

  const saveCapital = () => {
    const next = Number(capitalDraft.replace(/,/g, ""));
    if (!Number.isFinite(next) || next <= 0) return;
    setBook((current) => ({ ...current, capital: roundRiyal(next) }));
  };

  const reset = () => {
    const fresh = emptyBook();
    setBook(fresh);
    setCapitalDraft(String(DEFAULT_CAPITAL));
    setNote("");
  };

  const buyGift = async () => {
    setBusy(true);
    setNote("");
    try {
      const payload = await fetchWeeklyGift(shariahFilter === "pure");
      const picks = (payload?.picks ?? [])
        .filter(
          (pick) =>
            passesShariahFilter(pick.symbol, shariahFilter) &&
            !isBlockedSymbol(pick.symbol, pick.shariahStatus, pick.name) &&
            !pick.name.includes("صندوق"),
        )
        .map((pick) => ({ symbol: pick.symbol, name: shortCompanyName(pick.name), price: pick.closePrice }));
      const typed = Number(allocation.replace(/,/g, ""));
      const plan = planGiftBuys({
        picks,
        cash,
        allocation: Number.isFinite(typed) && typed > 0 ? typed : null,
        openSymbols: book.positions.map((item) => item.symbol),
      });
      if (plan.status === "none") setNote(ar.portfolioGiftNone);
      else if (plan.status === "cash") setNote(ar.portfolioGiftCash);
      else if (plan.status === "open") setNote(ar.portfolioGiftOpen);
      else {
        setBook((current) => applyGiftBuys(current, plan.orders));
        setNote(`${ar.portfolioGiftOk} ${plan.orders.length}`);
      }
    } catch {
      setNote(ar.portfolioGiftNone);
    } finally {
      setBusy(false);
    }
  };

  const buyAdvisor = () => {
    setNote("");
    const picks = readAdvisorOrders().filter(
      (order) =>
        passesShariahFilter(order.symbol, shariahFilter) &&
        !isUnlistedSymbol(order.symbol) &&
        !isBlockedSymbol(order.symbol, undefined, order.name) &&
        !isDebtInstrument(order.symbol, order.name) &&
        !order.name.includes("صندوق"),
    );
    const plan = planAdvisorBuys({
      orders: picks,
      cash,
      openSymbols: book.positions.map((item) => item.symbol),
    });
    if (plan.status === "none") setNote(ar.portfolioAdvisorNone);
    else if (plan.status === "cash") setNote(ar.portfolioAdvisorCash);
    else if (plan.status === "open") setNote(ar.portfolioAdvisorOpen);
    else {
      setBook((current) => applyAdvisorBuys(current, plan.orders));
      setNote(plan.short ? ar.portfolioAdvisorPartial : `${ar.portfolioAdvisorOk} ${plan.orders.length}`);
    }
  };

  const buyClose = async () => {
    setBusy(true);
    setNote("");
    try {
      if (!isPostCloseSession()) {
        setCloseRows([]);
        setNote(ar.portfolioCloseWait);
        return;
      }
      const payload = await fetchMarketRecommendations();
      const picks = payload.data
        .filter(isCloseRecommendation)
        .map(toClosePick)
        .filter((pick) => allowedName(pick.symbol, pick.name, shariahFilter));
      setCloseRows(picks);
      const typed = Number(allocation.replace(/,/g, ""));
      const plan = planCloseBuys({
        picks,
        cash,
        allocation: Number.isFinite(typed) && typed > 0 ? typed : null,
        openSymbols: book.positions.map((item) => item.symbol),
      });
      if (plan.status === "none") setNote(ar.portfolioCloseNone);
      else if (plan.status === "unmet") setNote(ar.portfolioCloseUnmet);
      else if (plan.status === "cash") setNote(ar.portfolioCloseCash);
      else if (plan.status === "open") setNote(ar.portfolioCloseOpen);
      else {
        setBook((current) => applyTaggedBuys(current, plan.orders, CLOSE_SOURCE));
        setNote(`${ar.portfolioCloseOk} ${plan.orders.length}`);
      }
    } catch {
      setCloseRows([]);
      setNote(ar.portfolioCloseNone);
    } finally {
      setBusy(false);
    }
  };

  const buyPreopen = async () => {
    setBusy(true);
    setNote("");
    try {
      if (!isPreOpenSession()) {
        setPreopenRows([]);
        setNote(ar.portfolioPreopenWait);
        return;
      }
      const payload = await fetchPreOpenScan();
      if (payload.reading !== "preopen") {
        setPreopenRows([]);
        setNote(ar.portfolioPreopenNone);
        return;
      }
      const picks = payload.data
        .map(toPreopenPick)
        .filter((pick) => allowedName(pick.symbol, pick.name, shariahFilter));
      setPreopenRows(picks);
      const typed = Number(allocation.replace(/,/g, ""));
      const plan = planPreopenBuys({
        picks,
        cash,
        allocation: Number.isFinite(typed) && typed > 0 ? typed : null,
        openSymbols: book.positions.map((item) => item.symbol),
      });
      if (plan.status === "none") setNote(ar.portfolioPreopenNone);
      else if (plan.status === "unmet") setNote(ar.portfolioPreopenUnmet);
      else if (plan.status === "cash") setNote(ar.portfolioPreopenCash);
      else if (plan.status === "open") setNote(ar.portfolioPreopenOpen);
      else {
        setBook((current) => applyTaggedBuys(current, plan.orders, PREOPEN_SOURCE));
        setNote(`${ar.portfolioPreopenOk} ${plan.orders.length}`);
      }
    } catch {
      setPreopenRows([]);
      setNote(ar.portfolioPreopenNone);
    } finally {
      setBusy(false);
    }
  };

  const buySurge = async () => {
    setBusy(true);
    setNote("");
    try {
      if (!isSurgeSession()) {
        setSurgeRows([]);
        setNote(ar.portfolioSurgeWait);
        return;
      }
      const picks = (await collectSurgeQuotes())
        .map((pick) => ({ ...pick, name: shortCompanyName(pick.name) }))
        .filter((pick) => allowedName(pick.symbol, pick.name, shariahFilter));
      setSurgeRows(picks);
      const typed = Number(allocation.replace(/,/g, ""));
      const plan = planSurgeBuys({
        picks,
        cash,
        allocation: Number.isFinite(typed) && typed > 0 ? typed : null,
        openSymbols: book.positions.map((item) => item.symbol),
      });
      if (plan.status === "none") setNote(ar.portfolioSurgeNone);
      else if (plan.status === "cash") setNote(ar.portfolioSurgeCash);
      else if (plan.status === "open") setNote(ar.portfolioSurgeOpen);
      else {
        setBook((current) => applyTaggedBuys(current, plan.orders, SURGE_SOURCE));
        setNote(`${ar.portfolioSurgeOk} ${plan.orders.length}`);
      }
    } catch {
      setSurgeRows([]);
      setNote(ar.portfolioSurgeNone);
    } finally {
      setBusy(false);
    }
  };

  const buyFollowed = () => {
    setNote("");
    const bookNames = followed.filter((item) => allowedName(item.symbol, item.symbolName, shariahFilter));
    if (bookNames.length === 0) {
      setNote(ar.portfolioFollowedEmpty);
      return;
    }
    const selected = bookNames.filter((item) => chosen.includes(item.symbol));
    if (selected.length === 0) {
      setNote(ar.portfolioFollowedPick);
      return;
    }
    const priced = selected
      .map((item) => ({ symbol: item.symbol, name: shortCompanyName(item.symbolName), price: marks.get(item.symbol) ?? 0 }))
      .filter((item) => item.price > 0);
    if (priced.length === 0) {
      setNote(ar.portfolioFollowedPrice);
      return;
    }
    const openSymbols = book.positions.map((item) => item.symbol);
    if (percentMode) {
      const weighted = priced.map((item) => ({ ...item, percent: readPercent(percents[item.symbol] ?? "") }));
      const blank = weighted.some((item) => (percents[item.symbol] ?? "").trim() === "");
      if (blank || weighted.some((item) => item.percent == null)) {
        setNote(blank ? ar.portfolioPercentNeed : ar.portfolioPercentRange);
        return;
      }
      const plan = planPercentBuys({
        picks: weighted.map((item) => ({ ...item, percent: item.percent ?? 0 })),
        cash,
        openSymbols,
      });
      if (plan.status === "cash") setNote(ar.portfolioFollowedCash);
      else if (plan.status === "open") setNote(ar.portfolioFollowedOpen);
      else if (plan.status !== "ok") setNote(ar.portfolioPercentNeed);
      else {
        setBook((current) => applyTaggedBuys(current, plan.orders, FOLLOWED_SOURCE));
        setNote(plan.short ? ar.portfolioPercentPartial : `${ar.portfolioFollowedOk} ${plan.orders.length}`);
        setChosen([]);
      }
      return;
    }
    const typed = Number(allocation.replace(/,/g, ""));
    const plan = planGiftBuys({
      picks: priced,
      cash,
      allocation: Number.isFinite(typed) && typed > 0 ? typed : null,
      openSymbols,
    });
    if (plan.status === "cash") setNote(ar.portfolioFollowedCash);
    else if (plan.status === "open") setNote(ar.portfolioFollowedOpen);
    else if (plan.status !== "ok") setNote(ar.portfolioFollowedPick);
    else {
      setBook((current) => applyTaggedBuys(current, plan.orders, FOLLOWED_SOURCE));
      setNote(`${ar.portfolioFollowedOk} ${plan.orders.length}`);
      setChosen([]);
    }
  };

  const toggleChosen = (symbol: string) => {
    setChosen((current) => (current.includes(symbol) ? current.filter((item) => item !== symbol) : [...current, symbol]));
  };

  return (
    <section className="mx-auto w-full min-w-0 max-w-4xl overflow-hidden rounded-3xl border border-zinc-800 bg-zinc-950/70 p-4 text-right shadow-xl sm:p-6">
      <h2 className="text-xl font-bold text-zinc-50">{ar.railPortfolio}</h2>
      <p className="mt-1 text-sm text-zinc-400">{ar.portfolioHint}</p>

      <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
        <Stat label={ar.portfolioCash} value={money(cash)} />
        <Stat label={ar.portfolioValue} value={money(value)} />
        <Stat label={ar.portfolioPnl} value={`${money(pnl)} · ${pnlPct == null ? "—" : `${money(pnlPct)}%`}`} tone={pnl > 0 ? "up" : pnl < 0 ? "down" : "flat"} />
        <Stat label={ar.portfolioWin} value={wins == null ? "—" : `${money(wins)}%`} tone={wins != null && wins > 0 ? "up" : "flat"} />
        <label className="col-span-2 rounded-2xl border border-zinc-800 bg-zinc-950/60 p-3 sm:col-span-2">
          <span className="block text-[11px] text-zinc-500">{ar.portfolioCapital}</span>
          <span className="mt-1 flex gap-2">
            <input
              value={capitalDraft}
              onChange={(event) => setCapitalDraft(event.target.value)}
              inputMode="decimal"
              className="min-w-0 flex-1 rounded-xl border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-sm text-zinc-100"
            />
            <button type="button" onClick={saveCapital} className="rounded-xl border border-zinc-700 px-2 text-xs text-zinc-200">
              حفظ
            </button>
          </span>
        </label>
      </div>

      <div className="mt-4 rounded-2xl border border-emerald-500/30 bg-emerald-500/5 p-3">
        <label className="block text-[11px] text-zinc-400">{ar.portfolioAllocation}</label>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <input
            value={allocation}
            onChange={(event) => setAllocation(event.target.value)}
            inputMode="decimal"
            placeholder="توزيع النقد بالتساوي"
            className="min-w-0 flex-1 rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100"
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => void buyGift()}
            className="max-w-full whitespace-normal rounded-xl bg-emerald-600 px-3 py-2 text-center text-sm font-bold text-white disabled:opacity-60"
          >
            {ar.portfolioGiftBuy}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={buyAdvisor}
            className="max-w-full whitespace-normal rounded-xl bg-sky-600 px-3 py-2 text-center text-sm font-bold text-white disabled:opacity-60"
          >
            {ar.portfolioAdvisorBuy}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void buyClose()}
            className="max-w-full whitespace-normal rounded-xl bg-amber-600 px-3 py-2 text-center text-sm font-bold text-white disabled:opacity-60"
          >
            {ar.portfolioCloseBuy}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void buyPreopen()}
            className="max-w-full whitespace-normal rounded-xl bg-indigo-600 px-3 py-2 text-center text-sm font-bold text-white disabled:opacity-60"
          >
            {ar.portfolioPreopenBuy}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void buySurge()}
            className="max-w-full whitespace-normal rounded-xl bg-cyan-600 px-3 py-2 text-center text-sm font-bold text-white disabled:opacity-60"
          >
            {ar.portfolioSurgeBuy}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={buyFollowed}
            className="max-w-full whitespace-normal rounded-xl bg-teal-700 px-3 py-2 text-center text-sm font-bold text-white disabled:opacity-60"
          >
            {ar.portfolioFollowedBuy}
          </button>
        </div>
        <div className="mt-2 flex max-w-full justify-center">
          <button
            type="button"
            role="switch"
            aria-checked={percentMode}
            onClick={() => setPercentMode((value) => !value)}
            className={`max-w-full whitespace-normal rounded-full border px-3 py-1 text-center text-[12px] font-bold leading-5 ${
              percentMode ? "border-teal-300 bg-teal-700 text-white" : "border-zinc-700 bg-zinc-900 text-zinc-300"
            }`}
          >
            {ar.portfolioPercent}
          </button>
        </div>
        {percentMode ? <p className="mt-1 break-words text-center text-[11px] text-zinc-500">{ar.portfolioPercentHint}</p> : null}
        {closeRows.length ? (
          <ul className="mt-2 max-h-36 space-y-1 overflow-y-auto">
            {closeRows.map((pick) => (
              <li key={pick.symbol} className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-xs">
                <span className="min-w-0 break-words text-zinc-100">
                  {shortCompanyName(pick.name)} <span dir="ltr" className="font-mono text-zinc-400">{pick.symbol}</span>
                </span>
                <span className={`shrink-0 rounded-full px-2 py-0.5 font-bold ${pick.retest ? "num-up" : "text-zinc-400"}`}>
                  {pick.retest ? ar.portfolioCloseMet : ar.portfolioCloseMiss}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
        {preopenRows.length ? (
          <ul className="mt-2 max-h-36 space-y-1 overflow-y-auto">
            {preopenRows.map((pick) => (
              <li key={pick.symbol} className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-xs">
                <span className="min-w-0 break-words text-zinc-100">
                  {shortCompanyName(pick.name)} <span dir="ltr" className="font-mono text-zinc-400">{pick.symbol}</span>
                </span>
                <span className={`shrink-0 rounded-full px-2 py-0.5 font-bold ${pick.accumulation ? "num-up" : "text-zinc-400"}`}>
                  {pick.accumulation ? ar.portfolioPreopenMet : ar.portfolioPreopenMiss}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
        {surgeRows.length ? (
          <ul className="mt-2 max-h-36 space-y-1 overflow-y-auto">
            {surgeRows.map((pick) => (
              <li key={pick.symbol} className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-xs">
                <span className="min-w-0 break-words text-zinc-100">
                  {shortCompanyName(pick.name)} <span dir="ltr" className="font-mono text-zinc-400">{pick.symbol}</span>
                </span>
                <span className="shrink-0 rounded-full px-2 py-0.5 font-bold num-up">{ar.portfolioSurgeMet}</span>
              </li>
            ))}
          </ul>
        ) : null}
        {followed.length ? (
          <div className="mt-2 flex max-w-full flex-wrap justify-center gap-1">
            {followed.filter((item) => allowedName(item.symbol, item.symbolName, shariahFilter)).map((item) => {
              const on = chosen.includes(item.symbol);
              return (
                <span
                  key={item.symbol}
                  className={`inline-flex max-w-full items-center gap-1 rounded-full border px-1 py-0.5 ${
                    on ? "border-teal-300 bg-teal-700 text-white" : "border-zinc-700 bg-zinc-950 text-zinc-300"
                  }`}
                >
                  <button
                    type="button"
                    aria-pressed={on}
                    onClick={() => toggleChosen(item.symbol)}
                    className="max-w-full whitespace-normal px-1 py-0.5 text-center text-[11px] font-bold leading-4"
                  >
                    {shortCompanyName(item.symbolName)} <span dir="ltr">{item.symbol}</span>
                  </button>
                  {on && percentMode ? (
                    <input
                      value={percents[item.symbol] ?? ""}
                      onChange={(event) => setPercents((current) => ({ ...current, [item.symbol]: event.target.value }))}
                      inputMode="decimal"
                      aria-label={`${shortCompanyName(item.symbolName)} %`}
                      placeholder="%"
                      dir="ltr"
                      className="w-12 shrink-0 rounded-full border border-white/30 bg-zinc-950 px-1 py-0.5 text-center text-[11px] text-zinc-100"
                    />
                  ) : null}
                </span>
              );
            })}
          </div>
        ) : (
          <p className="mt-2 text-center text-[11px] text-zinc-500">{ar.portfolioFollowedEmpty}</p>
        )}
        {note ? <p className="mt-2 break-words text-center text-xs text-zinc-300">{note}</p> : null}
        <div className="mt-2 flex max-w-full justify-center">
          <button
            type="button"
            role="switch"
            aria-checked={autoExit}
            onClick={() => setAutoExit((value) => !value)}
            className={`max-w-full whitespace-normal rounded-full border px-3 py-1 text-center text-[12px] font-bold leading-5 ${
              autoExit ? "border-sky-300 bg-sky-600 text-white" : "border-zinc-700 bg-zinc-900 text-zinc-300"
            }`}
          >
            {ar.portfolioAutoExit} · {autoExit ? ar.portfolioAutoOn : ar.portfolioAutoOff}
          </button>
        </div>
      </div>

      <div className="mt-4 flex justify-end">
        <button type="button" onClick={reset} className="text-xs text-zinc-400 hover:text-rose-200">
          {ar.portfolioReset}
        </button>
      </div>

      <h3 className="mt-2 text-sm font-bold text-zinc-100">{ar.portfolioOpen}</h3>
      {book.positions.length === 0 ? (
        <p className="py-6 text-center text-sm text-zinc-500">{ar.portfolioEmpty}</p>
      ) : (
        <ul className="mt-2 space-y-2">
          {book.positions.map((item) => {
            const mark = marks.get(item.symbol);
            const price = mark != null && mark > 0 ? mark : item.entryPrice;
            const line = roundRiyal((price - item.entryPrice) * item.qty);
            return (
              <li key={item.id} className="rounded-2xl border border-zinc-800 bg-zinc-950/60 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CompanyName symbol={item.symbol} name={item.name} align="start" />
                  <GuidanceBadge report={reports[item.symbol] ?? null} symbol={item.symbol} />
                </div>
                <p className="mt-1 text-[11px] text-zinc-400">
                  {item.source} · {stamp(item.openedAt)}
                </p>
                <p className="mt-1 break-words text-xs text-zinc-200">
                  {ar.portfolioEntry} {money(item.entryPrice)} · {item.qty} · {ar.portfolioNow} {money(price)} ·{" "}
                  <span dir="ltr" className={`font-mono font-bold ${signedClass(line)}`}>
                    {money(line)}
                  </span>
                </p>
                {item.targetPrice != null || item.stopPrice != null ? (
                  <p className="mt-1 break-words text-[11px] text-zinc-300">
                    {item.targetPrice != null ? `${ar.portfolioTarget} ${money(item.targetPrice)}` : ""}
                    {item.targetPrice != null && price >= item.targetPrice ? ` · ${ar.portfolioHitTarget}` : ""}
                    {item.stopPrice != null ? ` · ${ar.portfolioStop} ${money(item.stopPrice)}` : ""}
                    {item.stopPrice != null && price <= item.stopPrice ? ` · ${ar.portfolioHitStop}` : ""}
                    {item.sellQty != null ? ` · ${ar.portfolioSellQty} ${item.sellQty}` : ""}
                  </p>
                ) : null}
                <div className="mt-2 flex max-w-full flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setBook((current) => closePosition(current, item.id, price))}
                    className="rounded-full border border-rose-400/40 px-3 py-1 text-[11px] text-rose-100"
                  >
                    {ar.portfolioSell}
                  </button>
                  <button
                    type="button"
                    onClick={() => setBook((current) => removePosition(current, item.id))}
                    className="rounded-full border border-zinc-600 px-3 py-1 text-[11px] text-zinc-200"
                  >
                    {ar.portfolioDelete} {shortCompanyName(item.name)}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <h3 className="mt-5 text-sm font-bold text-zinc-100">{ar.portfolioClosed}</h3>
      {book.closed.length === 0 ? (
        <p className="py-4 text-center text-sm text-zinc-500">{ar.portfolioEmpty}</p>
      ) : (
        <ul className="mt-2 space-y-2">
          {book.closed.map((item) => (
            <li key={`${item.id}-closed`} className="rounded-2xl border border-zinc-800 px-3 py-2 text-xs text-zinc-300">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CompanyName symbol={item.symbol} name={item.name} align="start" />
                <span dir="ltr" className={`font-mono font-bold ${signedClass(item.realized)}`}>
                  {money(item.realized)}
                </span>
              </div>
              <p className="mt-1 break-words text-[11px] text-zinc-500">
                {item.source}
                {item.exitReason ? ` · ${item.exitReason}` : ""} · {stamp(item.closedAt)}
              </p>
              <button
                type="button"
                onClick={() => setBook((current) => removeClosedTrade(current, item.id))}
                className="mt-2 max-w-full whitespace-normal rounded-full border border-zinc-600 px-3 py-1 text-[11px] text-zinc-200"
              >
                {ar.portfolioDelete} {shortCompanyName(item.name)}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function readPercent(raw: string): number | null {
  const value = Number(raw.replace(/[%٪,\s]/g, ""));
  if (!Number.isFinite(value) || value <= 0 || value > 100) return null;
  return value;
}

function allowedName(symbol: string, name: string, filter: ShariahFilter): boolean {
  return (
    passesShariahFilter(symbol, filter) &&
    !isUnlistedSymbol(symbol) &&
    !isBlockedSymbol(symbol, undefined, name) &&
    !isDebtInstrument(symbol, name) &&
    !name.includes("صندوق")
  );
}

function isCloseRecommendation(row: MarketRecommendation): boolean {
  if (row.scan_mode === "live") return false;
  if (row.scan_mode === "end_of_day") return true;
  return row.signal_type.includes("إغلاق") || row.signal_type.includes("اختراق");
}

function toPreopenPick(row: PreOpenRow): PreopenPick {
  const expected = Number(row.expected_open);
  const previous = Number(row.prev_close);
  const price = Number.isFinite(expected) && expected > 0 ? expected : previous;
  return {
    symbol: row.symbol,
    name: shortCompanyName(row.name || row.symbol),
    price: Number.isFinite(price) && price > 0 ? price : 0,
    accumulation: row.signal_kind === "accumulation" && row.score > 0,
  };
}

function toClosePick(row: MarketRecommendation): ClosePick {
  const entry = Number(row.entry_price);
  const close = Number(row.close_price);
  const target = Number(row.target_price);
  const stop = Number(row.stop_loss);
  const price = Number.isFinite(entry) && entry > 0 ? entry : close;
  return {
    symbol: row.symbol,
    name: shortCompanyName(row.name || row.symbol),
    price,
    retest: row.signal_kind === "bounce" || row.signal_type.includes("اختراق بعد اختبار"),
    target: Number.isFinite(target) && target > 0 ? target : undefined,
    stop: Number.isFinite(stop) && stop > 0 ? stop : undefined,
  };
}

function Stat({ label, value, tone = "flat" }: { label: string; value: string; tone?: "up" | "down" | "flat" }) {
  const color = tone === "up" ? "num-up" : tone === "down" ? "num-down" : "num-flat";
  return (
    <div className="min-w-0 rounded-2xl border border-zinc-800 bg-zinc-950/60 p-3">
      <p className="text-[11px] text-zinc-500">{label}</p>
      <p className={`mt-1 break-words text-sm font-bold ${color}`}>{value}</p>
    </div>
  );
}
