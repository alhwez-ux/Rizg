"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { CompanyName } from "@/components/CompanyName";
import { GuidanceBadge } from "@/components/GuidanceBadge";
import { LossFlag } from "@/components/LossFlag";
import { PureCrescent } from "@/components/PureCrescent";
import { StaleSnapshotBadge } from "@/components/StaleSnapshotBadge";
import { useConnectionGuard } from "@/hooks/useConnectionGuard";
import { useTapeLastPrices } from "@/hooks/useTapeLastPrices";
import { ar } from "@/lib/ar";
import { CATALOGUE_ADDITIONS_EVENT, catalogueFixedName, prepareCatalogueAdditions } from "@/lib/catalogueAdditions";
import {
  applyAutoExits,
  availableCash,
  averageCost,
  buyExactShares,
  buyAmountWithCommission,
  CATALOGUE_SOURCE,
  clearClosedTrades,
  COMMISSION_VAT,
  DEFAULT_CAPITAL,
  editOpenPosition,
  emptyBook,
  holdingPlan,
  marketValue,
  positionCost,
  readStoredBook,
  realizedPnl,
  removeClosedTrade,
  removePosition,
  roundRiyal,
  sellQuantity,
  setPositionAverage,
  setPositionLevels,
  setPositionQty,
  SNB_COMMISSION_RATE,
  totalPnl,
  totalPnlPercent,
  winRate,
  writeStoredBook,
  type PaperBook,
  type PaperPosition,
} from "@/lib/paperPortfolio";
import { startPortfolioSync, subscribeRemoteBook, subscribeSyncStatus, syncStatus, SYNC_STATUS_LABEL, type SyncStatus } from "@/lib/portfolioSync";
import { fetchLiveRadar } from "@/lib/liveRadar";
import { LISTED_COMPANIES, normalizeCompanyQuery } from "@/lib/listedCompanies";
import { isBlockedSymbol, isDebtInstrument, isUnlistedSymbol, passesShariahFilter, type ShariahFilter } from "@/lib/shariah";
import { shortCompanyName } from "@/lib/shortCompanyName";
import { catalogueCompanies } from "@/lib/stockCatalogue";
import type { GuidanceReading } from "@/lib/followedGuidance";

const AUTO_EXIT_KEY = "rizg-paper-auto-exit";
const SYNC_TONE: Record<SyncStatus, string> = {
  synced: "border-emerald-500/40 text-emerald-200",
  pending: "border-amber-500/40 text-amber-200",
  conflict: "border-rose-500/50 text-rose-200",
};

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
  const [percentMode, setPercentMode] = useState(false);
  const [percentDraft, setPercentDraft] = useState("");
  const [capitalDraft, setCapitalDraft] = useState(String(DEFAULT_CAPITAL));
  const [note, setNote] = useState("");
  const [autoExit, setAutoExit] = useState(true);
  const [reports, setReports] = useState<Record<string, GuidanceReading>>({});
  const [catalogueQuery, setCatalogueQuery] = useState("");
  const [shareQty, setShareQty] = useState("");
  const [picked, setPicked] = useState<{ symbol: string; name: string } | null>(null);
  const [catalogueTick, setCatalogueTick] = useState(0);
  const [sellDraft, setSellDraft] = useState<Record<string, string>>({});
  const [commissionPct, setCommissionPct] = useState("0.155");
  const [vatOn, setVatOn] = useState(true);
  const [sync, setSync] = useState<SyncStatus>(syncStatus);
  const [editing, setEditing] = useState<PaperPosition | null>(null);
  const { isConnected } = useConnectionGuard();
  const lastOrder = useRef<{ key: string; at: number } | null>(null);
  const symbols = useMemo(() => book.positions.map((item) => item.symbol), [book.positions]);
  const catalogue = useMemo(() => {
    const rows = catalogueCompanies(undefined, shariahFilter === "pure" ? "pure" : "all");
    return rows.filter((item) => allowedName(item.symbol, item.name, shariahFilter));
  }, [catalogueTick, shariahFilter]);
  const searchState = useMemo(() => searchCatalogue(catalogueQuery, catalogue, shariahFilter), [catalogue, catalogueQuery, shariahFilter]);
  const catalogueHits = picked ? [] : searchState.hits;
  const quoteSymbols = useMemo(
    () => [...new Set([...symbols, ...(picked ? [picked.symbol] : [])])],
    [picked, symbols],
  );
  const marks = useTapeLastPrices(quoteSymbols);

  useEffect(() => {
    const stored = readStoredBook();
    setBook(stored);
    setCapitalDraft(String(stored.capital));
    try {
      if (window.localStorage.getItem(AUTO_EXIT_KEY) === "0") setAutoExit(false);
    } catch {
      /* automatic selling stays on for this visit */
    }
    setReady(true);
    const stopSync = startPortfolioSync();
    const offStatus = subscribeSyncStatus(setSync);
    const offBook = subscribeRemoteBook((remote) => {
      setBook(remote);
      setCapitalDraft(String(remote.capital));
    });
    return () => {
      stopSync();
      offStatus();
      offBook();
    };
  }, []);

  useEffect(() => {
    if (ready) writeStoredBook(book);
  }, [book, ready]);

  useEffect(() => {
    prepareCatalogueAdditions();
    const refresh = () => setCatalogueTick((value) => value + 1);
    refresh();
    window.addEventListener(CATALOGUE_ADDITIONS_EVENT, refresh);
    return () => window.removeEventListener(CATALOGUE_ADDITIONS_EVENT, refresh);
  }, []);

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
  const feeRate = readCommissionPercent(commissionPct);
  const feeVat = vatOn ? COMMISSION_VAT : 0;
  const grossBook = roundRiyal(book.positions.reduce((sum, item) => sum + positionCost(item), 0));
  const grossWithFee = book.positions.reduce((sum, item) => sum + buyAmountWithCommission(positionCost(item), feeRate, feeVat), 0);
  const value = marketValue(book, marks);
  const pnl = totalPnl(book, marks);
  const pnlPct = totalPnlPercent(book, marks);
  const closedPnl = realizedPnl(book);
  const openPnl = roundRiyal(pnl - closedPnl);
  const wins = winRate(book);
  const total = roundRiyal(cash + value);

  const acceptOrder = (key: string) => {
    const now = Date.now();
    const last = lastOrder.current;
    if (last && last.key === key && now - last.at < 700) return false;
    lastOrder.current = { key, at: now };
    return true;
  };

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
    setPicked(null);
    setCatalogueQuery("");
    setShareQty("");
    setPercentDraft("");
    setEditing(null);
    setSellDraft({});
  };

  const clearClosed = () => {
    if (book.closed.length === 0) return;
    if (!window.confirm(ar.portfolioClearClosedAsk)) return;
    setBook((current) => clearClosedTrades(current));
  };

  const pickHit = (symbol: string, name: string) => {
    setPicked({ symbol, name: shortCompanyName(name) });
    setCatalogueQuery(`${shortCompanyName(name)} ${symbol}`);
    setNote("");
  };

  const addPicked = () => {
    setNote("");
    const chosen = picked ?? (catalogueHits.length === 1 ? catalogueHits[0] : null);
    if (!chosen) {
      setNote(searchState.ineligible ? ar.portfolioIneligible : ar.portfolioPickSearch);
      return;
    }
    if (!allowedName(chosen.symbol, chosen.name, shariahFilter)) {
      setNote(ar.portfolioIneligible);
      return;
    }
    if (!acceptOrder(`add:${chosen.symbol}`)) return;
    const price = marks.get(chosen.symbol) ?? 0;
    if (!(price > 0)) {
      setNote(ar.portfolioCataloguePrice);
      return;
    }
    const name = shortCompanyName(chosen.name);
    let shares: number | "blank" | "bad" = readShareCount(shareQty);
    if (percentMode && percentDraft.trim() !== "") {
      const percent = readPercent(percentDraft);
      if (percent == null) {
        setNote(ar.portfolioPercentRange);
        return;
      }
      const budget = roundRiyal((availableCash(book) * percent) / 100);
      const qty = Math.floor(budget / price);
      if (qty < 1) {
        setNote(ar.portfolioFollowedCash);
        return;
      }
      shares = qty;
    } else if (shares === "blank") {
      setNote(ar.portfolioShareNeed);
      return;
    } else if (shares === "bad") {
      setNote(ar.portfolioShareBad);
      return;
    }
    if (typeof shares !== "number") return;
    const preview = buyExactShares(book, { symbol: chosen.symbol, name, price }, shares, CATALOGUE_SOURCE);
    if (preview.status === "cash") {
      setNote(ar.portfolioCatalogueCash);
      return;
    }
    if (preview.status !== "ok") {
      setNote(ar.portfolioCataloguePrice);
      return;
    }
    setBook((current) => buyExactShares(current, { symbol: chosen.symbol, name, price }, shares as number, CATALOGUE_SOURCE).book);
    setPicked(null);
    setCatalogueQuery("");
    setShareQty("");
    setPercentDraft("");
    setNote(ar.portfolioAddOk);
  };

  const sellNow = (id: string, price: number) => {
    if (!acceptOrder(`sell:${id}`)) return;
    const parsed = readSellQty(sellDraft[id] ?? "");
    if (parsed === "bad") {
      setNote(ar.portfolioSellBad);
      return;
    }
    const preview = sellQuantity(book, id, price, parsed);
    if (preview.status !== "ok") {
      setNote(ar.portfolioSellBad);
      return;
    }
    setBook((current) => {
      const sold = sellQuantity(current, id, price, parsed);
      return sold.status === "ok" ? sold.book : current;
    });
    setSellDraft((current) => {
      if (!(id in current)) return current;
      const next = { ...current };
      delete next[id];
      return next;
    });
    setNote(ar.portfolioSoldOk);
  };

  const commitQty = (id: string, name: string, raw: string) => {
    const typedRaw = latinDigits(raw).replace(/[,\s]/g, "");
    const typed = typedRaw === "" ? Number.NaN : Number(typedRaw);
    if (!Number.isFinite(typed) || typed < 0 || Math.floor(typed) !== typed) {
      setNote(ar.portfolioEditBad);
      return;
    }
    if (typed < 1 && !window.confirm(`حذف ${name} من المحفظة؟`)) return;
    const preview = setPositionQty(book, id, typed);
    if (preview.status === "cash") {
      setNote("النقد المتاح لا يكفي لزيادة الكمية.");
      return;
    }
    if (preview.status === "skip") return;
    setBook((current) => setPositionQty(current, id, typed).book);
    setNote(preview.status === "removed" ? `حُذف ${name} من المحفظة.` : `عُدّلت كمية ${name} إلى ${Math.floor(typed)} سهم بنفس متوسط التكلفة.`);
  };

  const commitAverage = (id: string, raw: string) => {
    const typedRaw = latinDigits(raw).replace(/[,\s]/g, "").replace(/٫/g, ".");
    const typed = typedRaw === "" ? Number.NaN : Number(typedRaw);
    if (!Number.isFinite(typed) || !(typed > 0)) {
      setNote(ar.portfolioEditBad);
      return;
    }
    const preview = setPositionAverage(book, id, typed);
    if (preview.status === "cash") {
      setNote(ar.portfolioAvgCash);
      return;
    }
    if (preview.status === "skip") return;
    setBook((current) => setPositionAverage(current, id, typed).book);
  };

  const commitLevel = (id: string, field: "targetPrice" | "stopPrice", raw: string) => {
    const typedRaw = latinDigits(raw).replace(/[,\s]/g, "").replace(/٫/g, ".");
    if (typedRaw === "") {
      setBook((current) => setPositionLevels(current, id, { [field]: null }));
      return;
    }
    const typed = Number(typedRaw);
    if (!Number.isFinite(typed) || !(typed > 0)) {
      setNote(ar.portfolioEditBad);
      return;
    }
    setBook((current) => setPositionLevels(current, id, { [field]: typed }));
  };

  const saveEdit = (draft: EditDraft) => {
    if (!editing) return;
    const qtyRaw = latinDigits(draft.qty).replace(/[,\s]/g, "");
    const qty = qtyRaw === "" ? Number.NaN : Number(qtyRaw);
    const entryRaw = latinDigits(draft.entry).replace(/[,\s]/g, "").replace(/٫/g, ".");
    const entryPrice = entryRaw === "" ? Number.NaN : Number(entryRaw);
    const target = readOptionalPrice(draft.target);
    const stop = readOptionalPrice(draft.stop);
    if (!Number.isFinite(qty) || qty < 0 || Math.floor(qty) !== qty || !Number.isFinite(entryPrice) || !(entryPrice > 0) || target === "bad" || stop === "bad") {
      setNote(ar.portfolioEditBad);
      return;
    }
    const name = shortCompanyName(editing.name);
    if (qty < 1 && !window.confirm(`حذف ${name} من المحفظة؟`)) return;
    const preview = editOpenPosition(book, editing.id, {
      qty,
      entryPrice,
      targetPrice: target,
      stopPrice: stop,
    });
    if (preview.status === "cash") {
      setNote(ar.portfolioAvgCash);
      return;
    }
    if (preview.status === "bad") {
      setNote(ar.portfolioEditBad);
      return;
    }
    if (preview.status === "skip") return;
    setBook((current) => editOpenPosition(current, editing.id, { qty, entryPrice, targetPrice: target, stopPrice: stop }).book);
    setEditing(null);
    setNote(preview.status === "removed" ? `حُذف ${name} من المحفظة.` : `حُفظ تعديل ${name}.`);
  };

  return (
    <section
      data-portfolio
      className="w-full min-w-0 max-w-full overflow-x-hidden rounded-2xl border border-emerald-950 bg-zinc-950 text-center text-zinc-100 shadow-xl shadow-emerald-950/30"
    >
      <div className="h-0.5 bg-gradient-to-l from-emerald-800 via-amber-300 to-emerald-950" />
      <header className="border-b border-zinc-800 px-2 py-2 sm:px-3">
        <div className="flex flex-wrap items-center justify-between gap-1">
          <h2 className="flex items-center gap-2 text-lg font-bold leading-6 text-zinc-50">
            {ar.railPortfolio}
            <span data-sync-status={sync} role="status" className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${SYNC_TONE[sync]}`}>
              {SYNC_STATUS_LABEL[sync]}
            </span>
          </h2>
          <button type="button" onClick={reset} className="text-xs text-zinc-400 hover:text-rose-200">
            {ar.portfolioReset}
          </button>
        </div>
        <p className="mx-auto mt-0.5 max-w-3xl text-[11px] leading-4 text-zinc-500">{ar.portfolioHint}</p>
        <div className="mt-2 grid grid-cols-2 gap-px overflow-hidden rounded-xl bg-zinc-800 sm:grid-cols-3 xl:grid-cols-6">
          <Stat label={ar.portfolioCash} value={money(cash)} />
          <Stat label={ar.portfolioValue} value={money(value)} />
          <Stat label={ar.portfolioTotal} value={money(total)} accent />
          <Stat
            label={ar.portfolioPnlTotal}
            value={money(pnl)}
            detail={pnlPct == null ? "—" : `${money(pnlPct)}%`}
            tone={pnl > 0 ? "up" : pnl < 0 ? "down" : "flat"}
          />
          <Stat label={ar.portfolioWin} value={wins == null ? "—" : `${money(wins)}%`} tone={wins != null && wins > 0 ? "up" : "flat"} />
          <label className="flex min-w-0 flex-col justify-center bg-zinc-950 px-1.5 py-1.5">
            <span className="text-[10px] font-bold leading-3 text-zinc-500">{ar.portfolioCapital}</span>
            <span className="mt-0.5 flex min-w-0 items-center justify-center gap-1">
              <input
                value={capitalDraft}
                onChange={(event) => setCapitalDraft(event.target.value)}
                inputMode="decimal"
                aria-label={ar.portfolioCapital}
                dir="ltr"
                className="w-full min-w-0 max-w-[6.5rem] bg-transparent text-center font-mono text-sm font-bold text-zinc-50 outline-none"
              />
              <button type="button" onClick={saveCapital} className="shrink-0 rounded-lg border border-zinc-700 px-1.5 py-0.5 text-[10px] text-zinc-200">
                حفظ
              </button>
            </span>
          </label>
        </div>
        <div className="mt-1 grid grid-cols-2 gap-px overflow-hidden rounded-xl bg-zinc-800">
          <Stat label={ar.portfolioPnlOpen} value={money(openPnl)} tone={openPnl > 0 ? "up" : openPnl < 0 ? "down" : "flat"} />
          <Stat label={ar.portfolioPnlClosed} value={money(closedPnl)} tone={closedPnl > 0 ? "up" : closedPnl < 0 ? "down" : "flat"} />
        </div>
      </header>

      <div className="min-w-0 space-y-2 px-2 py-2 sm:px-3">
        <section className="min-w-0 overflow-hidden rounded-xl border border-emerald-900/60 bg-emerald-950/15 p-2">
          <h3 className="text-sm font-bold leading-5 text-amber-100">{ar.portfolioDesk}</h3>
          <div className="mt-1 flex min-w-0 flex-wrap items-center justify-center gap-1">
            <label className="flex min-w-0 items-center gap-1 text-[10px] leading-4 text-zinc-400">
              {ar.portfolioCommission}
              <input
                value={commissionPct}
                onChange={(event) => setCommissionPct(event.target.value)}
                inputMode="decimal"
                aria-label={ar.portfolioCommission}
                dir="ltr"
                className="w-16 min-w-0 rounded border border-zinc-700 bg-zinc-950 px-1 py-0.5 text-center font-mono text-[11px] text-zinc-100"
              />
            </label>
            <button
              type="button"
              role="switch"
              aria-checked={vatOn}
              onClick={() => setVatOn((value) => !value)}
              className={`max-w-full rounded-full border px-2 py-0.5 text-[10px] font-bold leading-4 ${
                vatOn ? "border-amber-300 bg-amber-700 text-white" : "border-zinc-700 bg-zinc-900 text-zinc-300"
              }`}
            >
              {ar.portfolioCommissionVat}
            </button>
          </div>
          <p className="mt-1 break-words text-[10px] leading-4 text-zinc-500">{ar.portfolioCommissionHint}</p>
          <div className="mt-1.5 flex flex-wrap items-center justify-center gap-1.5">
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
          {percentMode ? <p className="mt-1 break-words text-[11px] leading-4 text-zinc-500">{ar.portfolioPercentHint}</p> : null}

          <form
            className="mt-1.5 min-w-0 rounded-lg border border-amber-700/40 bg-zinc-950/80 p-2"
            onSubmit={(event) => {
              event.preventDefault();
              addPicked();
            }}
          >
            <div className="flex min-w-0 flex-wrap items-center justify-center gap-1">
              <input
                value={catalogueQuery}
                onChange={(event) => {
                  setCatalogueQuery(event.target.value);
                  setPicked(null);
                }}
                placeholder={ar.portfolioCatalogueSearch}
                aria-label={ar.portfolioCatalogueSearch}
                autoComplete="off"
                className="min-w-0 flex-1 rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-center text-base text-zinc-100 sm:text-sm"
              />
              <label className="flex shrink-0 items-center gap-1 text-[11px] font-bold leading-4 text-zinc-300">
                {ar.portfolioShares}
                <input
                  value={shareQty}
                  onChange={(event) => setShareQty(event.target.value)}
                  inputMode="numeric"
                  aria-label={ar.portfolioShares}
                  placeholder="—"
                  dir="ltr"
                  className="w-16 rounded-xl border border-zinc-800 bg-zinc-950 px-2 py-2 text-center font-mono text-sm text-zinc-100"
                />
              </label>
              {percentMode ? (
                <label className="flex shrink-0 items-center gap-1 text-[11px] font-bold leading-4 text-zinc-300">
                  {ar.portfolioPercentField}
                  <input
                    value={percentDraft}
                    onChange={(event) => setPercentDraft(event.target.value)}
                    inputMode="decimal"
                    aria-label={ar.portfolioPercentField}
                    placeholder="—"
                    dir="ltr"
                    className="w-16 rounded-xl border border-zinc-800 bg-zinc-950 px-2 py-2 text-center font-mono text-sm text-zinc-100"
                  />
                </label>
              ) : null}
              <button
                type="submit"
                className="min-h-9 shrink-0 rounded-xl bg-emerald-700 px-3 py-2 text-center text-sm font-bold text-white"
              >
                {ar.portfolioOk}
              </button>
            </div>
            {picked ? (
              <p className="mt-1 break-words text-[11px] leading-4 text-zinc-300">
                {ar.portfolioSelected}: {picked.name} <span dir="ltr" className="font-mono">{picked.symbol}</span>
                {marks.get(picked.symbol) ? ` · ${money(marks.get(picked.symbol) ?? null)}` : ""}
              </p>
            ) : null}
            {catalogueQuery.trim() && !picked && catalogueHits.length === 0 ? (
              <p className="mt-2 text-[11px] text-zinc-500">{searchState.ineligible ? ar.portfolioIneligible : ar.portfolioCatalogueEmpty}</p>
            ) : null}
            {catalogueHits.length ? (
              <ul className="mt-2 max-h-44 space-y-1 overflow-x-hidden overflow-y-auto">
                {catalogueHits.map((item) => (
                  <li key={item.symbol} className="min-w-0">
                    <button
                      type="button"
                      onClick={() => pickHit(item.symbol, item.name)}
                      className="flex w-full min-w-0 items-center justify-center gap-1 rounded-xl border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-center text-[12px] font-bold text-zinc-200"
                    >
                      <span className="min-w-0 break-words">{shortCompanyName(item.name)}</span>
                      <span dir="ltr" className="font-mono text-zinc-300">
                        {item.symbol}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </form>
          {note ? <p className="mt-2 break-words text-xs text-zinc-200">{note}</p> : null}
        </section>

        <section className="min-w-0">
          <h3 className="text-sm font-bold leading-5 text-zinc-100">{ar.portfolioOpen}</h3>
          <p className="text-[11px] leading-4 text-zinc-500">{ar.portfolioSellHint}</p>
          {book.positions.length ? (
            <div className="mt-1 grid grid-cols-2 gap-px overflow-hidden rounded-lg bg-zinc-800">
              <Stat label={ar.portfolioBuyPrice} value={money(grossBook)} />
              <Stat label={ar.portfolioBuyWithFee} value={money(roundRiyal(grossWithFee))} accent />
            </div>
          ) : null}
          {book.positions.length === 0 ? (
            <p className="py-2 text-sm text-zinc-500">{ar.portfolioEmpty}</p>
          ) : (
            <>
              <div className="mt-1 hidden min-w-0 max-w-full overflow-x-hidden md:block">
                <table data-portfolio-book className="w-full max-w-full">
                  <colgroup>
                    <col className="w-[11%]" />
                    <col className="w-[6%]" />
                    <col className="w-[8%]" />
                    <col className="w-[8%]" />
                    <col className="w-[7%]" />
                    <col className="w-[11%]" />
                    <col className="w-[7%]" />
                    <col className="w-[9%]" />
                    <col className="w-[10%]" />
                    <col className="w-[7%]" />
                    <col className="w-[6%]" />
                    <col className="w-[10%]" />
                  </colgroup>
                  <thead>
                    <tr>
                      {[
                        ar.portfolioCompany,
                        ar.portfolioSymbol,
                        ar.portfolioGuidance,
                        ar.portfolioBuyPrice,
                        ar.portfolioShares,
                        ar.portfolioBuyWithFee,
                        ar.portfolioNow,
                        ar.portfolioPnlPct,
                        ar.portfolioPnlAmount,
                        ar.portfolioTarget,
                        ar.portfolioStrict,
                        ar.portfolioAction,
                      ].map((label) => (
                        <th key={label} className="bg-zinc-900 text-[10px] font-bold leading-tight text-zinc-400">
                          {label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {book.positions.map((item) => {
                      const view = positionView(item, marks);
                      const allIn = buyAmountWithCommission(positionCost(item), feeRate, feeVat);
                      const plan = holdingPlan(item, view.price ?? 0);
                      const name = shortCompanyName(item.name);
                      return (
                        <tr key={item.id} className="odd:bg-zinc-900/40">
                          <td>
                            <p className="break-words text-[11px] font-bold leading-tight text-zinc-50">
                              {name}
                              <PureCrescent symbol={item.symbol} />
                              <LossFlag symbol={item.symbol} />
                            </p>
                            <p className="break-words text-[9px] leading-tight text-zinc-500">{item.source}</p>
                          </td>
                          <td dir="ltr" className="font-mono tabular-nums text-[11px] text-zinc-300">
                            {item.symbol}
                          </td>
                          <td>
                            <div className="flex justify-center overflow-hidden">
                              <GuidanceBadge report={reports[item.symbol] ?? null} symbol={item.symbol} className="max-w-full px-1 text-[9px]" />
                              {reports[item.symbol] ? null : <span className="text-[11px] text-zinc-600">—</span>}
                            </div>
                          </td>
                          <td>
                            <EditableCell
                              value={averageCost(item)}
                              display={money(averageCost(item))}
                              ariaLabel={`${ar.portfolioBuyPrice} ${name}`}
                              onCommit={(raw) => commitAverage(item.id, raw)}
                            />
                          </td>
                          <td>
                            <EditableCell
                              value={item.qty}
                              display={String(item.qty)}
                              ariaLabel={`${ar.portfolioQty} ${name}`}
                              onCommit={(raw) => commitQty(item.id, name, raw)}
                            />
                            {item.sellQty != null ? (
                              <p className="text-[9px] font-normal leading-tight text-zinc-500">
                                {ar.portfolioSellQty} {item.sellQty}
                              </p>
                            ) : null}
                          </td>
                          <td dir="ltr" className="font-mono tabular-nums text-[11px] font-bold text-amber-100">
                            {money(allIn)}
                          </td>
                          <td dir="ltr" className="font-mono tabular-nums text-[11px] font-bold text-zinc-100">
                            {money(view.price)}
                            <StaleSnapshotBadge symbol={item.symbol} />
                          </td>
                          <td dir="ltr" className={`font-mono tabular-nums text-[11px] font-bold ${pnlTone(view.pnlPct)}`}>
                            {view.pnlPct == null ? "—" : `${money(view.pnlPct)}%`}
                          </td>
                          <td dir="ltr" className={`font-mono tabular-nums text-[11px] font-bold ${pnlTone(view.pnl)}`}>
                            {money(view.pnl)}
                          </td>
                          <td>
                            <EditableCell
                              value={item.targetPrice ?? null}
                              display={item.targetPrice == null ? "—" : money(item.targetPrice)}
                              ariaLabel={`${ar.portfolioTarget} ${name}`}
                              tone={item.targetPrice == null ? undefined : "pnl-up"}
                              onCommit={(raw) => commitLevel(item.id, "targetPrice", raw)}
                            />
                            <PlanMeta
                              distance={plan.toSellPct}
                              distanceLabel={ar.portfolioToSell}
                              rr={plan.rr}
                              hot={view.price != null && item.targetPrice != null && view.price >= item.targetPrice}
                              hit={ar.portfolioHitTarget}
                              warn={plan.sellWarn ? ar.portfolioSellWarn : null}
                              up
                            />
                          </td>
                          <td>
                            <EditableCell
                              value={item.stopPrice ?? null}
                              display={item.stopPrice == null ? "—" : money(item.stopPrice)}
                              ariaLabel={`${ar.portfolioStop} ${name}`}
                              tone={item.stopPrice == null ? undefined : "pnl-down"}
                              onCommit={(raw) => commitLevel(item.id, "stopPrice", raw)}
                            />
                            <PlanMeta
                              distance={plan.toStopPct}
                              distanceLabel={ar.portfolioToStop}
                              hot={view.price != null && item.stopPrice != null && view.price <= item.stopPrice}
                              hit={ar.portfolioHitStop}
                              warn={plan.stopWarn ? ar.portfolioStopWarn : null}
                            />
                          </td>
                          <td>
                            <TradeActions
                              name={name}
                              draft={sellDraft[item.id] ?? ""}
                              onDraft={(next) => setSellDraft((current) => ({ ...current, [item.id]: next }))}
                              onSell={() => {
                                if (view.price == null || !(view.price > 0)) {
                                  setNote(ar.portfolioFollowedPrice);
                                  return;
                                }
                                sellNow(item.id, view.price);
                              }}
                              onDelete={() => setBook((current) => removePosition(current, item.id))}
                              onEdit={() => setEditing(item)}
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <ul className="mt-1 grid min-w-0 gap-1.5 md:hidden">
                {book.positions.map((item) => {
                  const view = positionView(item, marks);
                  const allIn = buyAmountWithCommission(positionCost(item), feeRate, feeVat);
                  const plan = holdingPlan(item, view.price ?? 0);
                  const name = shortCompanyName(item.name);
                  return (
                    <li key={item.id} className="min-w-0 overflow-hidden rounded-lg border border-zinc-700 bg-zinc-950">
                      <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5 border-b border-zinc-800 px-1.5 py-1">
                        <p className="min-w-0 break-words text-[13px] font-bold leading-4 text-zinc-50">
                          {name}
                          <PureCrescent symbol={item.symbol} />
                          <LossFlag symbol={item.symbol} />
                        </p>
                        <span dir="ltr" className="font-mono text-[11px] text-zinc-400">
                          {item.symbol}
                        </span>
                        <GuidanceBadge report={reports[item.symbol] ?? null} symbol={item.symbol} className="px-1.5 text-[10px]" />
                        <StaleSnapshotBadge symbol={item.symbol} />
                      </div>
                      <div className="grid grid-cols-2 gap-px bg-zinc-800">
                        <EditableHoldingCell
                          label={ar.portfolioBuyPrice}
                          value={averageCost(item)}
                          display={money(averageCost(item))}
                          onCommit={(raw) => commitAverage(item.id, raw)}
                        />
                        <EditableHoldingCell
                          label={ar.portfolioQty}
                          value={item.qty}
                          display={String(item.qty)}
                          detail={item.sellQty != null ? `${ar.portfolioSellQty} ${item.sellQty}` : undefined}
                          onCommit={(raw) => commitQty(item.id, name, raw)}
                        />
                        <HoldingCell label={ar.portfolioBuyWithFee} value={money(allIn)} />
                        <HoldingCell label={ar.portfolioPnlPct} value={view.pnlPct == null ? "—" : `${money(view.pnlPct)}%`} tone={pnlTone(view.pnlPct)} />
                        <HoldingCell label={ar.portfolioPnlAmount} value={money(view.pnl)} tone={pnlTone(view.pnl)} />
                        <HoldingCell label={ar.portfolioNow} value={money(view.price)} />
                        <EditableHoldingCell
                          label={ar.portfolioTarget}
                          value={item.targetPrice ?? null}
                          display={item.targetPrice == null ? "—" : money(item.targetPrice)}
                          tone={item.targetPrice == null ? undefined : "pnl-up"}
                          detail={planLine(plan.toSellPct, ar.portfolioToSell, plan.rr)}
                          warn={plan.sellWarn ? ar.portfolioSellWarn : undefined}
                          onCommit={(raw) => commitLevel(item.id, "targetPrice", raw)}
                        />
                        <EditableHoldingCell
                          label={ar.portfolioStop}
                          value={item.stopPrice ?? null}
                          display={item.stopPrice == null ? "—" : money(item.stopPrice)}
                          tone={item.stopPrice == null ? undefined : "pnl-down"}
                          detail={plan.toStopPct == null ? undefined : `${ar.portfolioToStop} ${money(plan.toStopPct)}%`}
                          warn={plan.stopWarn ? ar.portfolioStopWarn : undefined}
                          onCommit={(raw) => commitLevel(item.id, "stopPrice", raw)}
                        />
                        <HoldingCell label={ar.portfolioSource} value={item.source} numeric={false} wide />
                      </div>
                      <div className="border-t border-zinc-800 px-1 py-1">
                        <TradeActions
                          row
                          name={name}
                          draft={sellDraft[item.id] ?? ""}
                          onDraft={(next) => setSellDraft((current) => ({ ...current, [item.id]: next }))}
                          onSell={() => {
                            if (view.price == null || !(view.price > 0)) {
                              setNote(ar.portfolioFollowedPrice);
                              return;
                            }
                            sellNow(item.id, view.price);
                          }}
                          onDelete={() => setBook((current) => removePosition(current, item.id))}
                          onEdit={() => setEditing(item)}
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </section>

        {book.closed.length ? (
          <section className="min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <h3 className="text-sm font-bold leading-5 text-zinc-100">{ar.portfolioClosed}</h3>
              <button
                type="button"
                onClick={clearClosed}
                className="rounded-lg border border-rose-700/70 px-2 py-0.5 text-[11px] font-bold text-rose-200"
              >
                {ar.portfolioClearClosed}
              </button>
            </div>
            <div className="mt-1 hidden min-w-0 max-w-full overflow-x-hidden md:block">
              <table data-portfolio-book className="w-full max-w-full">
                <colgroup>
                  <col className="w-[22%]" />
                  <col className="w-[12%]" />
                  <col className="w-[24%]" />
                  <col className="w-[16%]" />
                  <col className="w-[16%]" />
                  <col className="w-[10%]" />
                </colgroup>
                <thead>
                  <tr>
                    {[ar.portfolioCompany, ar.portfolioSymbol, ar.portfolioSource, ar.portfolioPnlAmount, ar.portfolioWhen, ar.portfolioDelete].map((label) => (
                      <th key={`closed-${label}`} className="bg-zinc-900 text-[10px] font-bold leading-tight text-zinc-400">
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {book.closed.map((item) => (
                    <tr key={`${item.id}-closed`}>
                      <td className="break-words text-[11px] font-bold text-zinc-50">
                        {shortCompanyName(item.name)}
                        <PureCrescent symbol={item.symbol} />
                        <LossFlag symbol={item.symbol} />
                      </td>
                      <td dir="ltr" className="font-mono text-[11px] text-zinc-300">
                        {item.symbol}
                      </td>
                      <td className="break-words text-[10px] leading-tight text-zinc-400">
                        {item.source}
                        {item.exitReason ? ` · ${item.exitReason}` : ""}
                      </td>
                      <td dir="ltr" className={`font-mono text-[11px] font-bold ${pnlTone(item.realized)}`}>
                        {money(item.realized)}
                      </td>
                      <td className="text-[10px] leading-tight text-zinc-500">{stamp(item.closedAt)}</td>
                      <td>
                        <button
                          type="button"
                          onClick={() => setBook((current) => removeClosedTrade(current, item.id))}
                          aria-label={`${ar.portfolioDelete} ${shortCompanyName(item.name)}`}
                          className="w-full rounded border border-zinc-600 px-1 py-0.5 text-[10px] text-zinc-200"
                        >
                          {ar.portfolioDelete}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="mt-1 space-y-1 md:hidden">
              {book.closed.map((item) => (
                <li key={`${item.id}-closed-card`} className="overflow-hidden rounded-lg border border-zinc-700">
                  <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5 px-1.5 py-1 text-xs text-zinc-300">
                    <CompanyName symbol={item.symbol} name={item.name} />
                    <span dir="ltr" className={`font-mono font-bold ${pnlTone(item.realized)}`}>
                      {money(item.realized)}
                    </span>
                  </div>
                  <p className="break-words px-1.5 text-[11px] leading-4 text-zinc-500">
                    {item.source}
                    {item.exitReason ? ` · ${item.exitReason}` : ""} · {stamp(item.closedAt)}
                  </p>
                  <button
                    type="button"
                    onClick={() => setBook((current) => removeClosedTrade(current, item.id))}
                    className="m-1 max-w-full whitespace-normal rounded-full border border-zinc-600 px-2 py-0.5 text-[11px] text-zinc-200"
                  >
                    {ar.portfolioDelete} {shortCompanyName(item.name)}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
      {editing ? <EditHoldingModal position={editing} onCancel={() => setEditing(null)} onSave={saveEdit} /> : null}
    </section>
  );
}

type EditDraft = { qty: string; entry: string; target: string; stop: string };

function EditHoldingModal({
  position,
  onCancel,
  onSave,
}: {
  position: PaperPosition;
  onCancel: () => void;
  onSave: (draft: EditDraft) => void;
}) {
  const name = shortCompanyName(position.name);
  const [draft, setDraft] = useState<EditDraft>({
    qty: String(position.qty),
    entry: String(averageCost(position)),
    target: position.targetPrice == null ? "" : String(position.targetPrice),
    stop: position.stopPrice == null ? "" : String(position.stopPrice),
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3" role="dialog" aria-modal="true" aria-label={`${ar.portfolioEditTitle} ${name}`}>
      <form
        className="w-full max-w-sm rounded-2xl border border-zinc-700 bg-zinc-950 p-3 text-center shadow-xl"
        onSubmit={(event) => {
          event.preventDefault();
          onSave(draft);
        }}
      >
        <h3 className="text-sm font-bold text-zinc-50">
          {ar.portfolioEditTitle}
          <span className="ms-1 text-zinc-300">{name}</span>
          <span dir="ltr" className="ms-1 font-mono text-xs text-zinc-500">
            {position.symbol}
          </span>
        </h3>
        <div className="mt-2 grid grid-cols-2 gap-2">
          <EditField label={ar.portfolioQty} value={draft.qty} onChange={(qty) => setDraft((current) => ({ ...current, qty }))} />
          <EditField label={ar.portfolioBuyPrice} value={draft.entry} onChange={(entry) => setDraft((current) => ({ ...current, entry }))} />
          <EditField label={ar.portfolioTarget} value={draft.target} onChange={(target) => setDraft((current) => ({ ...current, target }))} />
          <EditField label={ar.portfolioStop} value={draft.stop} onChange={(stop) => setDraft((current) => ({ ...current, stop }))} />
        </div>
        <div className="mt-3 flex items-center justify-center gap-2">
          <button type="submit" className="rounded-lg bg-sky-700 px-3 py-1.5 text-xs font-bold text-white">
            {ar.portfolioEditSave}
          </button>
          <button type="button" onClick={onCancel} className="rounded-lg border border-zinc-600 px-3 py-1.5 text-xs text-zinc-200">
            {ar.portfolioEditCancel}
          </button>
        </div>
      </form>
    </div>
  );
}

function EditField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className="min-w-0">
      <span className="block text-[10px] font-bold leading-4 text-zinc-400">{label}</span>
      <input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        inputMode="decimal"
        aria-label={label}
        dir="ltr"
        className="mt-0.5 w-full min-w-0 rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-center font-mono text-sm text-zinc-100"
      />
    </label>
  );
}

function searchCatalogue(
  query: string,
  catalogue: { symbol: string; name: string }[],
  filter: ShariahFilter,
): { hits: { symbol: string; name: string }[]; ineligible: boolean } {
  const raw = query.trim();
  if (!raw) return { hits: [], ineligible: false };
  const needle = normalizeCompanyQuery(raw);
  const tickerNeedle = latinDigits(raw).trim();
  const hits = catalogue
    .filter((item) => {
      const name = shortCompanyName(item.name);
      const listed = LISTED_COMPANIES.find((row) => row.symbol === item.symbol);
      const english = listed?.nameEn ? normalizeCompanyQuery(listed.nameEn) : "";
      return (
        item.symbol.includes(tickerNeedle) ||
        normalizeCompanyQuery(item.name).includes(needle) ||
        normalizeCompanyQuery(name).includes(needle) ||
        (english !== "" && english.includes(needle))
      );
    })
    .sort((left, right) => {
      const leftExact = left.symbol === tickerNeedle ? 0 : 1;
      const rightExact = right.symbol === tickerNeedle ? 0 : 1;
      return leftExact - rightExact || left.symbol.localeCompare(right.symbol);
    })
    .slice(0, 8);
  if (hits.length) return { hits, ineligible: false };
  const blocked = LISTED_COMPANIES.some((item) => {
    const name = catalogueFixedName(item.symbol) || item.name;
    const matches =
      item.symbol.includes(tickerNeedle) ||
      normalizeCompanyQuery(name).includes(needle) ||
      (item.nameEn ? normalizeCompanyQuery(item.nameEn).includes(needle) : false);
    return matches && !allowedName(item.symbol, name, filter);
  });
  return { hits: [], ineligible: blocked };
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

const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";

function latinDigits(value: string): string {
  return value.replace(/[٠-٩]/g, (digit) => String(ARABIC_DIGITS.indexOf(digit)));
}

function readSellQty(raw: string): number | null | "bad" {
  if (raw.trim() === "") return null;
  const value = Number(latinDigits(raw).replace(/[,٪%\s]/g, ""));
  if (!Number.isFinite(value) || value <= 0) return "bad";
  return value;
}

function positionView(item: PaperPosition, marks: ReadonlyMap<string, number>) {
  const mark = marks.get(item.symbol);
  const price = mark != null && mark > 0 ? mark : null;
  const costBasis = positionCost(item);
  const pnl = price == null ? null : roundRiyal(roundRiyal(price * item.qty) - costBasis);
  const pnlPct = pnl == null || !(costBasis > 0) ? null : roundRiyal((pnl / costBasis) * 100);
  return { price, pnl, pnlPct };
}

function TradeActions({
  name,
  draft,
  onDraft,
  onSell,
  onDelete,
  onEdit,
  row = false,
}: {
  name: string;
  draft: string;
  onDraft: (value: string) => void;
  onSell: () => void;
  onDelete: () => void;
  onEdit: () => void;
  row?: boolean;
}) {
  const fit = row ? "w-16 max-w-full" : "w-full";
  return (
    <div className={row ? "flex min-w-0 flex-wrap items-center justify-center gap-1" : "flex min-w-0 flex-col items-stretch gap-0.5"}>
      <input
        value={draft}
        onChange={(event) => onDraft(event.target.value)}
        inputMode="decimal"
        placeholder={ar.portfolioSellAll}
        aria-label={`${ar.portfolioSellQty} ${name}`}
        dir="ltr"
        className={`${fit} min-w-0 rounded border border-zinc-700 bg-zinc-950 px-0.5 py-0.5 text-center text-[10px] text-zinc-100`}
      />
      <button
        type="button"
        onClick={onSell}
        className={`${fit} min-w-0 rounded bg-rose-700 px-0.5 py-0.5 text-[10px] font-bold leading-4 text-white`}
      >
        {ar.portfolioSell}
      </button>
      <button
        type="button"
        onClick={onEdit}
        aria-label={`${ar.portfolioEdit} ${name}`}
        className={`${fit} min-w-0 rounded border border-sky-600 px-0.5 py-0.5 text-[10px] leading-4 text-sky-200`}
      >
        {ar.portfolioEdit}
      </button>
      <button
        type="button"
        onClick={onDelete}
        aria-label={`${ar.portfolioDelete} ${name}`}
        className={`${fit} min-w-0 rounded border border-zinc-600 px-0.5 py-0.5 text-[10px] leading-4 text-zinc-200`}
      >
        {ar.portfolioDelete}
      </button>
    </div>
  );
}

function pnlTone(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value) || value === 0) return "text-zinc-200";
  return value > 0 ? "pnl-up" : "pnl-down";
}

function readPercent(raw: string): number | null {
  const value = Number(latinDigits(raw).replace(/[%٪,\s]/g, ""));
  if (!Number.isFinite(value) || value <= 0 || value > 100) return null;
  return value;
}

function readShareCount(raw: string): number | "blank" | "bad" {
  const trimmed = latinDigits(raw).trim().replace(/,/g, "");
  if (!trimmed) return "blank";
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value < 1 || Math.floor(value) !== value) return "bad";
  return value;
}

function readOptionalPrice(raw: string): number | null | "bad" {
  const typed = latinDigits(raw).replace(/[,\s]/g, "").replace(/٫/g, ".").trim();
  if (!typed) return null;
  const value = Number(typed);
  if (!Number.isFinite(value) || !(value > 0)) return "bad";
  return value;
}

function readCommissionPercent(raw: string): number {
  const trimmed = raw.trim();
  if (!trimmed) return SNB_COMMISSION_RATE;
  const value = Number(latinDigits(trimmed).replace(/[%٪,\s]/g, ""));
  if (!Number.isFinite(value) || value < 0) return SNB_COMMISSION_RATE;
  return value / 100;
}

function planLine(distance: number | null, label: string, rr: number | null): string | undefined {
  const bits = [
    distance == null ? null : `${label} ${money(distance)}%`,
    rr == null ? null : `${ar.portfolioRr} ${money(rr)}`,
  ].filter(Boolean);
  return bits.length ? bits.join(" · ") : undefined;
}

function parseDraftNumber(raw: string): string {
  return latinDigits(raw).trim();
}

function EditableCell({
  value,
  display,
  ariaLabel,
  tone,
  onCommit,
}: {
  value: number | null;
  display: string;
  ariaLabel: string;
  tone?: string;
  onCommit: (raw: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const skipBlur = useRef(false);
  const skipStart = useRef(false);
  const start = () => {
    if (skipStart.current) {
      skipStart.current = false;
      return;
    }
    setDraft(value == null ? "" : String(value));
    setEditing(true);
  };
  const finish = (save: boolean) => {
    skipStart.current = true;
    setEditing(false);
    if (save) onCommit(parseDraftNumber(draft));
  };
  if (!editing) {
    return (
      <button
        type="button"
        data-portfolio-edit
        aria-label={ariaLabel}
        onClick={start}
        onFocus={start}
        className={`w-full min-w-0 bg-transparent font-mono tabular-nums text-[11px] font-bold ${tone ?? "text-zinc-100"}`}
      >
        {display}
      </button>
    );
  }
  return (
    <input
      autoFocus
      data-portfolio-edit
      value={draft}
      aria-label={ariaLabel}
      inputMode="decimal"
      dir="ltr"
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => {
        if (skipBlur.current) {
          skipBlur.current = false;
          return;
        }
        finish(true);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          (event.currentTarget as HTMLInputElement).blur();
        } else if (event.key === "Escape") {
          event.preventDefault();
          skipBlur.current = true;
          finish(false);
        }
      }}
      className="w-full min-w-0 rounded border border-sky-600 bg-zinc-950 px-0.5 py-0.5 text-center font-mono tabular-nums text-[11px] font-bold text-zinc-100"
    />
  );
}

function EditableHoldingCell({
  label,
  value,
  display,
  detail,
  warn,
  tone,
  onCommit,
}: {
  label: string;
  value: number | null;
  display: string;
  detail?: string;
  warn?: string;
  tone?: string;
  onCommit: (raw: string) => void;
}) {
  return (
    <div data-holding-cell>
      <p className="text-[9px] leading-3 text-zinc-500">{label}</p>
      <EditableCell value={value} display={display} ariaLabel={label} tone={tone} onCommit={onCommit} />
      {detail ? <p className="font-mono tabular-nums text-[9px] leading-3 text-zinc-500">{detail}</p> : null}
      {warn ? <p className="text-[9px] leading-3 text-amber-300">{warn}</p> : null}
    </div>
  );
}

function PlanMeta({
  distance,
  distanceLabel,
  rr,
  hot,
  hit,
  warn,
  up = false,
}: {
  distance: number | null;
  distanceLabel: string;
  rr?: number | null;
  hot: boolean;
  hit: string;
  warn: string | null;
  up?: boolean;
}) {
  const color = up ? "pnl-up" : "pnl-down";
  return (
    <div className="text-center">
      {distance != null ? (
        <p dir="ltr" className="font-mono tabular-nums text-[9px] leading-3 text-zinc-500">
          {distanceLabel} {money(distance)}%
        </p>
      ) : null}
      {rr != null ? (
        <p dir="ltr" className="font-mono tabular-nums text-[9px] leading-3 text-zinc-400">
          {ar.portfolioRr} {money(rr)}
        </p>
      ) : null}
      {hot ? <span className={`block text-[9px] leading-3 ${color}`}>{hit}</span> : null}
      {warn ? <p className="text-[9px] leading-3 text-amber-300">{warn}</p> : null}
    </div>
  );
}

function HoldingCell({
  label,
  value,
  detail,
  tone,
  numeric = true,
  wide = false,
}: {
  label: string;
  value: string;
  detail?: string;
  tone?: string;
  numeric?: boolean;
  wide?: boolean;
}) {
  return (
    <div data-holding-cell className={wide ? "col-span-2" : undefined}>
      <p className="text-[9px] leading-3 text-zinc-500">{label}</p>
      <p dir={numeric ? "ltr" : undefined} className={`break-words text-[12px] font-bold leading-4 ${numeric ? "font-mono tabular-nums" : ""} ${tone ?? "text-zinc-100"}`}>
        {value}
      </p>
      {detail ? <p className="text-[9px] leading-3 text-zinc-500">{detail}</p> : null}
    </div>
  );
}

function Stat({
  label,
  value,
  detail,
  tone = "flat",
  accent = false,
}: {
  label: string;
  value: string;
  detail?: string;
  tone?: "up" | "down" | "flat";
  accent?: boolean;
}) {
  const color = tone === "up" ? "pnl-up" : tone === "down" ? "pnl-down" : accent ? "text-amber-100" : "text-zinc-50";
  return (
    <div className={`min-w-0 px-1.5 py-1.5 text-center ${accent ? "bg-emerald-950" : "bg-zinc-950"}`}>
      <p className="text-[10px] font-bold leading-3 text-zinc-500">{label}</p>
      <p dir="ltr" className={`mt-0.5 break-words font-mono text-[13px] font-bold leading-4 ${color}`}>
        {value}
      </p>
      {detail ? (
        <p dir="ltr" className={`font-mono text-[11px] font-bold ${color}`}>
          {detail}
        </p>
      ) : null}
    </div>
  );
}
