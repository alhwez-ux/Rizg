"use client";

import { useEffect, useMemo, useState } from "react";

import { CompanyName } from "@/components/CompanyName";
import { GuidanceBadge } from "@/components/GuidanceBadge";
import { useConnectionGuard } from "@/hooks/useConnectionGuard";
import { useTapeLastPrices } from "@/hooks/useTapeLastPrices";
import { ar } from "@/lib/ar";
import type { GuidanceReading } from "@/lib/followedGuidance";
import { fetchLiveRadar } from "@/lib/liveRadar";
import {
  applyAdvisorBuys,
  applyAutoExits,
  applyGiftBuys,
  availableCash,
  closePosition,
  DEFAULT_CAPITAL,
  emptyBook,
  marketValue,
  PAPER_KEY,
  planAdvisorBuys,
  planGiftBuys,
  readAdvisorOrders,
  roundRiyal,
  totalPnl,
  totalPnlPercent,
  winRate,
  type PaperBook,
} from "@/lib/paperPortfolio";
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
  const [capitalDraft, setCapitalDraft] = useState(String(DEFAULT_CAPITAL));
  const [note, setNote] = useState("");
  const [autoExit, setAutoExit] = useState(true);
  const [busy, setBusy] = useState(false);
  const [reports, setReports] = useState<Record<string, GuidanceReading>>({});
  const { isConnected } = useConnectionGuard();
  const symbols = useMemo(() => book.positions.map((item) => item.symbol), [book.positions]);
  const marks = useTapeLastPrices(symbols);

  useEffect(() => {
    const stored = readBook();
    setBook(stored);
    setCapitalDraft(String(stored.capital));
    try {
      if (window.localStorage.getItem(AUTO_EXIT_KEY) === "0") setAutoExit(false);
    } catch {
      /* automatic selling stays on for this visit */
    }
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
        </div>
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
                <button
                  type="button"
                  onClick={() => setBook((current) => closePosition(current, item.id, price))}
                  className="mt-2 rounded-full border border-rose-400/40 px-3 py-1 text-[11px] text-rose-100"
                >
                  {ar.portfolioSell}
                </button>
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
            </li>
          ))}
        </ul>
      )}
    </section>
  );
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
