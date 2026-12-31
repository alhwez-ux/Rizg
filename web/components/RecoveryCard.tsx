"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { DataSkeleton } from "@/components/DataSkeleton";
import { PureCrescent } from "@/components/PureCrescent";
import { useAmdRadar } from "@/hooks/useAmdRadar";
import { useBosQuality } from "@/hooks/useBosQuality";
import { useConnectionGuard } from "@/hooks/useConnectionGuard";
import { useFastRebound } from "@/hooks/useFastRebound";
import { useFvgRadar } from "@/hooks/useFvgRadar";
import { useReversalRadar } from "@/hooks/useReversalRadar";
import { useQuoteFreshness } from "@/hooks/useQuoteFreshness";
import { useTapeLastPrices } from "@/hooks/useTapeLastPrices";
import { apiFetch } from "@/lib/api";
import { ar } from "@/lib/ar";
import { guidanceBadgeClass, type FollowedGuidance } from "@/lib/followedGuidance";
import { listedNameFor, resolveListedCompany, searchListedCompanies } from "@/lib/listedCompanies";
import { formatMoney, formatPercent, formatPrice } from "@/lib/liquidity";
import { signedClass } from "@/lib/market-tone";
import { emptyBook, readStoredBook, roundRiyal, type PaperBook, type PaperPosition } from "@/lib/paperPortfolio";
import {
  aggregateUnrealizedLoss,
  emptyManualRow,
  formatRecoverySar,
  freezeRecoveryPlan,
  portfolioLossGap,
  readManualRecoveryRows,
  recoveryAlternatives,
  recoveryPercentValue,
  recoveryTargetAmount,
  unrealizedLossView,
  writeManualRecoveryRows,
  type ManualRecoveryDraft,
  type RecoveryAlternative,
  type RecoveryPlanLock,
} from "@/lib/recoveryAlternatives";
import { fetchDailySeries, type DailySeries } from "@/lib/dailySeries";
import { fetchRankingMatrix } from "@/lib/rankingMatrix";
import { classifyRankingRows, type FinancialGrade } from "@/lib/rankingGrade";
import { readRecoveryEngines, type RecoveryEngineSnapshot } from "@/lib/recoveryConsensus";
import { parseLiquidityBook, type LiquidityPrint } from "@/lib/rizgStrategy";
import { sessionPollMs } from "@/lib/sessionPoll";
import { isBlockedSymbol, isDebtInstrument, isUnlistedSymbol, passesShariahFilter, type ShariahFilter } from "@/lib/shariah";
import { isFundName } from "@/lib/purification";
import { holdingPnl } from "@/lib/targetNotice";
import { isPostCloseSession } from "@/lib/tasiClock";

const GUIDANCE = new Set<string>(["دخول آمن", "دخول حذر", "مراقبة", "خروج حذر", "خروج كلي"]);

interface LosingHolding {
  symbol: string;
  name: string;
  qty: number;
  entry: number;
  price: number;
  loss: number;
  pnlPct: number | null;
  marketValue: number;
  cost: number;
}

function parsePositive(raw: string): number {
  const value = Number(String(raw).trim().replace(/,/g, "").replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit))));
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function moneyOrDash(value: number | null): string {
  if (value == null || !Number.isFinite(value)) return "—";
  return formatMoney(value);
}

function percentOrDash(value: number | null): string {
  if (value == null || !Number.isFinite(value)) return "—";
  return formatPercent(value);
}

function PlanPrices({
  entry,
  target,
  target2,
  stop,
  rr,
}: {
  entry: number;
  target: number;
  target2: number;
  stop: number;
  rr: number | null;
}) {
  return (
    <div className="font-mono text-xs leading-6" dir="ltr">
      <p className="text-zinc-200">
        {ar.recoveryEntry} {formatPrice(entry)}
      </p>
      <p className="num-up">
        {ar.recoveryTarget} {formatPrice(target)}
      </p>
      <p className="num-up">
        {ar.recoveryTarget2} {formatPrice(target2)}
      </p>
      <p className="num-down">
        {ar.recoveryStop} {formatPrice(stop)}
      </p>
      <p className="text-zinc-300">
        {ar.recoveryRr} {rr != null && Number.isFinite(rr) ? rr.toFixed(1) : "—"}
      </p>
    </div>
  );
}

function AlternativeCard({
  row,
  livePrice,
  onOpen,
}: {
  row: RecoveryAlternative;
  livePrice?: number;
  onOpen?: (company: { symbol: string; name: string }) => void;
}) {
  const guidance = row.guidance && GUIDANCE.has(row.guidance) ? (row.guidance as FollowedGuidance) : null;
  return (
    <article className="w-full min-w-0 rounded-2xl border border-cyan-500/20 bg-zinc-950/50 p-4 text-center">
      <button
        type="button"
        onClick={() => onOpen?.({ symbol: row.symbol, name: row.name })}
        className="w-full min-w-0 text-center"
      >
      <div className="flex flex-wrap items-center justify-center gap-2">
        <span className="inline-flex items-center break-words font-bold text-zinc-50">
          {row.name}
          <PureCrescent symbol={row.symbol} />
        </span>
        <span className="font-mono text-xs text-zinc-400" dir="ltr">
          {row.symbol}
        </span>
      </div>
      <div className="mt-2 flex flex-wrap justify-center gap-1">
        {guidance ? (
          <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${guidanceBadgeClass(guidance)}`}>{guidance}</span>
        ) : null}
        {row.tags.map((tag) => (
          <span
            key={tag}
            className="rounded-full border border-cyan-400/30 bg-cyan-500/10 px-2 py-0.5 text-[10px] font-semibold text-cyan-100"
          >
            {tag}
          </span>
        ))}
      </div>
      {row.reasons.length ? (
        <div className="mt-2 flex max-w-full flex-wrap justify-center gap-1">
          {row.reasons.map((reason) => (
            <span
              key={reason}
              title={row.sourceNote || undefined}
              className="max-w-full break-words rounded-full border border-amber-400/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-100"
            >
              {reason}
            </span>
          ))}
        </div>
      ) : null}
      {row.sourceNote ? (
        <p className="mt-2 break-words text-[11px] text-zinc-500" title={row.sourceNote}>
          {row.sourceNote}
        </p>
      ) : null}
      {row.sector ? <p className="mt-2 break-words text-[11px] text-zinc-500">{row.sector}</p> : null}
      <div className="mt-3">
        <PlanPrices entry={row.entry} target={row.target} target2={row.target2} stop={row.stop} rr={row.rr} />
        {row.recoverPct != null && Number.isFinite(row.recoverPct) ? (
          <p className="mt-1 text-xs text-amber-100">
            {ar.recoveryNeedGain} {row.recoverPct.toFixed(1)}%
          </p>
        ) : null}
        <p className="mt-1 font-mono text-xs text-zinc-400" dir="ltr">
          {ar.recoveryUpside} {Number.isFinite(row.target - row.entry) ? formatPrice(row.target - row.entry) : "—"}
          {" · "}
          {ar.recoveryStopGap} {Number.isFinite(row.entry - row.stop) ? formatPrice(row.entry - row.stop) : "—"}
        </p>
        <p className="mt-1 text-xs text-zinc-400">
          {ar.recoveryLiveQuote}{" "}
          <span className="font-mono text-zinc-200" dir="ltr">
            {livePrice != null && livePrice > 0 ? formatPrice(livePrice) : "—"}
          </span>
        </p>
      </div>
      <p className="mt-3 text-xs text-zinc-300">
        {ar.recoverySlice}
        <span className="mt-1 block font-mono text-sm text-cyan-100" dir="ltr">
          {formatRecoverySar(row.slice)}
        </span>
      </p>
      <p className="mt-3 text-xs text-zinc-300">
        {ar.recoverySizedCover}
        <span className="mt-1 block font-mono text-sm text-cyan-100" dir="ltr">
          {formatRecoverySar(row.allocation)} · {Number.isFinite(row.shares) ? row.shares : "—"} {ar.recoveryShares}
        </span>
      </p>
      </button>
    </article>
  );
}

function losingHoldings(positions: PaperPosition[], marks: ReadonlyMap<string, number>, filter: ShariahFilter): LosingHolding[] {
  const seen = new Set<string>();
  const rows: LosingHolding[] = [];
  for (const item of positions) {
    const symbol = item.symbol.trim().toUpperCase();
    if (seen.has(symbol)) continue;
    seen.add(symbol);
    const name = listedNameFor(symbol) || item.name || symbol;
    if (!/^\d{4}$/.test(symbol)) continue;
    if (isUnlistedSymbol(symbol) || isBlockedSymbol(symbol, null, name) || isDebtInstrument(symbol, name) || isFundName(name)) continue;
    if (!passesShariahFilter(symbol, filter)) continue;
    const mark = marks.get(symbol);
    const pnl = holdingPnl(positions, symbol, mark);
    const loss = portfolioLossGap(positions, symbol, mark);
    if (!(loss > 0) || pnl.amount == null) continue;
    let qty = 0;
    let cost = 0;
    for (const lot of positions) {
      if (lot.symbol.trim().toUpperCase() !== symbol) continue;
      if (!(lot.qty > 0) || !(lot.entryPrice > 0)) continue;
      qty += lot.qty;
      cost += lot.qty * lot.entryPrice;
    }
    if (!(qty > 0) || !(cost > 0)) continue;
    const entry = cost / qty;
    const price = mark != null && mark > 0 ? mark : entry;
    rows.push({
      symbol,
      name,
      qty,
      entry,
      price,
      loss,
      pnlPct: pnl.percent,
      marketValue: roundRiyal(price * qty),
      cost: roundRiyal(cost),
    });
  }
  return rows;
}

function rowCompany(row: ManualRecoveryDraft): { symbol: string; name: string } | null {
  const resolved = resolveListedCompany(row.query || row.symbol);
  if (resolved) return resolved;
  const symbol = row.symbol.trim().toUpperCase();
  const name = listedNameFor(symbol) || row.name;
  if (!/^\d{4}$/.test(symbol) || !name) return null;
  if (isUnlistedSymbol(symbol) || isBlockedSymbol(symbol, null, name) || isDebtInstrument(symbol, name) || isFundName(name)) return null;
  return { symbol, name };
}

export function RecoveryCard({
  shariahFilter = "pure",
  onOpenSymbol,
}: {
  shariahFilter?: ShariahFilter;
  onOpenSymbol?: (company: { symbol: string; name: string }) => void;
}) {
  const { isConnected } = useConnectionGuard();
  const freshness = useQuoteFreshness();
  const [book, setBook] = useState<PaperBook>(emptyBook);
  const [rows, setRows] = useState<ManualRecoveryDraft[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [openSearch, setOpenSearch] = useState("");
  const [candidateFilter, setCandidateFilter] = useState<ShariahFilter>("pure");
  const [recoveryPercent, setRecoveryPercent] = useState(100);
  const [customPercent, setCustomPercent] = useState("");
  const [liquidity, setLiquidity] = useState<Map<string, LiquidityPrint>>(new Map());
  const [pinnedLiquidity, setPinnedLiquidity] = useState<Map<string, LiquidityPrint> | null>(null);
  const [planLock, setPlanLock] = useState<RecoveryPlanLock | null>(null);
  const [seriesBook, setSeriesBook] = useState<Map<string, DailySeries>>(new Map());
  const [grades, setGrades] = useState<Map<string, FinancialGrade>>(new Map());
  const [enginesSettled, setEnginesSettled] = useState(false);
  const sizingKeyRef = useRef("");
  const planReadyRef = useRef(false);

  useEffect(() => {
    const refresh = () => setBook(readStoredBook());
    refresh();
    window.addEventListener("storage", refresh);
    const timer = window.setInterval(refresh, 8_000);
    return () => {
      window.removeEventListener("storage", refresh);
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    const stored = readManualRecoveryRows();
    setRows(stored.length ? stored : [emptyManualRow("row-1")]);
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    writeManualRecoveryRows(rows);
  }, [hydrated, rows]);

  const bookSymbols = useMemo(
    () => [...new Set(book.positions.map((item) => item.symbol.trim().toUpperCase()).filter((symbol) => /^\d{4}$/.test(symbol)))],
    [book.positions],
  );
  const rowSymbols = useMemo(
    () => [...new Set(rows.map((row) => rowCompany(row)?.symbol).filter((symbol): symbol is string => Boolean(symbol)))],
    [rows],
  );
  const marks = useTapeLastPrices([...new Set([...bookSymbols, ...rowSymbols])]);
  const losers = useMemo(() => losingHoldings(book.positions, marks, shariahFilter), [book.positions, marks, shariahFilter]);

  const pricedRows = useMemo(() => {
    return rows.map((row) => {
      const company = rowCompany(row);
      const qty = parsePositive(row.qty);
      const entry = parsePositive(row.avg);
      const price = company ? marks.get(company.symbol) : undefined;
      const view = unrealizedLossView(entry, qty, price);
      return { row, company, qty, entry, price: price != null && price > 0 ? price : null, view };
    });
  }, [marks, rows]);

  const allLoss = useMemo(
    () => aggregateUnrealizedLoss(pricedRows.map((item) => ({ entry: item.entry, quantity: item.qty, price: item.price }))),
    [pricedRows],
  );
  const selectedPriced = useMemo(() => pricedRows.filter((item) => item.row.selected), [pricedRows]);
  const selectedLoss = useMemo(
    () => aggregateUnrealizedLoss(selectedPriced.map((item) => ({ entry: item.entry, quantity: item.qty, price: item.price }))),
    [selectedPriced],
  );
  const selectedCount = rows.filter((row) => row.selected).length;
  const excludeSymbols = useMemo(
    () => pricedRows.map((item) => item.company?.symbol).filter((symbol): symbol is string => Boolean(symbol)),
    [pricedRows],
  );

  const scansOn = selectedLoss.loss > 0 && isConnected;
  const bos = useBosQuality(scansOn);
  const fvg = useFvgRadar(scansOn);
  const amd = useAmdRadar(scansOn);
  const rebound = useFastRebound(scansOn);
  const reversal = useReversalRadar(scansOn);
  const liquidityBook = pinnedLiquidity ?? liquidity;

  useEffect(() => {
    if (!scansOn) return;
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
  }, [scansOn]);

  const activeCandidateFilter: ShariahFilter = shariahFilter === "pure" ? "pure" : candidateFilter;
  const targetAmount = recoveryTargetAmount(selectedLoss.loss, recoveryPercent);

  const baseAlternatives = useMemo(() => {
    if (!(selectedLoss.loss > 0)) return [];
    return recoveryAlternatives({
      loss: selectedLoss.loss,
      excludeSymbol: "",
      excludeSymbols,
      filter: activeCandidateFilter,
      recoveryPercent,
      strategy: { bos: bos.rows, fvg: fvg.rows, amd: amd.rows, liquidity: liquidityBook },
      rebound: rebound.rows,
      reversal: reversal.rows,
    });
  }, [activeCandidateFilter, amd.rows, bos.rows, excludeSymbols, fvg.rows, liquidityBook, rebound.rows, recoveryPercent, reversal.rows, selectedLoss.loss]);

  const engineKey = useMemo(() => baseAlternatives.map((row) => row.symbol).slice(0, 12).join(","), [baseAlternatives]);

  useEffect(() => {
    if (!scansOn) {
      setEnginesSettled(false);
      return;
    }
    let alive = true;
    void fetchRankingMatrix()
      .then((payload) => {
        if (!alive) return;
        const next = new Map<string, FinancialGrade>();
        for (const row of classifyRankingRows(payload.data ?? [])) next.set(row.symbol.trim().toUpperCase(), row.financial_grade);
        setGrades(next);
      })
      .catch(() => {
        /* grade pills stay blank when the catalogue is unavailable */
      });
    return () => {
      alive = false;
    };
  }, [scansOn]);

  useEffect(() => {
    if (!scansOn || !engineKey) {
      setEnginesSettled(!scansOn || baseAlternatives.length === 0);
      return;
    }
    let alive = true;
    setEnginesSettled(false);
    const symbols = engineKey.split(",").filter(Boolean);
    void Promise.all(symbols.map(async (symbol) => [symbol, await fetchDailySeries(symbol)] as const)).then((rows) => {
      if (!alive) return;
      setSeriesBook(new Map(rows));
      setEnginesSettled(true);
    });
    return () => {
      alive = false;
    };
  }, [baseAlternatives.length, engineKey, scansOn]);

  const engines = useMemo(() => {
    const next = new Map<string, RecoveryEngineSnapshot>();
    if (!engineKey) return next;
    for (const symbol of engineKey.split(",")) {
      next.set(symbol, readRecoveryEngines(seriesBook.get(symbol), grades.get(symbol) ?? null));
    }
    return next;
  }, [engineKey, grades, seriesBook]);

  const alternatives = useMemo(() => {
    if (!(selectedLoss.loss > 0)) return [];
    return recoveryAlternatives({
      loss: selectedLoss.loss,
      excludeSymbol: "",
      excludeSymbols,
      filter: activeCandidateFilter,
      recoveryPercent,
      strategy: { bos: bos.rows, fvg: fvg.rows, amd: amd.rows, liquidity: liquidityBook },
      rebound: rebound.rows,
      reversal: reversal.rows,
      engines: enginesSettled ? engines : undefined,
    });
  }, [activeCandidateFilter, amd.rows, bos.rows, engines, enginesSettled, excludeSymbols, fvg.rows, liquidityBook, rebound.rows, recoveryPercent, reversal.rows, selectedLoss.loss]);

  const sizingKey = useMemo(
    () =>
      [
        activeCandidateFilter,
        String(recoveryPercent),
        ...pricedRows.map((item) => `${item.row.selected ? 1 : 0}:${item.company?.symbol ?? ""}:${item.qty}:${item.entry}`),
      ].join("|"),
    [activeCandidateFilter, pricedRows, recoveryPercent],
  );

  const scansLoading = bos.loading || fvg.loading || amd.loading || rebound.loading || reversal.loading || (scansOn && baseAlternatives.length > 0 && !enginesSettled);

  useEffect(() => {
    const inputsChanged = sizingKeyRef.current !== sizingKey;
    if (inputsChanged) {
      sizingKeyRef.current = sizingKey;
      planReadyRef.current = false;
    }
    if (!planReadyRef.current) {
      setPlanLock({ rows: alternatives, targetLoss: targetAmount });
      if (!scansLoading) planReadyRef.current = true;
      return;
    }
    setPlanLock((current) => freezeRecoveryPlan(current, alternatives, targetAmount, false));
  }, [alternatives, scansLoading, sizingKey, targetAmount]);

  const lockedAlternatives = planLock?.rows ?? [];
  const liveAltPrices = useTapeLastPrices(lockedAlternatives.map((row) => row.symbol));

  const loading = selectedLoss.loss > 0 && lockedAlternatives.length === 0 && (bos.loading || fvg.loading || amd.loading || rebound.loading || reversal.loading || (baseAlternatives.length > 0 && !enginesSettled));
  const scanError = lockedAlternatives.length === 0 ? bos.error || fvg.error || amd.error || rebound.error || reversal.error : null;

  function patchRow(id: string, patch: Partial<ManualRecoveryDraft>) {
    setRows((current) => current.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  }

  function applyQuery(id: string, query: string) {
    const resolved = resolveListedCompany(query);
    patchRow(id, {
      query,
      symbol: resolved?.symbol ?? "",
      name: resolved?.name ?? "",
    });
    setOpenSearch(id);
  }

  function importLosers() {
    if (!losers.length) return;
    setRows((current) => {
      const kept = current.filter((row) => row.query.trim() || row.qty.trim() || row.avg.trim() || row.symbol);
      const have = new Set(kept.map((row) => rowCompany(row)?.symbol).filter(Boolean));
      const added = losers
        .filter((item) => !have.has(item.symbol))
        .map((item, index) => ({
          id: `import-${item.symbol}-${Date.now()}-${index}`,
          query: `${item.name} ${item.symbol}`,
          symbol: item.symbol,
          name: item.name,
          qty: String(item.qty),
          avg: String(roundRiyal(item.entry)),
          selected: true,
        }));
      const next = [...kept, ...added];
      return next.length ? next : [emptyManualRow("row-1")];
    });
  }

  return (
    <section data-recovery-card className="w-full min-w-0 max-w-full overflow-x-hidden rounded-2xl border border-cyan-500/25 bg-tape-panel/90 p-5 text-center text-zinc-100 shadow-glow sm:p-6">
      <div className="mb-5 border-b border-zinc-800 pb-4">
        <h2 className="text-xl font-bold text-zinc-50">{ar.recoveryTitle}</h2>
        <p className="mt-1 max-w-full break-words text-xs text-zinc-400">{ar.recoveryHint}</p>
        {freshness.provisional ? (
          <p data-recovery-provisional className="mx-auto mt-2 max-w-3xl break-words text-xs font-bold text-amber-200">
            {ar.recoveryProvisional}
          </p>
        ) : null}
        <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
          <span className="rounded-full border border-emerald-400/40 bg-emerald-500/15 px-3 py-1 text-xs font-semibold text-emerald-100">
            {activeCandidateFilter === "pure" ? ar.cataloguePure : ar.catalogueAll}
          </span>
          <div role="group" aria-label={ar.recoveryCandidateFilter} className="flex min-w-0 max-w-full flex-wrap items-center justify-center gap-1">
            <button
              type="button"
              onClick={() => setCandidateFilter("pure")}
              className={`min-h-11 rounded-xl border px-3 text-sm ${
                activeCandidateFilter === "pure" ? "border-emerald-400/50 bg-emerald-500/15 text-emerald-50" : "border-zinc-800 bg-zinc-900 text-zinc-200"
              }`}
            >
              {ar.cataloguePure}
            </button>
            {shariahFilter === "pure" ? null : (
              <button
                type="button"
                onClick={() => setCandidateFilter("all")}
                className={`min-h-11 rounded-xl border px-3 text-sm ${
                  activeCandidateFilter === "all" ? "border-cyan-400/50 bg-cyan-500/15 text-cyan-50" : "border-zinc-800 bg-zinc-900 text-zinc-200"
                }`}
              >
                {ar.catalogueAll}
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-center gap-2">
        <button
          type="button"
          onClick={() => setRows((current) => current.map((row) => ({ ...row, selected: true })))}
          className="min-h-11 rounded-xl border border-cyan-400/40 bg-cyan-500/10 px-3 text-sm text-cyan-50"
        >
          {ar.recoverySelectAll}
        </button>
        <button
          type="button"
          onClick={() => setRows((current) => current.map((row) => ({ ...row, selected: false })))}
          className="min-h-11 rounded-xl border border-zinc-800 bg-zinc-900 px-3 text-sm text-zinc-200"
        >
          {ar.recoveryClearSelect}
        </button>
        <button
          type="button"
          onClick={() => setRows((current) => [...current, emptyManualRow(`row-${Date.now()}`)])}
          className="min-h-11 rounded-xl border border-zinc-800 bg-zinc-900 px-3 text-sm text-zinc-200"
        >
          {ar.recoveryAddRow}
        </button>
        <button
          type="button"
          onClick={importLosers}
          disabled={!losers.length}
          className="min-h-11 rounded-xl border border-zinc-800 bg-zinc-900 px-3 text-sm text-zinc-200 disabled:opacity-40"
        >
          {ar.recoveryImportLosers}
        </button>
      </div>

      {!hydrated ? (
        <div className="mt-4">
          <DataSkeleton kind="table" rows={2} />
        </div>
      ) : (
        <div className="mx-auto mt-4 grid w-full min-w-0 max-w-3xl gap-3 overflow-x-hidden">
          {pricedRows.map((item) => {
            const matches = openSearch === item.row.id ? searchListedCompanies(item.row.query, 6) : [];
            return (
              <div key={item.row.id} className="min-w-0 rounded-2xl border border-zinc-800 bg-zinc-950/40 p-3 text-right">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="flex min-h-11 items-center gap-2 text-sm text-zinc-200">
                    <input
                      type="checkbox"
                      checked={item.row.selected}
                      onChange={(event) => patchRow(item.row.id, { selected: event.target.checked })}
                      aria-label={ar.recoverySelectRow}
                      className="h-4 w-4 accent-cyan-400"
                    />
                    <span>{ar.recoverySelectRow}</span>
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setRows((current) => {
                        const next = current.filter((row) => row.id !== item.row.id);
                        return next.length ? next : [emptyManualRow("row-1")];
                      })
                    }
                    className="min-h-11 rounded-xl border border-rose-500/30 px-3 text-sm text-rose-100"
                  >
                    {ar.recoveryRemoveRow}
                  </button>
                </div>
                <div className="mt-2 grid gap-2 sm:grid-cols-3">
                  <label className="block min-w-0 text-xs text-zinc-400">
                    {ar.recoveryCompany}
                    <input
                      value={item.row.query}
                      onChange={(event) => applyQuery(item.row.id, event.target.value)}
                      onFocus={() => setOpenSearch(item.row.id)}
                      onBlur={() => window.setTimeout(() => setOpenSearch((current) => (current === item.row.id ? "" : current)), 150)}
                      className="mt-1 min-h-11 w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 text-sm text-zinc-100 outline-none"
                    />
                  </label>
                  <label className="block min-w-0 text-xs text-zinc-400">
                    {ar.recoveryQty}
                    <input
                      value={item.row.qty}
                      onChange={(event) => patchRow(item.row.id, { qty: event.target.value })}
                      inputMode="decimal"
                      className="mt-1 min-h-11 w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 text-center font-mono text-sm text-zinc-100 outline-none"
                      dir="ltr"
                    />
                  </label>
                  <label className="block min-w-0 text-xs text-zinc-400">
                    {ar.recoveryAvg}
                    <input
                      value={item.row.avg}
                      onChange={(event) => patchRow(item.row.id, { avg: event.target.value })}
                      inputMode="decimal"
                      className="mt-1 min-h-11 w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 text-center font-mono text-sm text-zinc-100 outline-none"
                      dir="ltr"
                    />
                  </label>
                </div>
                {matches.length ? (
                  <div className="mt-2 flex flex-wrap justify-center gap-1">
                    {matches.map((company) => (
                      <button
                        key={company.symbol}
                        type="button"
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => {
                          patchRow(item.row.id, {
                            query: `${company.name} ${company.symbol}`,
                            symbol: company.symbol,
                            name: company.name,
                          });
                          setOpenSearch("");
                        }}
                        className="min-h-11 max-w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 text-xs text-zinc-100"
                      >
                        <span className="inline-flex items-center break-words">
                          {company.name}
                          <PureCrescent symbol={company.symbol} />
                        </span>{" "}
                        <span className="font-mono text-zinc-400" dir="ltr">
                          {company.symbol}
                        </span>
                      </button>
                    ))}
                  </div>
                ) : null}
                <div className="mt-3 grid gap-2 sm:grid-cols-3">
                  <p className="text-xs text-zinc-400">
                    {ar.recoveryLast}
                    <span className="mt-1 block font-mono text-sm text-zinc-100" dir="ltr">
                      {item.price == null ? "—" : formatPrice(item.price)}
                    </span>
                    {item.company && item.price == null ? <span className="mt-1 block text-[11px] text-zinc-500">{ar.recoveryPriceMissing}</span> : null}
                  </p>
                  <p className="text-xs text-zinc-400">
                    {ar.recoveryUnrealizedPct}
                    <span className={`mt-1 block font-mono text-sm ${signedClass(item.view.percent ?? 0)}`} dir="ltr">
                      {percentOrDash(item.view.percent)}
                    </span>
                  </p>
                  <p className="text-xs text-zinc-400">
                    {ar.recoveryUnrealizedAmt}
                    <span className={`mt-1 block font-mono text-sm ${signedClass(item.view.amount ?? 0)}`} dir="ltr">
                      {moneyOrDash(item.view.amount)}
                    </span>
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <div className="rounded-2xl border border-zinc-800 bg-zinc-950/40 p-4">
          <p className="text-[11px] text-zinc-500">{ar.recoveryTotalAll}</p>
          <p className={`mt-1 font-mono text-lg ${signedClass(allLoss.amount ?? 0)}`} dir="ltr">
            {moneyOrDash(allLoss.amount)}
          </p>
          <p className={`mt-1 font-mono text-sm ${signedClass(allLoss.percent ?? 0)}`} dir="ltr">
            {percentOrDash(allLoss.percent)}
          </p>
        </div>
        <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-4">
          <p className="text-[11px] text-zinc-500">{ar.recoverySelectedLoss}</p>
          <p className={`mt-1 font-mono text-lg ${signedClass(selectedLoss.amount ?? 0)}`} dir="ltr">
            {moneyOrDash(selectedLoss.amount)}
          </p>
          <p className={`mt-1 font-mono text-sm ${signedClass(selectedLoss.percent ?? 0)}`} dir="ltr">
            {percentOrDash(selectedLoss.percent)}
          </p>
        </div>
      </div>

      {selectedCount === 0 ? <p className="mt-3 text-sm text-zinc-500">{ar.recoveryNoneSelected}</p> : null}

      {scanError ? (
        <p className="mt-4 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">{scanError}</p>
      ) : null}

      <div className="mt-4">
        <p className="text-[11px] text-zinc-500">{ar.recoveryPercentLabel}</p>
        <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
          {[50, 100].map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => {
                setRecoveryPercent(preset);
                setCustomPercent("");
              }}
              className={`min-h-11 rounded-xl border px-3 text-sm ${
                recoveryPercent === preset && customPercent === ""
                  ? "border-cyan-400/50 bg-cyan-500/15 text-cyan-50"
                  : "border-zinc-800 bg-zinc-900 text-zinc-200"
              }`}
            >
              {preset}%
            </button>
          ))}
          <label className="flex min-h-11 items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-900 px-3 text-sm text-zinc-200">
            <span>{ar.recoveryPercentCustom}</span>
            <input
              value={customPercent}
              onChange={(event) => {
                const next = event.target.value;
                setCustomPercent(next);
                if (next.trim()) setRecoveryPercent(recoveryPercentValue(next));
              }}
              inputMode="decimal"
              aria-label={ar.recoveryPercentCustom}
              className="w-16 bg-transparent text-center font-mono text-sm text-zinc-100 outline-none"
              dir="ltr"
            />
          </label>
        </div>
        <p className="mt-3 text-xs text-zinc-400">
          {ar.recoveryTargetAmount}
          <span className="mt-1 block font-mono text-lg text-cyan-100" dir="ltr">
            {selectedLoss.loss > 0 && Number.isFinite(targetAmount) ? formatMoney(targetAmount) : "—"}
          </span>
        </p>
      </div>

      {selectedLoss.loss > 0 ? (
        <>
          <p className="mt-4 rounded-xl border border-cyan-500/20 bg-cyan-500/10 px-4 py-3 text-sm text-cyan-100">{ar.recoveryNoAverage}</p>
          {lockedAlternatives.length ? (
            <div className="mt-6">
              <div className="mb-3 flex flex-wrap items-center justify-center gap-2">
                <h3 className="text-sm font-bold text-zinc-100">{ar.recoveryAllocTitle}</h3>
                <button
                  type="button"
                  onClick={() => {
                    planReadyRef.current = !scansLoading;
                    setPlanLock(freezeRecoveryPlan(null, alternatives, targetAmount, true));
                  }}
                  className="min-h-11 rounded-xl border border-cyan-400/40 bg-cyan-500/10 px-3 text-sm text-cyan-50"
                >
                  {ar.recoveryRefreshEntry}
                </button>
              </div>
              <div className="grid w-full min-w-0 max-w-full grid-cols-1 gap-3 overflow-x-hidden sm:grid-cols-2">
                {lockedAlternatives.map((row) => (
                  <AlternativeCard key={row.symbol} row={row} livePrice={liveAltPrices.get(row.symbol)} onOpen={onOpenSymbol} />
                ))}
              </div>
            </div>
          ) : loading ? (
            <div className="mt-6">
              <DataSkeleton kind="table" rows={3} />
            </div>
          ) : (
            <p className="mt-4 text-sm text-zinc-500">{ar.recoveryEmptyAlts}</p>
          )}
        </>
      ) : (
        <p className="mt-6 text-sm text-zinc-500">{ar.recoveryIdle}</p>
      )}

      <p className="mt-4 max-w-full break-words text-xs leading-relaxed text-zinc-500">{ar.recoveryHint}</p>
    </section>
  );
}

export default RecoveryCard;
