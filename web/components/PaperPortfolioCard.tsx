"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { CompanyName } from "@/components/CompanyName";
import { GuidanceBadge } from "@/components/GuidanceBadge";
import { LossFlag } from "@/components/LossFlag";
import { PureCrescent } from "@/components/PureCrescent";
import { StaleSnapshotBadge } from "@/components/StaleSnapshotBadge";
import { useConnectionGuard } from "@/hooks/useConnectionGuard";
import { readFollowedCompanies } from "@/hooks/useMarketRadarList";
import { useTapeLastPrices } from "@/hooks/useTapeLastPrices";
import { fetchAmdRadar } from "@/lib/amdRadar";
import { apiFetch } from "@/lib/api";
import { ar } from "@/lib/ar";
import { fetchBosQuality } from "@/lib/bosQuality";
import { fetchFvgRadar } from "@/lib/fvgRadar";
import { CATALOGUE_ADDITIONS_EVENT, prepareCatalogueAdditions } from "@/lib/catalogueAdditions";
import { followedGuidance, GUIDANCE_SAFE_ENTRY, type GuidanceReading } from "@/lib/followedGuidance";
import { fetchLiveRadar } from "@/lib/liveRadar";
import {
  anotherLot,
  averageCost,
  buyExactShares,
  fillExactShares,
  applyAdvisorBuys,
  applyAutoExits,
  applyGiftBuys,
  applyTaggedBuys,
  availableCash,
  CATALOGUE_SOURCE,
  CLOSE_SOURCE,
  holdingPlan,
  removeClosedTrade,
  removePosition,
  positionCost,
  setPositionAverage,
  setPositionLevels,
  setPositionQty,
  DEFAULT_CAPITAL,
  emptyBook,
  FOLLOWED_SOURCE,
  SAFE_SOURCE,
  marketValue,
  readStoredBook,
  writeStoredBook,
  realizedPnl,
  planAdvisorBuys,
  planBalancedBudgetBuys,
  planCloseBuys,
  planPreopenBuys,
  planSurgeBuys,
  PREOPEN_SOURCE,
  SURGE_SOURCE,
  planGiftBuys,
  planPercentBuys,
  readAdvisorOrders,
  buyAmountWithCommission,
  COMMISSION_VAT,
  roundRiyal,
  sellQuantity,
  SNB_COMMISSION_RATE,
  STRATEGY_SOURCE,
  totalPnl,
  totalPnlPercent,
  winRate,
  type AdvisorBuyOrder,
  type BalancedPick,
  type ClosePick,
  type GiftBuyPick,
  type PaperPosition,
  type PreopenPick,
  type SurgePick,
  type PaperBook,
} from "@/lib/paperPortfolio";
import { startPortfolioSync, subscribeRemoteBook, subscribeSyncStatus, syncStatus, SYNC_STATUS_LABEL, type SyncStatus } from "@/lib/portfolioSync";
import { buildStrategyRows, parseLiquidityBook, strategyEntryBuy, strategyPriceTone, type LiquidityPrint } from "@/lib/rizgStrategy";
import { catalogueCompanies } from "@/lib/stockCatalogue";
import { fetchPreOpenScan, type PreOpenRow } from "@/lib/preopen";
import { collectSurgeQuotes } from "@/lib/notifications";
import { fetchMarketRecommendations, type MarketRecommendation } from "@/lib/recommendations";
import { isPostCloseSession, isPreOpenSession, isSurgeSession } from "@/lib/tasiClock";
import { isBlockedSymbol, isDebtInstrument, isUnlistedSymbol, passesShariahFilter, type ShariahFilter } from "@/lib/shariah";
import { shortCompanyName } from "@/lib/shortCompanyName";
import { fetchWeeklyGift } from "@/lib/weeklyGift";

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
  const [giftRows, setGiftRows] = useState<GiftBuyPick[]>([]);
  const [advisorRows, setAdvisorRows] = useState<AdvisorBuyOrder[]>([]);
  const [safeRows, setSafeRows] = useState<GiftBuyPick[]>([]);
  const [catalogueQuery, setCatalogueQuery] = useState("");
  const [shareQty, setShareQty] = useState("");
  const [catalogueChosen, setCatalogueChosen] = useState<string[]>([]);
  const [catalogueTick, setCatalogueTick] = useState(0);
  const [strategyRows, setStrategyRows] = useState<BalancedPick[]>([]);
  const [strategyChosen, setStrategyChosen] = useState<string[]>([]);
  const [strategyBalance, setStrategyBalance] = useState<{ allocated: number; remainder: number; total: number } | null>(null);
  const [sellDraft, setSellDraft] = useState<Record<string, string>>({});
  const [commissionPct, setCommissionPct] = useState("0.155");
  const [vatOn, setVatOn] = useState(true);
  const [sync, setSync] = useState<SyncStatus>(syncStatus);
  const { isConnected } = useConnectionGuard();
  const symbols = useMemo(() => book.positions.map((item) => item.symbol), [book.positions]);
  const catalogue = useMemo(() => {
    const rows = catalogueCompanies(undefined, shariahFilter === "pure" ? "pure" : "all");
    return rows.filter((item) => allowedName(item.symbol, item.name, shariahFilter));
  }, [catalogueTick, shariahFilter]);
  const catalogueHits = useMemo(() => {
    const query = catalogueQuery.trim();
    if (!query) return [];
    return catalogue
      .filter((item) => {
        const name = shortCompanyName(item.name);
        const needle = latinDigits(query);
        return item.symbol.includes(needle) || item.name.includes(query) || name.includes(query);
      })
      .slice(0, 12);
  }, [catalogue, catalogueQuery]);
  const quoteSymbols = useMemo(
    () => [
      ...new Set([
        ...symbols,
        ...followed.map((item) => item.symbol),
        ...catalogueHits.map((item) => item.symbol),
        ...catalogueChosen,
      ]),
    ],
    [catalogueChosen, catalogueHits, followed, symbols],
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
    setFollowed(readFollowedCompanies());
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

  useEffect(() => {
    if (!ready || !isConnected) return;
    let alive = true;
    void (async () => {
      try {
        const payload = await fetchWeeklyGift(shariahFilter === "pure");
        const picks = giftPicks(payload?.picks ?? [], shariahFilter);
        if (alive) setGiftRows(picks);
      } catch {
        if (alive) setGiftRows([]);
      }
    })();
    setAdvisorRows(advisorPicks(readAdvisorOrders(), shariahFilter));
    return () => {
      alive = false;
    };
  }, [isConnected, ready, shariahFilter]);

  useEffect(() => {
    if (!ready || !isConnected || !isPostCloseSession()) return;
    let alive = true;
    void (async () => {
      try {
        const payload = await fetchMarketRecommendations();
        const picks = payload.data
          .filter(isCloseRecommendation)
          .map(toClosePick)
          .filter((pick) => allowedName(pick.symbol, pick.name, shariahFilter));
        if (alive) setCloseRows(picks);
      } catch {
        if (alive) setCloseRows([]);
      }
    })();
    return () => {
      alive = false;
    };
  }, [isConnected, ready, shariahFilter]);

  useEffect(() => {
    if (!ready || !isConnected || followed.length === 0) {
      setSafeRows([]);
      return;
    }
    let alive = true;
    void safeEntryPicks(followed, shariahFilter, marks).then((rows) => {
      if (alive) setSafeRows(rows);
    });
    return () => {
      alive = false;
    };
  }, [followed, isConnected, marks, ready, shariahFilter]);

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
      const picks = giftPicks(payload?.picks ?? [], shariahFilter);
      setGiftRows(picks);
      const typed = Number(allocation.replace(/,/g, ""));
      const plan = planGiftBuys({
        picks,
        cash,
        allocation: Number.isFinite(typed) && typed > 0 ? typed : null,
        openSymbols: [],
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
    const picks = advisorPicks(readAdvisorOrders(), shariahFilter);
    setAdvisorRows(picks);
    const plan = planAdvisorBuys({
      orders: picks,
      cash,
      openSymbols: [],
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
        openSymbols: [],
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
        openSymbols: [],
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
        openSymbols: [],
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
        openSymbols: [],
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
      openSymbols: [],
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

  const buySafe = async () => {
    setBusy(true);
    setNote("");
    try {
      const picks = await safeEntryPicks(followed, shariahFilter, marks);
      setSafeRows(picks);
      const typed = Number(allocation.replace(/,/g, ""));
      const plan = planGiftBuys({
        picks,
        cash,
        allocation: Number.isFinite(typed) && typed > 0 ? typed : null,
        openSymbols: [],
      });
      if (plan.status === "none") setNote(ar.portfolioSafeNone);
      else if (plan.status === "cash") setNote(ar.portfolioSafeCash);
      else if (plan.status === "open") setNote(ar.portfolioSafeOpen);
      else {
        setBook((current) => applyTaggedBuys(current, plan.orders, SAFE_SOURCE));
        setNote(`${ar.portfolioSafeOk} ${plan.orders.length}`);
      }
    } catch {
      setNote(ar.portfolioSafeNone);
    } finally {
      setBusy(false);
    }
  };

  const toggleChosen = (symbol: string) => {
    setChosen((current) => (current.includes(symbol) ? current.filter((item) => item !== symbol) : [...current, symbol]));
  };

  const lastOrder = useRef<{ key: string; at: number } | null>(null);

  const acceptOrder = (key: string) => {
    const now = Date.now();
    const last = lastOrder.current;
    if (last && last.key === key && now - last.at < 700) return false;
    lastOrder.current = { key, at: now };
    return true;
  };

  const lotBudget = () => {
    const typed = Number(allocation.replace(/,/g, ""));
    return Number.isFinite(typed) && typed > 0 ? typed : null;
  };

  const addNamed = (symbol: string) => {
    if (!acceptOrder(`followed:${symbol}`)) return;
    const item = followed.find((row) => row.symbol === symbol);
    if (!item || !allowedName(item.symbol, item.symbolName, shariahFilter)) return;
    const price = marks.get(symbol) ?? 0;
    if (!(price > 0)) {
      setNote(ar.portfolioFollowedPrice);
      return;
    }
    const name = shortCompanyName(item.symbolName);
    if (percentMode) {
      const percent = readPercent(percents[symbol] ?? "");
      const blank = (percents[symbol] ?? "").trim() === "";
      if (blank || percent == null) {
        setNote(blank ? ar.portfolioPercentNeed : ar.portfolioPercentRange);
        return;
      }
      const plan = planPercentBuys({
        picks: [{ symbol, name, price, percent }],
        cash,
        openSymbols: [],
      });
      if (plan.status === "cash") setNote(ar.portfolioFollowedCash);
      else if (plan.status !== "ok") setNote(ar.portfolioPercentNeed);
      else {
        setBook((current) => applyTaggedBuys(current, plan.orders, FOLLOWED_SOURCE));
        setNote(plan.short ? ar.portfolioPercentPartial : `${ar.portfolioFollowedOk} 1`);
      }
      return;
    }
    const typed = Number(allocation.replace(/,/g, ""));
    let status = "";
    setBook((current) => {
      const added = anotherLot(current, { symbol, name, price }, Number.isFinite(typed) && typed > 0 ? typed : null, FOLLOWED_SOURCE);
      status = added.status;
      return added.status === "ok" ? added.book : current;
    });
    if (status === "cash") setNote(ar.portfolioFollowedCash);
    else if (status !== "ok") setNote(ar.portfolioFollowedPrice);
    else setNote(`${ar.portfolioFollowedOk} 1`);
  };

  const buyGiftOne = (pick: GiftBuyPick) => {
    if (!acceptOrder(`gift:${pick.symbol}`)) return;
    let status = "";
    setBook((current) => {
      const plan = planGiftBuys({ picks: [pick], cash: availableCash(current), allocation: lotBudget(), openSymbols: [] });
      status = plan.status;
      return plan.status === "ok" ? applyGiftBuys(current, plan.orders) : current;
    });
    if (status === "cash") setNote(ar.portfolioGiftCash);
    else if (status !== "ok") setNote(ar.portfolioGiftNone);
    else setNote(`${ar.portfolioGiftOk} 1`);
  };

  const buyAdvisorOne = (order: AdvisorBuyOrder) => {
    if (!acceptOrder(`advisor:${order.symbol}`)) return;
    let status = "";
    setBook((current) => {
      const plan = planAdvisorBuys({ orders: [order], cash: availableCash(current), openSymbols: [] });
      status = plan.status;
      return plan.status === "ok" ? applyAdvisorBuys(current, plan.orders) : current;
    });
    if (status === "cash") setNote(ar.portfolioAdvisorCash);
    else if (status !== "ok") setNote(ar.portfolioAdvisorNone);
    else setNote(`${ar.portfolioAdvisorOk} 1`);
  };

  const buyCloseOne = (pick: ClosePick) => {
    if (!acceptOrder(`close:${pick.symbol}`)) return;
    if (!pick.retest) {
      setNote(ar.portfolioCloseMiss);
      return;
    }
    let status = "";
    setBook((current) => {
      const plan = planCloseBuys({ picks: [pick], cash: availableCash(current), allocation: lotBudget(), openSymbols: [] });
      status = plan.status;
      return plan.status === "ok" ? applyTaggedBuys(current, plan.orders, CLOSE_SOURCE) : current;
    });
    if (status === "cash") setNote(ar.portfolioCloseCash);
    else if (status === "unmet") setNote(ar.portfolioCloseUnmet);
    else if (status !== "ok") setNote(ar.portfolioCloseNone);
    else setNote(`${ar.portfolioCloseOk} 1`);
  };

  const buyPreopenOne = (pick: PreopenPick) => {
    if (!acceptOrder(`preopen:${pick.symbol}`)) return;
    if (!pick.accumulation) {
      setNote(ar.portfolioPreopenMiss);
      return;
    }
    let status = "";
    setBook((current) => {
      const plan = planPreopenBuys({ picks: [pick], cash: availableCash(current), allocation: lotBudget(), openSymbols: [] });
      status = plan.status;
      return plan.status === "ok" ? applyTaggedBuys(current, plan.orders, PREOPEN_SOURCE) : current;
    });
    if (status === "cash") setNote(ar.portfolioPreopenCash);
    else if (status === "unmet") setNote(ar.portfolioPreopenUnmet);
    else if (status !== "ok") setNote(ar.portfolioPreopenNone);
    else setNote(`${ar.portfolioPreopenOk} 1`);
  };

  const buySurgeOne = (pick: SurgePick) => {
    if (!acceptOrder(`surge:${pick.symbol}`)) return;
    let status = "";
    setBook((current) => {
      const plan = planSurgeBuys({ picks: [pick], cash: availableCash(current), allocation: lotBudget(), openSymbols: [] });
      status = plan.status;
      return plan.status === "ok" ? applyTaggedBuys(current, plan.orders, SURGE_SOURCE) : current;
    });
    if (status === "cash") setNote(ar.portfolioSurgeCash);
    else if (status !== "ok") setNote(ar.portfolioSurgeNone);
    else setNote(`${ar.portfolioSurgeOk} 1`);
  };

  const buySafeOne = (pick: GiftBuyPick) => {
    if (!acceptOrder(`safe:${pick.symbol}`)) return;
    let status = "";
    setBook((current) => {
      const added = anotherLot(current, pick, lotBudget(), SAFE_SOURCE);
      status = added.status;
      return added.status === "ok" ? added.book : current;
    });
    if (status === "cash") setNote(ar.portfolioSafeCash);
    else if (status !== "ok") setNote(ar.portfolioSafeNone);
    else setNote(`${ar.portfolioSafeOk} 1`);
  };

  const toggleCatalogue = (symbol: string) => {
    setCatalogueChosen((current) => (current.includes(symbol) ? current.filter((item) => item !== symbol) : [...current, symbol]));
  };

  const resolvePrice = async (symbol: string) => {
    const known = marks.get(symbol) ?? 0;
    return known > 0 ? known : 0;
  };

  const buyCatalogue = async () => {
    setNote("");
    const shares = readShareCount(shareQty);
    if (shares === "bad") {
      setNote(ar.portfolioShareBad);
      return;
    }
    const pool = catalogue.filter((item) => catalogueChosen.includes(item.symbol));
    if (pool.length === 0) {
      setNote(ar.portfolioCataloguePick);
      return;
    }
    setBusy(true);
    try {
      const priced: GiftBuyPick[] = [];
      for (const item of pool) {
        const price = await resolvePrice(item.symbol);
        if (price > 0) priced.push({ symbol: item.symbol, name: shortCompanyName(item.name), price });
      }
      if (priced.length === 0) {
        setNote(ar.portfolioCataloguePrice);
        return;
      }
      if (typeof shares === "number") {
        const bought = fillExactShares(book, priced, shares, CATALOGUE_SOURCE);
        if (bought.orders.length === 0) setNote(bought.status === "cash" ? ar.portfolioCatalogueCash : ar.portfolioCataloguePick);
        else {
          setBook((current) => applyTaggedBuys(current, bought.orders, CATALOGUE_SOURCE));
          setNote(`${ar.portfolioCatalogueOk} ${bought.orders.length}`);
          setCatalogueChosen([]);
        }
        return;
      }
      const typed = Number(allocation.replace(/,/g, ""));
      const plan = planGiftBuys({
        picks: priced,
        cash,
        allocation: Number.isFinite(typed) && typed > 0 ? typed : null,
        openSymbols: [],
      });
      if (plan.status === "cash") setNote(ar.portfolioCatalogueCash);
      else if (plan.status !== "ok") setNote(ar.portfolioCataloguePick);
      else {
        setBook((current) => applyTaggedBuys(current, plan.orders, CATALOGUE_SOURCE));
        setNote(`${ar.portfolioCatalogueOk} ${plan.orders.length}`);
        setCatalogueChosen([]);
      }
    } finally {
      setBusy(false);
    }
  };

  const buyCatalogueOne = async (symbol: string) => {
    if (!acceptOrder(`catalogue:${symbol}`)) return;
    const shares = readShareCount(shareQty);
    if (shares === "bad") {
      setNote(ar.portfolioShareBad);
      return;
    }
    const item = catalogue.find((row) => row.symbol === symbol);
    if (!item || !allowedName(item.symbol, item.name, shariahFilter)) return;
    const price = await resolvePrice(symbol);
    if (!(price > 0)) {
      setNote(ar.portfolioCataloguePrice);
      return;
    }
    const name = shortCompanyName(item.name);
    let status = "";
    setBook((current) => {
      const added =
        typeof shares === "number"
          ? buyExactShares(current, { symbol, name, price }, shares, CATALOGUE_SOURCE)
          : anotherLot(current, { symbol, name, price }, lotBudget(), CATALOGUE_SOURCE);
      status = added.status;
      return added.status === "ok" ? added.book : current;
    });
    if (status === "cash") setNote(ar.portfolioCatalogueCash);
    else if (status !== "ok") setNote(ar.portfolioCataloguePrice);
    else setNote(`${ar.portfolioCatalogueOk} 1`);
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

  const editShares = (id: string, name: string) => {
    const raw = latinDigits(sellDraft[id] ?? "").replace(/[,\s]/g, "");
    const typed = raw === "" ? Number.NaN : Number(raw);
    if (!Number.isFinite(typed) || typed < 0) {
      setNote("أدخل عدد الأسهم الجديد في الحقل ثم اضغط تعديل الكمية (0 يحذف المركز).");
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
    setSellDraft((current) => {
      const next = { ...current };
      delete next[id];
      return next;
    });
    setNote(preview.status === "removed" ? `حُذف ${name} من المحفظة.` : `عُدّلت كمية ${name} إلى ${Math.floor(typed)} سهم بنفس متوسط التكلفة.`);
  };

  const budgetAmount = () => {
    const typed = Number(allocation.replace(/,/g, ""));
    return Number.isFinite(typed) && typed > 0 ? typed : null;
  };

  const buyStrategy = async () => {
    setBusy(true);
    setNote("");
    try {
      const picks = await loadStrategyEntries(shariahFilter);
      setStrategyRows(picks);
      const selected = strategyChosen.length ? picks.filter((pick) => strategyChosen.includes(pick.symbol)) : picks;
      if (picks.length === 0) {
        setStrategyBalance(null);
        setNote(ar.portfolioStrategyNone);
        return;
      }
      if (selected.length === 0) {
        setNote(ar.portfolioStrategyPick);
        return;
      }
      const plan = planBalancedBudgetBuys({
        picks: selected,
        cash,
        totalBudget: budgetAmount(),
        openSymbols: [],
      });
      setStrategyBalance({ allocated: plan.allocated, remainder: plan.remainder, total: plan.total });
      if (plan.status === "none") setNote(ar.portfolioStrategyNone);
      else if (plan.status === "cash") setNote(ar.portfolioStrategyCash);
      else if (plan.status === "open") setNote(ar.portfolioStrategyOpen);
      else {
        setBook((current) => applyTaggedBuys(current, plan.orders, STRATEGY_SOURCE));
        setNote(`${ar.portfolioStrategyOk} ${plan.orders.length}`);
        setStrategyChosen([]);
      }
    } catch {
      setNote(ar.portfolioStrategyNone);
    } finally {
      setBusy(false);
    }
  };

  const toggleStrategy = (symbol: string) => {
    setStrategyChosen((current) => (current.includes(symbol) ? current.filter((item) => item !== symbol) : [...current, symbol]));
  };

  const buyStrategyOne = (pick: BalancedPick) => {
    if (!acceptOrder(`strategy:${pick.symbol}`)) return;
    const plan = planBalancedBudgetBuys({
      picks: [pick],
      cash,
      totalBudget: budgetAmount(),
      openSymbols: [],
    });
    setStrategyBalance({ allocated: plan.allocated, remainder: plan.remainder, total: plan.total });
    if (plan.status === "ok") setBook((current) => applyTaggedBuys(current, plan.orders, STRATEGY_SOURCE));
    if (plan.status === "cash") setNote(ar.portfolioStrategyCash);
    else if (plan.status !== "ok") setNote(ar.portfolioStrategyNone);
    else setNote(`${ar.portfolioStrategyOk} 1`);
  };

  const total = roundRiyal(cash + value);
  const buyButtons = [
    { key: "gift", label: ar.portfolioGiftBuy, tone: "bg-emerald-600", run: () => void buyGift() },
    { key: "advisor", label: ar.portfolioAdvisorBuy, tone: "bg-sky-600", run: buyAdvisor },
    { key: "close", label: ar.portfolioCloseBuy, tone: "bg-amber-600", run: () => void buyClose() },
    { key: "preopen", label: ar.portfolioPreopenBuy, tone: "bg-indigo-600", run: () => void buyPreopen() },
    { key: "surge", label: ar.portfolioSurgeBuy, tone: "bg-cyan-700", run: () => void buySurge() },
    { key: "followed", label: ar.portfolioFollowedBuy, tone: "bg-teal-700", run: buyFollowed },
    { key: "safe", label: ar.portfolioSafeBuy, tone: "bg-emerald-800", run: () => void buySafe() },
    { key: "catalogue", label: ar.portfolioCatalogueBuy, tone: "bg-amber-800", run: () => void buyCatalogue() },
  ];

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
          <label className="mt-1.5 block text-[11px] leading-4 text-zinc-400">{ar.portfolioAllocation}</label>
          <input
            value={allocation}
            onChange={(event) => setAllocation(event.target.value)}
            inputMode="decimal"
            placeholder="توزيع النقد بالتساوي"
            dir="ltr"
            className="mt-1 w-full min-w-0 rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-center text-base text-zinc-100 sm:text-sm"
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => void buyStrategy()}
            className="mt-1.5 min-h-9 w-full min-w-0 rounded-lg bg-violet-700 px-2 py-1.5 text-center text-sm font-bold text-white disabled:opacity-60"
          >
            {ar.portfolioStrategyBuy}
          </button>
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
          <p className="mt-1 break-words text-[11px] leading-4 text-zinc-500">{ar.portfolioStrategyHint}</p>
          {strategyBalance ? (
            <div className="mt-1.5 grid grid-cols-2 gap-px overflow-hidden rounded-lg bg-zinc-800 sm:grid-cols-4">
              <Stat label={ar.portfolioStrategyBudget} value={money(strategyBalance.total)} />
              <Stat label={ar.portfolioStrategyAllocated} value={money(strategyBalance.allocated)} tone={strategyBalance.allocated > 0 ? "up" : "flat"} />
              <Stat label={ar.portfolioStrategyRemainder} value={money(strategyBalance.remainder)} />
              <Stat label={ar.portfolioBuyWithFee} value={money(buyAmountWithCommission(strategyBalance.allocated, feeRate, feeVat))} accent />
            </div>
          ) : null}
          <div className="mt-1.5 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
            {buyButtons.map((button) => (
              <button
                key={button.key}
                type="button"
                disabled={busy}
                onClick={button.run}
                className={`min-h-9 w-full min-w-0 whitespace-normal rounded-lg px-1.5 py-1 text-center text-[12px] font-bold leading-4 text-white disabled:opacity-60 ${button.tone}`}
              >
                {button.label}
              </button>
            ))}
          </div>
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
          <p className="mt-1 break-words text-[11px] leading-4 text-zinc-500">{ar.portfolioDoubleAdd}</p>
          {strategyRows.length ? (
            <div className="mt-1.5 flex max-w-full flex-wrap justify-center gap-1">
              {strategyRows.map((pick) => {
                const on = strategyChosen.includes(pick.symbol);
                return (
                  <button
                    key={pick.symbol}
                    type="button"
                    aria-pressed={on}
                    title={ar.portfolioDoubleAdd}
                    onClick={() => toggleStrategy(pick.symbol)}
                    onDoubleClick={(event) => {
                      event.preventDefault();
                      buyStrategyOne(pick);
                    }}
                    className={`inline-flex max-w-full select-none flex-wrap items-center justify-center gap-1 rounded-full border px-2 py-0.5 text-center text-[11px] font-bold leading-4 ${
                      on ? "border-violet-200 bg-violet-700 text-white" : "border-zinc-700 bg-zinc-950 text-zinc-200"
                    }`}
                  >
                    <span className="inline-flex min-w-0 items-center break-words">
                      {pick.name}
                      <PureCrescent symbol={pick.symbol} />
                    </span>
                    <span dir="ltr" className="font-mono">
                      {pick.symbol}
                    </span>
                    <span dir="ltr" className="font-mono">
                      {money(pick.price)}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : null}

          <div className="mt-1.5 min-w-0 rounded-lg border border-amber-700/40 bg-zinc-950/80 p-2">
            <p className="text-[12px] font-bold text-amber-100">{ar.portfolioCatalogueBuy}</p>
            <div className="mt-2 flex min-w-0 flex-wrap items-center justify-center gap-1">
              <input
                value={catalogueQuery}
                onChange={(event) => setCatalogueQuery(event.target.value)}
                placeholder={ar.portfolioCatalogueSearch}
                aria-label={ar.portfolioCatalogueSearch}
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
            </div>
            <p className="mt-1 break-words text-[10px] leading-4 text-zinc-500">{ar.portfolioShareHint}</p>
            {catalogueQuery.trim() && catalogueHits.length === 0 ? (
              <p className="mt-2 text-[11px] text-zinc-500">{ar.portfolioCatalogueEmpty}</p>
            ) : null}
            {catalogueHits.length ? (
              <ul className="mt-2 grid max-h-44 grid-cols-1 gap-1 overflow-x-hidden overflow-y-auto sm:grid-cols-2 xl:grid-cols-3">
                {catalogueHits.map((item) => {
                  const on = catalogueChosen.includes(item.symbol);
                  return (
                    <li key={item.symbol} className="min-w-0">
                      <button
                        type="button"
                        aria-pressed={on}
                        title={ar.portfolioDoubleAdd}
                        onClick={() => toggleCatalogue(item.symbol)}
                        onDoubleClick={(event) => {
                          event.preventDefault();
                          void buyCatalogueOne(item.symbol);
                        }}
                        className={`flex w-full min-w-0 select-none flex-wrap items-center justify-center gap-1 rounded-xl border px-2 py-1.5 text-center text-[12px] font-bold ${
                          on ? "border-amber-300 bg-amber-800 text-white" : "border-zinc-800 bg-zinc-950 text-zinc-200"
                        }`}
                      >
                        <span className="min-w-0 break-words">{shortCompanyName(item.name)}</span>
                        <span dir="ltr" className="font-mono text-zinc-300">
                          {item.symbol}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </div>

          <div className="mt-1.5 grid min-w-0 gap-1.5 lg:grid-cols-2">
            {giftRows.length ? (
              <ul className="max-h-36 space-y-1 overflow-x-hidden overflow-y-auto rounded-xl border border-zinc-800 p-2">
                {giftRows.map((pick) => (
                  <BuyLine key={`gift-${pick.symbol}`} name={pick.name} symbol={pick.symbol} onBuy={() => buyGiftOne(pick)} />
                ))}
              </ul>
            ) : null}
            {advisorRows.length ? (
              <ul className="max-h-36 space-y-1 overflow-x-hidden overflow-y-auto rounded-xl border border-zinc-800 p-2">
                {advisorRows.map((order) => (
                  <BuyLine key={`advisor-${order.symbol}`} name={order.name} symbol={order.symbol} onBuy={() => buyAdvisorOne(order)} />
                ))}
              </ul>
            ) : null}
            {closeRows.length ? (
              <ul className="max-h-36 space-y-1 overflow-x-hidden overflow-y-auto rounded-xl border border-zinc-800 p-2">
                {closeRows.map((pick) => (
                  <BuyLine key={`close-${pick.symbol}`} name={pick.name} symbol={pick.symbol} onBuy={() => buyCloseOne(pick)} />
                ))}
              </ul>
            ) : null}
            {preopenRows.length ? (
              <ul className="max-h-36 space-y-1 overflow-x-hidden overflow-y-auto rounded-xl border border-zinc-800 p-2">
                {preopenRows.map((pick) => (
                  <BuyLine key={`preopen-${pick.symbol}`} name={pick.name} symbol={pick.symbol} onBuy={() => buyPreopenOne(pick)} />
                ))}
              </ul>
            ) : null}
            {surgeRows.length ? (
              <ul className="max-h-36 space-y-1 overflow-x-hidden overflow-y-auto rounded-xl border border-zinc-800 p-2">
                {surgeRows.map((pick) => (
                  <BuyLine key={`surge-${pick.symbol}`} name={pick.name} symbol={pick.symbol} onBuy={() => buySurgeOne(pick)} />
                ))}
              </ul>
            ) : null}
            {safeRows.length ? (
              <ul className="max-h-36 space-y-1 overflow-x-hidden overflow-y-auto rounded-xl border border-zinc-800 p-2">
                {safeRows.map((pick) => (
                  <BuyLine key={`safe-${pick.symbol}`} name={pick.name} symbol={pick.symbol} onBuy={() => buySafeOne(pick)} />
                ))}
              </ul>
            ) : null}
          </div>

          {followed.length ? (
            <div className="mt-1.5 flex max-w-full flex-wrap justify-center gap-1">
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
                      title={ar.portfolioDoubleAdd}
                      onClick={() => toggleChosen(item.symbol)}
                      onDoubleClick={(event) => {
                        event.preventDefault();
                        addNamed(item.symbol);
                      }}
                      className="max-w-full select-none whitespace-normal px-1 py-0.5 text-center text-[11px] font-bold leading-4"
                    >
                      {shortCompanyName(item.symbolName)}
                      <PureCrescent symbol={item.symbol} />{" "}
                      <span dir="ltr">{item.symbol}</span>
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
            <p className="mt-1.5 text-[11px] leading-4 text-zinc-500">{ar.portfolioFollowedEmpty}</p>
          )}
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
                              ariaLabel={`${ar.portfolioShares} ${name}`}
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
                              ariaLabel={`${ar.portfolioStrict} ${name}`}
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
                              onEdit={() => editShares(item.id, name)}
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
                          label={ar.portfolioShares}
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
                          label={ar.portfolioStrict}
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
                          onEdit={() => editShares(item.id, name)}
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </section>

        <section className="min-w-0">
          <h3 className="text-sm font-bold leading-5 text-zinc-100">{ar.portfolioClosed}</h3>
          {book.closed.length === 0 ? (
            <p className="py-2 text-sm text-zinc-500">{ar.portfolioEmpty}</p>
          ) : (
            <>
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
            </>
          )}
        </section>
      </div>
    </section>
  );
}

function BuyLine({ name, symbol, onBuy }: { name: string; symbol: string; onBuy: () => void }) {
  return (
    <li className="min-w-0">
      <button
        type="button"
        title={ar.portfolioDoubleAdd}
        onDoubleClick={(event) => {
          event.preventDefault();
          onBuy();
        }}
        className="flex w-full min-w-0 select-none items-center justify-center gap-1 overflow-hidden rounded-xl px-1 py-0.5 text-center text-xs hover:bg-zinc-900"
      >
        <span className="min-w-0 break-words text-zinc-100">
          {shortCompanyName(name)}
          <PureCrescent symbol={symbol} />
          <LossFlag symbol={symbol} />
        </span>
        <span dir="ltr" className="shrink-0 font-mono text-zinc-400">
          {symbol}
        </span>
      </button>
    </li>
  );
}

async function loadStrategyEntries(filter: ShariahFilter): Promise<BalancedPick[]> {
  const [bos, fvg, amd, liquidity] = await Promise.all([
    fetchBosQuality()
      .then((payload) => payload.data)
      .catch(() => []),
    fetchFvgRadar()
      .then((payload) => payload.data)
      .catch(() => []),
    fetchAmdRadar()
      .then((payload) => payload.data)
      .catch(() => []),
    fetchStrategyLiquidity(),
  ]);
  return buildStrategyRows({ bos, fvg, amd, liquidity })
    .filter((row) => strategyPriceTone(row) === "entry" && allowedName(row.symbol, row.name, filter))
    .map((row) => {
      const buy = strategyEntryBuy(row);
      if (!buy) return null;
      return { ...buy, name: shortCompanyName(row.name) || row.name };
    })
    .filter((row): row is NonNullable<typeof row> => row != null);
}

async function fetchStrategyLiquidity(): Promise<Map<string, LiquidityPrint>> {
  try {
    const response = await apiFetch("/api/v1/tickchart/market", { timeoutMs: 20_000 });
    if (!response.ok) return new Map();
    const payload = await response.json().catch(() => null);
    return payload ? parseLiquidityBook(payload) : new Map();
  } catch {
    return new Map();
  }
}

function giftPicks(
  picks: { symbol: string; name: string; closePrice: number; shariahStatus: string | null }[],
  filter: ShariahFilter,
): GiftBuyPick[] {
  return picks
    .filter(
      (pick) =>
        passesShariahFilter(pick.symbol, filter) &&
        !isBlockedSymbol(pick.symbol, pick.shariahStatus, pick.name) &&
        !isUnlistedSymbol(pick.symbol) &&
        !isDebtInstrument(pick.symbol, pick.name) &&
        !pick.name.includes("صندوق"),
    )
    .map((pick) => ({ symbol: pick.symbol, name: shortCompanyName(pick.name), price: pick.closePrice }));
}

function advisorPicks(orders: AdvisorBuyOrder[], filter: ShariahFilter): AdvisorBuyOrder[] {
  return orders.filter(
    (order) =>
      passesShariahFilter(order.symbol, filter) &&
      !isUnlistedSymbol(order.symbol) &&
      !isBlockedSymbol(order.symbol, undefined, order.name) &&
      !isDebtInstrument(order.symbol, order.name) &&
      !order.name.includes("صندوق"),
  );
}

async function safeEntryPicks(
  names: { symbol: string; symbolName: string }[],
  filter: ShariahFilter,
  marks: ReadonlyMap<string, number>,
): Promise<GiftBuyPick[]> {
  const eligible = names.filter((item) => allowedName(item.symbol, item.symbolName, filter));
  const found: GiftBuyPick[] = [];
  let cursor = 0;
  const worker = async () => {
    while (cursor < eligible.length) {
      const item = eligible[cursor];
      cursor += 1;
      if (!item) return;
      try {
        const payload = await fetchLiveRadar(item.symbol);
        const report = payload?.analysis;
        if (!report || followedGuidance(report) !== GUIDANCE_SAFE_ENTRY) continue;
        const price = marks.get(item.symbol) ?? 0;
        if (!(price > 0)) continue;
        found.push({ symbol: item.symbol, name: shortCompanyName(item.symbolName), price });
      } catch {
        /* the next name still loads */
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, eligible.length) }, () => worker()));
  return found;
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

const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";

function latinDigits(value: string): string {
  return value.replace(/[٠-٩]/g, (digit) => String(ARABIC_DIGITS.indexOf(digit)));
}

function readSellQty(raw: string): number | null | "bad" {
  if (raw.trim() === "") return null;
  const value = Number(raw.replace(/[,٪%\s]/g, ""));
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
        onDoubleClick={(event) => {
          event.preventDefault();
          onSell();
        }}
        className={`${fit} min-w-0 rounded bg-rose-700 px-0.5 py-0.5 text-[10px] font-bold leading-4 text-white`}
      >
        {ar.portfolioSell}
      </button>
      <button
        type="button"
        onClick={onEdit}
        aria-label={`تعديل الكمية ${name}`}
        title="اكتب العدد الجديد في الحقل ثم اضغط (0 يحذف)"
        className={`${fit} min-w-0 rounded border border-sky-600 px-0.5 py-0.5 text-[10px] leading-4 text-sky-200`}
      >
        تعديل الكمية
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

function readShareCount(raw: string): number | "blank" | "bad" {
  const trimmed = raw.trim().replace(/,/g, "");
  if (!trimmed) return "blank";
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value < 1 || Math.floor(value) !== value) return "bad";
  return value;
}

function readCommissionPercent(raw: string): number {
  const trimmed = raw.trim();
  if (!trimmed) return SNB_COMMISSION_RATE;
  const value = Number(trimmed.replace(/[%٪,\s]/g, ""));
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
