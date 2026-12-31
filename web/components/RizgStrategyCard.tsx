"use client";

import { useEffect, useMemo, useState } from "react";

import { entryPriceClass } from "@/components/EntryPriceMark";
import { DataSkeleton } from "@/components/DataSkeleton";
import { OliverKellPanel } from "@/components/OliverKellPanel";
import { priceToneClass } from "@/components/priceToneClass";
import { DEFAULT_MARKET_RADAR, readFollowedCompanies } from "@/hooks/useMarketRadarList";
import { useAmdRadar } from "@/hooks/useAmdRadar";
import { useBosQuality } from "@/hooks/useBosQuality";
import { useConnectionGuard } from "@/hooks/useConnectionGuard";
import { useFvgRadar } from "@/hooks/useFvgRadar";
import { useLiveFeedQuotes } from "@/hooks/useLiveFeedQuotes";
import { useQuoteFreshness } from "@/hooks/useQuoteFreshness";
import { useCanonicalQuote, useQuoteSession } from "@/hooks/useQuoteSession";
import { canonicalCloseFields, entryCloseConflict, watchQuoteSymbols } from "@/lib/quoteSession";
import { LossFlag } from "@/components/LossFlag";
import { PureCrescent } from "@/components/PureCrescent";
import { apiFetch } from "@/lib/api";
import {
  buildEarningsDiscovery,
  entryStatusLabel,
  matchesEntryFilter,
  mergeEarningsPrints,
  type EarningsFilter,
  type EarningsRow,
} from "@/lib/earningsDiscovery";
import {
  fetchDailyBars,
  rsiFromCloses,
  sessionTurnoverFraction,
  trailingTurnoverAverage,
  type ReadyGateBook,
  type ReadyQuote,
} from "@/lib/entryReadyGate";
import { formatPrice } from "@/lib/liquidity";
import { fetchRankingMatrix, type RankingRow } from "@/lib/rankingMatrix";
import {
  RIZG_SWING_REFERENCE,
  buildStrategyRows,
  parseLiquidityBook,
  strategyCompanyName,
  strategyPriceTone,
  strategySnapshotAgeMs,
  strategySnapshotStale,
  type LiquidityPrint,
  type StrategyRow,
} from "@/lib/rizgStrategy";
import { formatRelativeAgo } from "@/lib/relativeTime";
import { nextStrategySort, orderStrategyRows, type StrategySort, type StrategySortColumn } from "@/lib/rizgStrategyTableSort";
import { sessionPollMs } from "@/lib/sessionPoll";
import { passesShariahFilter, type ShariahFilter } from "@/lib/shariah";
import { isPostCloseSession } from "@/lib/tasiClock";
import { shortCompanyName } from "@/lib/shortCompanyName";

const CELL = "overflow-hidden border border-zinc-600 px-0.5 py-1 align-middle text-[10px] leading-tight sm:px-1 sm:text-xs";
const NUM = `${CELL} whitespace-nowrap font-mono tabular-nums`;

const COLUMNS: { id: StrategySortColumn; label: string }[] = [
  { id: "name", label: "الشركة" },
  { id: "symbol", label: "الرمز" },
  { id: "price", label: "السعر" },
  { id: "entry", label: "سعر الدخول" },
  { id: "stop", label: "وقف الخسارة" },
  { id: "target1", label: "هدف 1" },
  { id: "target2", label: "هدف 2" },
  { id: "note", label: "الحالة" },
];

function LtrNum({ value }: { value: string }) {
  return (
    <span dir="ltr" className="inline-block font-mono tabular-nums [unicode-bidi:isolate]">
      {value}
    </span>
  );
}

function SwingReference() {
  const swing = RIZG_SWING_REFERENCE;
  return (
    <p className="mx-auto mt-1 flex max-w-3xl flex-wrap items-center justify-center gap-x-1.5 gap-y-1 text-xs leading-relaxed text-zinc-400">
      <span>تأرجح 52 أسبوعاً</span>
      <span aria-hidden>|</span>
      <span>المدى</span>
      <LtrNum value={swing.low.toFixed(2)} />
      <span aria-hidden>|</span>
      <LtrNum value={swing.high.toFixed(2)} />
      <LtrNum value={`+${swing.movePct.toFixed(2)}%`} />
      <span aria-hidden>|</span>
      <span>تصحيح</span>
      <LtrNum value={`38.2% ${swing.fib382.toFixed(2)}`} />
      <span aria-hidden>|</span>
      <LtrNum value={`50% ${swing.fib500.toFixed(2)}`} />
      <span aria-hidden>|</span>
      <LtrNum value={`61.8% ${swing.fib618.toFixed(2)}`} />
      <span aria-hidden>|</span>
      <span>امتداد</span>
      <LtrNum value={`127.2% ${swing.ext1272.toFixed(2)}`} />
      <span aria-hidden>|</span>
      <LtrNum value={`161.8% ${swing.ext1618.toFixed(2)}`} />
    </p>
  );
}

export function RizgStrategyCard({
  shariahFilter = "all",
  enabled = true,
  onOpenSymbol,
}: {
  shariahFilter?: ShariahFilter;
  enabled?: boolean;
  onOpenSymbol?: (company: { symbol: string; name: string }) => void;
}) {
  const { isConnected } = useConnectionGuard();
  const bos = useBosQuality(enabled);
  const fvg = useFvgRadar(enabled);
  const amd = useAmdRadar(enabled);
  const [liquidity, setLiquidity] = useState<Map<string, LiquidityPrint>>(new Map());
  const [pinnedLiquidity, setPinnedLiquidity] = useState<Map<string, LiquidityPrint> | null>(null);
  const [ranks, setRanks] = useState<RankingRow[]>([]);
  const [sort, setSort] = useState<StrategySort | null>(null);
  const [earningsSort, setEarningsSort] = useState<StrategySort | null>(null);
  const [earningsFilter, setEarningsFilter] = useState<EarningsFilter>("all");
  const [rsiBook, setRsiBook] = useState<Map<string, number | null>>(new Map());
  const [turnoverAvg, setTurnoverAvg] = useState<Map<string, number | null>>(new Map());
  const [mode, setMode] = useState<"swing" | "kell">("swing");
  const [followed, setFollowed] = useState(() => (typeof window === "undefined" ? [] : readFollowedCompanies()));
  const [heldKellSymbols, setHeldKellSymbols] = useState<Array<{ symbol: string; name: string }>>([]);
  const live = enabled && isConnected;
  const feed = useLiveFeedQuotes();
  const quoteSession = useQuoteSession();
  const freshness = useQuoteFreshness();
  const liquidityBook = pinnedLiquidity ?? liquidity;
  const snapshotAsOf = useMemo(() => {
    const stamps = [bos.payload?.scannedAt, fvg.payload?.scannedAt, amd.payload?.scannedAt, freshness.stocksStamp, feed.receivedAt]
      .map((value) => (value ? Date.parse(value) : Number.NaN))
      .filter((value) => Number.isFinite(value));
    if (stamps.length === 0) return null;
    return new Date(Math.min(...stamps)).toISOString();
  }, [amd.payload?.scannedAt, bos.payload?.scannedAt, feed.receivedAt, freshness.stocksStamp, fvg.payload?.scannedAt]);
  const snapshotStale = strategySnapshotStale(snapshotAsOf);
  const snapshotAge = strategySnapshotAgeMs(snapshotAsOf);
  const rows = useMemo(
    () =>
      buildStrategyRows({
        bos: bos.rows,
        fvg: fvg.rows,
        amd: amd.rows,
        liquidity: liquidityBook,
        shariahFilter,
        snapshotAsOf,
      }).filter((row) => passesShariahFilter(row.symbol, shariahFilter)),
    [amd.rows, bos.rows, fvg.rows, liquidityBook, shariahFilter, snapshotAsOf],
  );
  const tableRows = useMemo(() => orderStrategyRows(rows, sort), [rows, sort]);
  const readyGates = useMemo<ReadyGateBook>(() => {
    const quotes = new Map<string, ReadyQuote>();
    if (feed.live || quoteSession.quoteMap.size > 0) {
      for (const quote of feed.stocks) {
        const canonical = canonicalCloseFields(quoteSession.quoteMap.get(quote.symbol));
        const price = canonical.price;
        if (price == null || !(price > 0)) continue;
        quotes.set(quote.symbol, {
          price,
          turnover: quote.turnover,
          volume: quote.volume,
        });
      }
      for (const [symbol, quote] of quoteSession.quoteMap) {
        if (quotes.has(symbol) || !(quote.price > 0) || quote.lag) continue;
        quotes.set(symbol, { price: quote.price, turnover: null, volume: null });
      }
    }
    return {
      feedLive: feed.live,
      coverageIncomplete: freshness.coverageIncomplete,
      quotes,
      rsi: rsiBook,
      turnoverAvg,
      sessionFraction: sessionTurnoverFraction(),
    };
  }, [feed.live, feed.stocks, freshness.coverageIncomplete, quoteSession, rsiBook, turnoverAvg]);
  const earningsRows = useMemo(
    () =>
      buildEarningsDiscovery(rows, mergeEarningsPrints(ranks), liquidityBook, readyGates).filter((row) =>
        passesShariahFilter(row.symbol, shariahFilter),
      ),
    [liquidityBook, ranks, readyGates, rows, shariahFilter],
  );
  useEffect(() => {
    watchQuoteSymbols([...rows, ...earningsRows].map((row) => row.symbol));
  }, [earningsRows, rows]);
  const earningsMarked = useMemo(
    () =>
      earningsRows.map((row) =>
        snapshotStale && !row.stale ? { ...row, stale: true, note: `${row.note} · لقطة قديمة` } : row,
      ),
    [earningsRows, snapshotStale],
  );
  const rsiSymbols = useMemo(() => earningsRows.map((row) => row.symbol).join(","), [earningsRows]);
  const filteredEarnings = useMemo(
    () => earningsMarked.filter((row) => matchesEntryFilter(row.phase, earningsFilter)),
    [earningsFilter, earningsMarked],
  );
  const earningsTable = useMemo(
    () => orderStrategyRows(filteredEarnings, earningsSort) as EarningsRow[],
    [earningsSort, filteredEarnings],
  );
  const loading = (bos.loading || fvg.loading || amd.loading) && rows.length === 0;
  const error = rows.length === 0 ? bos.error || fvg.error || amd.error : null;
  const liveKellSymbols = useMemo(() => {
    const names = new Map<string, string>();
    const remember = (symbol: string, name: string) => {
      if (!passesShariahFilter(symbol, shariahFilter) || names.has(symbol)) return;
      names.set(symbol, strategyCompanyName(symbol, name));
    };
    for (const row of rows) remember(row.symbol, row.name);
    for (const row of earningsRows) remember(row.symbol, row.name);
    for (const row of ranks) remember(row.symbol, row.name);
    for (const row of bos.rows) remember(row.symbol, row.name);
    for (const row of fvg.rows) remember(row.symbol, row.name);
    for (const row of amd.rows) remember(row.symbol, row.name);
    for (const company of followed) remember(company.symbol, company.symbolName);
    if (names.size === 0) {
      for (const company of DEFAULT_MARKET_RADAR) remember(company.symbol, company.symbolName);
    }
    return [...names.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .slice(0, 40)
      .map(([symbol, name]) => ({ symbol, name }));
  }, [amd.rows, bos.rows, earningsRows, followed, fvg.rows, ranks, rows, shariahFilter]);
  const kellSymbols = liveKellSymbols.length > 0 ? liveKellSymbols : heldKellSymbols;
  const kellReady = kellSymbols.length > 0 || (!bos.loading && !fvg.loading && !amd.loading);

  useEffect(() => {
    setFollowed(readFollowedCompanies());
  }, []);

  useEffect(() => {
    if (liveKellSymbols.length > 0) setHeldKellSymbols(liveKellSymbols);
  }, [liveKellSymbols]);

  useEffect(() => {
    if (!live) return;
    let alive = true;
    let timer = 0;
    const pull = async () => {
      try {
        const response = await apiFetch("/api/v1/tickchart/market", { timeoutMs: 20_000 });
        if (!response.ok) return;
        const payload = await response.json().catch(() => null);
        if (!alive || !payload) return;
        const nextBook = parseLiquidityBook(payload);
        if (isPostCloseSession()) {
          setPinnedLiquidity((current) => (current && current.size > 0 ? current : nextBook.size > 0 ? nextBook : current));
          return;
        }
        setPinnedLiquidity(null);
        setLiquidity(nextBook);
      } catch {
        /* a missing tape must not clear a plan already built from structure */
      } finally {
        if (alive) timer = window.setTimeout(pull, sessionPollMs(60_000));
      }
    };
    void pull();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [live]);

  useEffect(() => {
    if (!live) return;
    let alive = true;
    void fetchRankingMatrix()
      .then((payload) => {
        if (alive) setRanks(payload.data ?? []);
      })
      .catch(() => {
        /* the published earnings snapshot still fills gaps */
      });
    return () => {
      alive = false;
    };
  }, [live]);

  useEffect(() => {
    if (!live || !rsiSymbols) return;
    let alive = true;
    const symbols = rsiSymbols.split(",").filter(Boolean);
    const pull = async () => {
      const nextRsi = new Map<string, number | null>();
      const nextAvg = new Map<string, number | null>();
      for (let index = 0; index < symbols.length; index += 4) {
        const batch = symbols.slice(index, index + 4);
        const readings = await Promise.all(
          batch.map(async (symbol) => {
            const bars = await fetchDailyBars(symbol).catch(() => []);
            return [symbol, rsiFromCloses(bars.map((bar) => bar.close)), trailingTurnoverAverage(bars)] as const;
          }),
        );
        for (const [symbol, momentum, average] of readings) {
          nextRsi.set(symbol, momentum);
          nextAvg.set(symbol, average);
        }
        if (!alive) return;
      }
      if (alive) {
        setRsiBook(nextRsi);
        setTurnoverAvg(nextAvg);
      }
    };
    void pull();
    return () => {
      alive = false;
    };
  }, [live, rsiSymbols]);

  return (
    <section
      data-rizg-strategy
      className="min-w-0 max-w-full touch-pan-y overflow-x-hidden rounded-2xl border border-sky-500/20 bg-tape-panel/90 p-4 text-center text-zinc-100 shadow-glow sm:p-6"
    >
      <div className="mb-4 border-b border-zinc-800 pb-4">
        <h2 className="text-xl font-bold text-zinc-50">استراتيجية رزق</h2>
        <SwingReference />
        {snapshotAsOf ? (
          <p
            data-strategy-asof={snapshotAsOf}
            className={`mx-auto mt-2 inline-flex max-w-full rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
              snapshotStale ? "border-amber-500/50 bg-amber-500/10 text-amber-200" : "border-zinc-700 text-zinc-400"
            }`}
          >
            asOf {snapshotAge != null ? formatRelativeAgo(snapshotAge) : snapshotAsOf}
            {snapshotStale ? " · لقطة الجلسة قديمة" : ""}
          </p>
        ) : null}
        <div className="mx-auto mt-3 flex max-w-full flex-wrap items-center justify-center gap-1.5">
          <button
            type="button"
            data-strategy-mode="swing"
            aria-pressed={mode === "swing"}
            onClick={() => setMode("swing")}
            className={`rounded-full border px-2.5 py-1 text-[11px] font-bold leading-none sm:text-xs ${
              mode === "swing" ? "border-sky-300/60 bg-sky-400/20 text-sky-50" : "border-zinc-700 bg-zinc-950/40 text-zinc-300"
            }`}
          >
            إطار التأرجح
          </button>
          <button
            type="button"
            data-strategy-mode="kell"
            aria-pressed={mode === "kell"}
            onClick={() => setMode("kell")}
            className={`rounded-full border px-2.5 py-1 text-[11px] font-bold leading-none sm:text-xs ${
              mode === "kell" ? "border-sky-300/60 bg-sky-400/20 text-sky-50" : "border-zinc-700 bg-zinc-950/40 text-zinc-300"
            }`}
          >
            Oliver Kell
          </button>
        </div>
      </div>
      <style>{`
        [data-strategy-table], [data-earnings-table] { width: 100%; max-width: 100%; table-layout: fixed; }
        [data-strategy-table] th, [data-strategy-table] td,
        [data-earnings-table] th, [data-earnings-table] td { max-width: 0; overflow: hidden; text-align: center; vertical-align: middle; }
        [data-strategy-table] th button, [data-earnings-table] th button { white-space: normal; }
      `}</style>
      {mode === "kell" ? (
        <OliverKellPanel enabled={mode === "kell"} ready={kellReady} symbols={kellSymbols} onOpenSymbol={onOpenSymbol} />
      ) : error ? (
        <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">{error}</p>
      ) : loading ? (
        <DataSkeleton kind="table" rows={3} />
      ) : rows.length === 0 ? (
        <p className="rounded-xl border border-dashed border-zinc-800 px-4 py-10 text-sm text-zinc-500">
          لا توجد أسماء مكتملة على إطار التأرجح الآن.
        </p>
      ) : (
        <div className="w-full min-w-0 max-w-full overflow-x-hidden">
          <table data-strategy-table className="w-full max-w-full table-fixed border-collapse text-center">
            <colgroup>
              <col className="w-[14%]" />
              <col className="w-[8%]" />
              <col className="w-[10%]" />
              <col className="w-[12%]" />
              <col className="w-[12%]" />
              <col className="w-[11%]" />
              <col className="w-[11%]" />
              <col className="w-[22%]" />
            </colgroup>
            <thead>
              <tr>
                {COLUMNS.map((column) => {
                  const active = sort?.column === column.id ? sort.dir : null;
                  return (
                    <th
                      key={column.id}
                      aria-sort={active === "asc" ? "ascending" : active === "desc" ? "descending" : "none"}
                      className="border border-zinc-600 px-0 py-1 align-middle"
                    >
                      <button
                        type="button"
                        onClick={() => setSort((current) => nextStrategySort(current, column.id))}
                        className={`mx-auto flex w-full min-w-0 max-w-full flex-col items-center justify-center whitespace-normal break-words text-[9px] font-bold leading-tight sm:text-[11px] ${
                          active ? "text-sky-200" : "text-zinc-300"
                        }`}
                      >
                        <span aria-hidden className="h-2 text-[8px] leading-none text-sky-300">
                          {active === "asc" ? "▲" : active === "desc" ? "▼" : ""}
                        </span>
                        <span>{column.label}</span>
                      </button>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {tableRows.map((row) => (
                <StrategyRowView key={row.symbol} row={row} onOpen={onOpenSymbol} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {mode === "swing" ? (
        <EarningsBoard
          rows={earningsTable}
          total={earningsMarked.length}
          filter={earningsFilter}
          sort={earningsSort}
          onFilter={setEarningsFilter}
          onSort={setEarningsSort}
          onOpen={onOpenSymbol}
        />
      ) : null}
    </section>
  );
}

const EARNINGS_FILTERS: { id: EarningsFilter; label: string }[] = [
  { id: "all", label: "الكل" },
  { id: "ready", label: "جاهزة للدخول" },
  { id: "near", label: "قريبة من الدخول" },
];

function EarningsBoard({
  rows,
  total,
  filter,
  sort,
  onFilter,
  onSort,
  onOpen,
}: {
  rows: EarningsRow[];
  total: number;
  filter: EarningsFilter;
  sort: StrategySort | null;
  onFilter: (filter: EarningsFilter) => void;
  onSort: (sort: StrategySort) => void;
  onOpen?: (company: { symbol: string; name: string }) => void;
}) {
  return (
    <div data-earnings-discovery className="mt-6 min-w-0 max-w-full overflow-x-hidden border-t border-zinc-800 pt-4">
      <h3 className="text-base font-bold text-zinc-50">اكتشاف أسهم الأرباح المميزة</h3>
      <p className="mx-auto mt-1 max-w-3xl text-xs leading-relaxed text-zinc-400">
        أسماء مباحة بأرباح أو عطاء واضح، مع دخول ووقف وهدفين من إطار التأرجح نفسه.
      </p>
      <div className="mx-auto mt-3 flex max-w-full flex-wrap items-center justify-center gap-1.5">
        {EARNINGS_FILTERS.map((item) => (
          <button
            key={item.id}
            type="button"
            data-earnings-filter={item.id}
            aria-pressed={filter === item.id}
            onClick={() => onFilter(item.id)}
            className={`max-w-full rounded-full border px-2.5 py-1 text-[11px] font-bold leading-none sm:text-xs ${
              filter === item.id ? "border-sky-300/60 bg-sky-400/20 text-sky-50" : "border-zinc-700 bg-zinc-950/40 text-zinc-300"
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>
      {total === 0 ? (
        <p className="mt-4 rounded-xl border border-dashed border-zinc-800 px-4 py-8 text-sm text-zinc-500">لا توجد أرباح مميزة مكتملة الآن.</p>
      ) : rows.length === 0 ? (
        <p className="mt-4 rounded-xl border border-dashed border-zinc-800 px-4 py-8 text-sm text-zinc-500">لا توجد أسماء في هذا المرشح.</p>
      ) : (
        <div className="mt-3 w-full min-w-0 max-w-full overflow-x-hidden">
          <table data-earnings-table className="w-full max-w-full table-fixed border-collapse text-center">
            <colgroup>
              <col className="w-[14%]" />
              <col className="w-[8%]" />
              <col className="w-[10%]" />
              <col className="w-[12%]" />
              <col className="w-[12%]" />
              <col className="w-[11%]" />
              <col className="w-[11%]" />
              <col className="w-[22%]" />
            </colgroup>
            <thead>
              <tr>
                {COLUMNS.map((column) => {
                  const active = sort?.column === column.id ? sort.dir : null;
                  const label = column.id === "note" ? "الأرباح" : column.label;
                  return (
                    <th
                      key={column.id}
                      aria-sort={active === "asc" ? "ascending" : active === "desc" ? "descending" : "none"}
                      className="border border-zinc-600 px-0 py-1 align-middle"
                    >
                      <button
                        type="button"
                        onClick={() => onSort(nextStrategySort(sort, column.id))}
                        className={`mx-auto flex w-full min-w-0 max-w-full flex-col items-center justify-center whitespace-normal break-words text-[9px] font-bold leading-tight sm:text-[11px] ${
                          active ? "text-sky-200" : "text-zinc-300"
                        }`}
                      >
                        <span aria-hidden className="h-2 text-[8px] leading-none text-sky-300">
                          {active === "asc" ? "▲" : active === "desc" ? "▼" : ""}
                        </span>
                        <span>{label}</span>
                      </button>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <StrategyRowView
                  key={row.symbol}
                  row={row}
                  mark="earnings"
                  phase={row.phase}
                  gateReason={row.gateReason}
                  onOpen={onOpen}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function StrategyRowView({
  row,
  mark = "strategy",
  phase,
  gateReason,
  onOpen,
}: {
  row: StrategyRow;
  mark?: "strategy" | "earnings";
  phase?: EarningsRow["phase"];
  gateReason?: string;
  onOpen?: (company: { symbol: string; name: string }) => void;
}) {
  const canonical = useCanonicalQuote(row.symbol);
  const shownPrice = canonicalCloseFields(canonical).price;
  const shown = shownPrice == null ? { ...row, price: Number.NaN } : shownPrice === row.price ? row : { ...row, price: shownPrice };
  const tone = strategyPriceTone(shown);
  const resolved = strategyCompanyName(row.symbol, row.name);
  const name = shortCompanyName(resolved) || resolved;
  const status = phase ? entryStatusLabel({ ...shown, phase }) : "";
  const conflict = entryCloseConflict(row.entry, shownPrice, canonicalCloseFields(canonical).changePct);
  return (
    <tr
      data-strategy-row={mark === "strategy" ? row.symbol : undefined}
      data-earnings-row={mark === "earnings" ? row.symbol : undefined}
      data-entry-phase={phase}
      data-entry-gate={gateReason || undefined}
      data-stale={row.stale ? "1" : undefined}
      className="bg-zinc-950/40"
    >
      <td className={CELL}>
        <button
          type="button"
          title={resolved}
          onClick={() => onOpen?.({ symbol: row.symbol, name: resolved })}
          className="w-full min-w-0 whitespace-normal break-words text-[10px] font-bold leading-tight text-zinc-50 sm:text-xs"
        >
          {name}
          <PureCrescent symbol={row.symbol} />
          <LossFlag symbol={row.symbol} />
        </button>
        {row.stale ? (
          <p className="mt-0.5 text-[9px] font-semibold text-amber-200" title="لقطة الجلسة قديمة">
            لقطة قديمة
          </p>
        ) : null}
      </td>
      <td className={NUM}>
        <LtrNum value={row.symbol} />
      </td>
      <td data-price-tone={tone ?? "none"} className={`${NUM} ${tone ? priceToneClass[tone] : ""}`}>
        <LtrNum value={formatPrice(shown.price)} />
      </td>
      <td className={CELL}>
        <span
          data-entry-price
          data-entry-conflict={conflict ? "1" : undefined}
          title={conflict ? "تعارض سعر الدخول مع الإغلاق النهائي" : undefined}
          dir="ltr"
          className={`inline-block max-w-full rounded border px-0.5 font-mono text-[9px] font-black tabular-nums leading-tight [unicode-bidi:isolate] sm:text-xs ${conflict ? "border-amber-400/70 bg-amber-500/20 text-amber-100" : entryPriceClass}`}
        >
          {formatPrice(row.entry)}
        </span>
      </td>
      <td className={`${NUM} followed-down`}>
        <LtrNum value={formatPrice(row.stop)} />
      </td>
      <td className={`${NUM} followed-up`}>
        <LtrNum value={formatPrice(row.target1)} />
      </td>
      <td className={`${NUM} followed-up`}>
        <LtrNum value={formatPrice(row.target2)} />
      </td>
      <td className={CELL}>
        {status ? (
          <p
            data-entry-status
            title={gateReason || status}
            className="whitespace-normal break-words text-[10px] font-bold leading-tight text-zinc-50 sm:text-xs"
          >
            {status}
          </p>
        ) : null}
        {gateReason ? (
          <p
            data-entry-gate-reason
            title={gateReason}
            className="whitespace-normal break-words text-[9px] font-semibold leading-tight text-amber-200 sm:text-[10px]"
          >
            {gateReason}
          </p>
        ) : null}
        <p className="whitespace-normal break-words text-[10px] font-bold leading-tight text-zinc-200 sm:text-xs">{row.note}</p>
      </td>
    </tr>
  );
}
