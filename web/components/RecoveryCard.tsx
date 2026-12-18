"use client";

import { useEffect, useMemo, useState } from "react";

import { DataSkeleton } from "@/components/DataSkeleton";
import { useAmdRadar } from "@/hooks/useAmdRadar";
import { useBosQuality } from "@/hooks/useBosQuality";
import { useConnectionGuard } from "@/hooks/useConnectionGuard";
import { useFastRebound } from "@/hooks/useFastRebound";
import { useFvgRadar } from "@/hooks/useFvgRadar";
import { useReversalRadar } from "@/hooks/useReversalRadar";
import { useTapeLastPrices } from "@/hooks/useTapeLastPrices";
import { apiFetch } from "@/lib/api";
import { ar } from "@/lib/ar";
import { guidanceBadgeClass, type FollowedGuidance } from "@/lib/followedGuidance";
import { listedNameFor } from "@/lib/listedCompanies";
import { formatMoney, formatPercent, formatPrice } from "@/lib/liquidity";
import { signedClass } from "@/lib/market-tone";
import { emptyBook, readStoredBook, roundRiyal, type PaperBook, type PaperPosition } from "@/lib/paperPortfolio";
import { portfolioLossGap, recoveryAlternatives, recoveryPercentValue, recoveryTargetAmount, type RecoveryAlternative } from "@/lib/recoveryAlternatives";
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

function PlanPrices({ entry, target, stop }: { entry: number; target: number; stop: number }) {
  return (
    <div className="font-mono text-xs leading-6" dir="ltr">
      <p className="text-zinc-200">
        {ar.recoveryEntry} {formatPrice(entry)}
      </p>
      <p className="num-up">
        {ar.recoveryTarget} {formatPrice(target)}
      </p>
      <p className="num-down">
        {ar.recoveryStop} {formatPrice(stop)}
      </p>
    </div>
  );
}

function AlternativeCard({
  row,
  onOpen,
}: {
  row: RecoveryAlternative;
  onOpen?: (company: { symbol: string; name: string }) => void;
}) {
  const guidance = row.guidance && GUIDANCE.has(row.guidance) ? (row.guidance as FollowedGuidance) : null;
  return (
    <button
      type="button"
      onClick={() => onOpen?.({ symbol: row.symbol, name: row.name })}
      className="w-full min-w-0 rounded-2xl border border-cyan-500/20 bg-zinc-950/50 p-4 text-center transition hover:border-cyan-400/40"
    >
      <div className="flex flex-wrap items-center justify-center gap-2">
        <span className="break-words font-bold text-zinc-50">{row.name}</span>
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
      <div className="mt-3">
        <PlanPrices entry={row.entry} target={row.target} stop={row.stop} />
        <p className="mt-1 font-mono text-xs text-zinc-400" dir="ltr">
          {ar.recoveryUpside} {Number.isFinite(row.target - row.entry) ? formatPrice(row.target - row.entry) : "—"}
          {" · "}
          {ar.recoveryStopGap} {Number.isFinite(row.entry - row.stop) ? formatPrice(row.entry - row.stop) : "—"}
        </p>
      </div>
      <p className="mt-3 text-xs text-zinc-300">
        {ar.recoverySizedCover}
        <span className="mt-1 block font-mono text-sm text-cyan-100" dir="ltr">
          {Number.isFinite(row.allocation) ? formatMoney(row.allocation) : "—"} · {Number.isFinite(row.shares) ? row.shares : "—"} {ar.recoveryShares}
        </span>
      </p>
    </button>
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

export function RecoveryCard({
  shariahFilter = "all",
  onOpenSymbol,
}: {
  shariahFilter?: ShariahFilter;
  onOpenSymbol?: (company: { symbol: string; name: string }) => void;
}) {
  const { isConnected } = useConnectionGuard();
  const [book, setBook] = useState<PaperBook>(emptyBook);
  const [selected, setSelected] = useState("");
  const [candidateFilter, setCandidateFilter] = useState<ShariahFilter>("pure");
  const [recoveryPercent, setRecoveryPercent] = useState(100);
  const [customPercent, setCustomPercent] = useState("");
  const [liquidity, setLiquidity] = useState<Map<string, LiquidityPrint>>(new Map());
  const [pinnedLiquidity, setPinnedLiquidity] = useState<Map<string, LiquidityPrint> | null>(null);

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

  const symbols = useMemo(
    () => [...new Set(book.positions.map((item) => item.symbol.trim().toUpperCase()).filter((symbol) => /^\d{4}$/.test(symbol)))],
    [book.positions],
  );
  const marks = useTapeLastPrices(symbols);
  const losers = useMemo(() => losingHoldings(book.positions, marks, shariahFilter), [book.positions, marks, shariahFilter]);
  const holding = losers.find((row) => row.symbol === selected) ?? losers[0] ?? null;

  useEffect(() => {
    if (!holding) {
      if (selected) setSelected("");
      return;
    }
    if (selected !== holding.symbol) setSelected(holding.symbol);
  }, [holding, selected]);

  const scansOn = Boolean(holding) && isConnected;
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
  const targetAmount = holding ? recoveryTargetAmount(holding.loss, recoveryPercent) : 0;

  const alternatives = useMemo(() => {
    if (!holding) return [];
    return recoveryAlternatives({
      loss: holding.loss,
      excludeSymbol: holding.symbol,
      filter: activeCandidateFilter,
      recoveryPercent,
      strategy: { bos: bos.rows, fvg: fvg.rows, amd: amd.rows, liquidity: liquidityBook },
      rebound: rebound.rows,
      reversal: reversal.rows,
    });
  }, [activeCandidateFilter, amd.rows, bos.rows, fvg.rows, holding, liquidityBook, rebound.rows, recoveryPercent, reversal.rows]);

  const loading = Boolean(holding) && alternatives.length === 0 && (bos.loading || fvg.loading || amd.loading || rebound.loading || reversal.loading);
  const scanError = alternatives.length === 0 ? bos.error || fvg.error || amd.error || rebound.error || reversal.error : null;

  return (
    <section className="overflow-x-hidden rounded-2xl border border-cyan-500/25 bg-tape-panel/90 p-5 text-center text-zinc-100 shadow-glow sm:p-6">
      <div className="mb-5 border-b border-zinc-800 pb-4">
        <h2 className="text-xl font-bold text-zinc-50">{ar.recoveryTitle}</h2>
        <p className="mt-1 text-xs text-zinc-400">{ar.recoveryHint}</p>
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

      {losers.length ? (
        <div className="mx-auto flex max-w-3xl flex-wrap justify-center gap-2">
          <p className="w-full text-[11px] text-zinc-500">{ar.recoveryPick}</p>
          {losers.map((row) => (
            <button
              key={row.symbol}
              type="button"
              onClick={() => setSelected(row.symbol)}
              className={`min-h-11 rounded-xl border px-3 text-sm ${
                holding?.symbol === row.symbol
                  ? "border-cyan-400/50 bg-cyan-500/15 text-cyan-50"
                  : "border-zinc-800 bg-zinc-900 text-zinc-200"
              }`}
            >
              <span className="break-words">{row.name}</span>{" "}
              <span className="font-mono text-xs text-zinc-400" dir="ltr">
                {row.symbol}
              </span>
            </button>
          ))}
        </div>
      ) : (
        <p className="mt-2 text-sm text-zinc-500">{ar.recoveryNoBook}</p>
      )}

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
            {holding && Number.isFinite(targetAmount) ? formatMoney(targetAmount) : "—"}
          </span>
        </p>
      </div>

      {holding ? (
        <>
          <div className="mt-6 grid gap-3 sm:grid-cols-3">
            <div className="rounded-2xl border border-zinc-800 bg-zinc-950/40 p-4">
              <p className="text-[11px] text-zinc-500">{ar.recoveryLast}</p>
              <p className="mt-1 font-mono text-lg text-zinc-50" dir="ltr">
                {formatPrice(holding.price)}
              </p>
              <p className="mt-1 text-xs text-zinc-400">
                {holding.name} ·{" "}
                <span className="font-mono" dir="ltr">
                  {holding.symbol}
                </span>
              </p>
            </div>
            <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-4">
              <p className="text-[11px] text-zinc-500">{ar.recoveryLossGap}</p>
              <p className={`mt-1 font-mono text-lg ${signedClass(-holding.loss)}`} dir="ltr">
                {formatMoney(-holding.loss)}
              </p>
              <p className={`mt-1 font-mono text-sm ${signedClass(holding.pnlPct ?? 0)}`} dir="ltr">
                {holding.pnlPct == null ? "—" : formatPercent(holding.pnlPct)}
              </p>
            </div>
            <div className="rounded-2xl border border-zinc-800 bg-zinc-950/40 p-4">
              <p className="text-[11px] text-zinc-500">{ar.recoveryValue}</p>
              <p className="mt-1 font-mono text-lg text-zinc-50" dir="ltr">
                {formatMoney(holding.marketValue)}
              </p>
              <p className="mt-1 text-xs text-zinc-500">
                {ar.recoveryCost}{" "}
                <span className="font-mono" dir="ltr">
                  {formatMoney(holding.cost)}
                </span>
              </p>
            </div>
          </div>

          <p className="mt-4 rounded-xl border border-cyan-500/20 bg-cyan-500/10 px-4 py-3 text-sm text-cyan-100">{ar.recoveryNoAverage}</p>

          {alternatives.length ? (
            <div className="mt-6">
              <h3 className="mb-3 text-sm font-bold text-zinc-100">{ar.recoveryAllocTitle}</h3>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {alternatives.map((row) => (
                  <AlternativeCard key={row.symbol} row={row} onOpen={onOpenSymbol} />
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
      ) : losers.length === 0 ? (
        <p className="mt-6 text-sm text-zinc-500">{ar.recoveryIdle}</p>
      ) : null}

      <p className="mt-4 text-xs leading-relaxed text-zinc-500">{ar.recoveryHint}</p>
    </section>
  );
}

export default RecoveryCard;
