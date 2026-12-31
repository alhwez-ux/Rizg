"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { DataSkeleton } from "@/components/DataSkeleton";
import { LossFlag } from "@/components/LossFlag";
import { PureCrescent } from "@/components/PureCrescent";
import { useIntradayScalp } from "@/hooks/useIntradayScalp";
import { useTapeLastPrices } from "@/hooks/useTapeLastPrices";
import { ar } from "@/lib/ar";
import { AdvisorStructurePanel } from "@/components/AdvisorStructurePanel";
import { isAudioUnlocked, playAdvisorCue, playSoftCue, unlockAudio } from "@/lib/audio";
import type { DailyOpportunityRow } from "@/lib/dailyOpportunities";
import { listedNameFor } from "@/lib/listedCompanies";
import { signedClass } from "@/lib/market-tone";
import { shortCompanyName } from "@/lib/shortCompanyName";
import { emptyBook, readStoredBook, writeAdvisorOrders, type AdvisorBuyOrder, type PaperBook } from "@/lib/paperPortfolio";
import {
  advisorEligible,
  alertLevels,
  buildAdvisorPlan,
  customProfitPercent,
  observeTarget,
  readCapital,
  sellPrice,
  sellQuantity,
  type AdvisorCandidate,
  type AdvisorHorizon,
  type SellMode,
  type TargetLatch,
} from "@/lib/smartAdvisor";
import type { ShariahFilter } from "@/lib/shariah";
import { holdingPnl, portfolioTickers, shouldDispatchTargetAlert, targetNoticeBody } from "@/lib/targetNotice";
import { useQuoteFreshness } from "@/hooks/useQuoteFreshness";
import { confirmSignal, type ConfirmHold } from "@/lib/alertGate";
import { nearFirstTarget } from "@/lib/wadaaniStructure";

const CAPITAL_KEY = "rizg-advisor-capital";
const HORIZON_KEY = "rizg-advisor-horizon";

function money(value: number): string {
  return value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function shares(value: number): string {
  return Math.floor(value).toLocaleString("en-US", { maximumFractionDigits: 0 });
}

function fromDaily(rows: DailyOpportunityRow[]): AdvisorCandidate[] {
  return rows.map((row) => ({
    symbol: row.symbol,
    name: row.name,
    sector: row.sector,
    score: row.score,
    buy: Number(row.entry_price),
    target: Number(row.target_price),
    stop: Number(row.stop_loss),
    status: row.shariah_status,
  }));
}

function fromScalp(rows: { symbol: string; name: string; sector: string; score: number; entry: number; target: number; stop: number; shariahStatus: string | null }[]): AdvisorCandidate[] {
  return rows.map((row) => ({
    symbol: row.symbol,
    name: row.name,
    sector: row.sector,
    score: row.score,
    buy: row.entry,
    target: row.target,
    stop: row.stop,
    status: row.shariahStatus,
  }));
}

export function SmartAdvisorCard({
  shariahFilter,
  dailyRows,
  dailyLoading,
  dailyError,
}: {
  shariahFilter: ShariahFilter;
  dailyRows: DailyOpportunityRow[];
  dailyLoading: boolean;
  dailyError: string | null;
}) {
  const scalp = useIntradayScalp();
  const [capitalText, setCapitalText] = useState("");
  const [horizon, setHorizon] = useState<AdvisorHorizon>("intraday");
  const [ready, setReady] = useState(false);
  const [soundOn, setSoundOn] = useState(false);
  const [muted, setMuted] = useState(false);
  const [screenNotice, setScreenNotice] = useState<"off" | "on" | "denied" | "unsupported">("off");
  const [book, setBook] = useState<PaperBook>(() => emptyBook());
  const [targetBanner, setTargetBanner] = useState<string | null>(null);
  const [profitDraft, setProfitDraft] = useState<Record<string, string>>({});
  const [sellMode, setSellMode] = useState<Record<string, SellMode>>({});
  const [partialDraft, setPartialDraft] = useState<Record<string, string>>({});
  const latches = useRef(new Map<string, TargetLatch>());

  useEffect(() => {
    try {
      const savedCapital = sessionStorage.getItem(CAPITAL_KEY);
      const savedHorizon = sessionStorage.getItem(HORIZON_KEY);
      if (savedCapital) setCapitalText(savedCapital);
      if (savedHorizon === "short" || savedHorizon === "intraday") setHorizon(savedHorizon);
    } catch {
      /* this visit still accepts what the trader types */
    }
    setSoundOn(isAudioUnlocked());
    setBook(readStoredBook());
    setScreenNotice(readNoticePermission());
    setReady(true);
  }, []);

  useEffect(() => {
    const pull = () => setBook(readStoredBook());
    window.addEventListener("storage", pull);
    const timer = window.setInterval(pull, 8_000);
    return () => {
      window.removeEventListener("storage", pull);
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (!ready) return;
    try {
      sessionStorage.setItem(CAPITAL_KEY, capitalText);
      sessionStorage.setItem(HORIZON_KEY, horizon);
    } catch {
      /* the fields stay filled for this visit */
    }
  }, [capitalText, horizon, ready]);

  const armSound = () => {
    void unlockAudio().then((ok) => setSoundOn(ok || isAudioUnlocked()));
  };

  const candidates = useMemo(
    () => (horizon === "intraday" ? fromScalp(scalp.rows) : fromDaily(dailyRows)),
    [dailyRows, horizon, scalp.rows],
  );
  const capital = readCapital(capitalText);
  const plan = useMemo(() => buildAdvisorPlan(candidates, capital, shariahFilter), [candidates, capital, shariahFilter]);
  const symbols = useMemo(() => {
    const held = book.positions.map((row) => row.symbol);
    return [...new Set([...plan.positions.map((row) => row.symbol), ...held])];
  }, [book.positions, plan.positions]);
  const livePrices = useTapeLastPrices(symbols);
  const freshness = useQuoteFreshness();
  const targetConfirm = useRef(new Map<string, ConfirmHold>());

  useEffect(() => {
    let cue = false;
    for (const position of plan.positions) {
      const price = livePrices.get(position.symbol);
      if (price == null) continue;
      const custom = customProfitPercent(profitDraft[position.symbol] ?? "");
      for (const level of alertLevels(position.buy, position.target, custom)) {
        const key = `${position.symbol}@${Math.round(level * 100)}`;
        const observed = observeTarget(latches.current.get(key), price, level);
        const audible = isAudioUnlocked() && document.visibilityState === "visible";
        if (observed.fire && !audible) {
          latches.current.set(key, { seen: true, armed: true });
          continue;
        }
        latches.current.set(key, { seen: observed.seen, armed: observed.armed });
        if (observed.fire) cue = true;
      }
    }
    if (cue && freshness.alertsAllowed) playAdvisorCue();
  }, [freshness.alertsAllowed, livePrices, plan.positions, profitDraft]);

  const held = useMemo(() => portfolioTickers(book.positions), [book.positions]);
  const nearTargets = useMemo(() => {
    const rows: { symbol: string; name: string; target: number }[] = [];
    const seen = new Set<string>();
    const planned = new Map(plan.positions.map((row) => [row.symbol, row]));
    for (const position of book.positions) {
      const symbol = position.symbol.trim().toUpperCase();
      const target = position.targetPrice ?? planned.get(symbol)?.target;
      if (!symbol || seen.has(symbol) || target == null || !(target > 0)) continue;
      if (!advisorEligible({ symbol, name: position.name, sector: "", status: null }, shariahFilter)) continue;
      const price = livePrices.get(symbol);
      if (!nearFirstTarget(price, target)) continue;
      seen.add(symbol);
      rows.push({ symbol, name: position.name, target });
    }
    for (const position of plan.positions) {
      if (seen.has(position.symbol) || !nearFirstTarget(livePrices.get(position.symbol), position.target)) continue;
      seen.add(position.symbol);
      rows.push({ symbol: position.symbol, name: position.name, target: position.target });
    }
    const owned = portfolioTickers(book.positions);
    return rows.sort((left, right) => Number(owned.has(right.symbol)) - Number(owned.has(left.symbol)));
  }, [book.positions, livePrices, plan.positions, shariahFilter]);

  useEffect(() => {
    const heldNear = nearTargets.filter((row) => shouldDispatchTargetAlert(held.has(row.symbol), true));
    const active = new Set(heldNear.map((row) => row.symbol));
    for (const symbol of [...targetConfirm.current.keys()]) {
      if (!active.has(symbol)) confirmSignal(targetConfirm.current, symbol, false);
    }
    if (!heldNear.length || !freshness.alertsAllowed) {
      setTargetBanner(null);
      return;
    }
    const confirmed = heldNear.filter((row) =>
      confirmSignal(
        targetConfirm.current,
        row.symbol,
        true,
        2,
        `${freshness.receivedAt ?? ""}:${livePrices.get(row.symbol) ?? ""}`,
      ),
    );
    if (!confirmed.length) {
      setTargetBanner(null);
      return;
    }
    const first = confirmed[0];
    const pnl = holdingPnl(book.positions, first.symbol, livePrices.get(first.symbol));
    setTargetBanner(targetNoticeBody(first.name, first.symbol, pnl));
    if (muted || !isAudioUnlocked() || document.visibilityState !== "visible") return;
    for (const row of confirmed) {
      const key = `rizg-target-near:${row.symbol}:${row.target.toFixed(2)}`;
      if (!claimNotice(key)) continue;
      playSoftCue();
      void pushTargetNotice(targetNoticeBody(row.name, row.symbol, holdingPnl(book.positions, row.symbol, livePrices.get(row.symbol))), key);
    }
  }, [book.positions, freshness.alertsAllowed, held, livePrices, muted, nearTargets]);

  const loading = horizon === "intraday" ? scalp.loading : dailyLoading;
  const error = horizon === "intraday" ? scalp.error : dailyError;

  useEffect(() => {
    if (!ready || (loading && candidates.length === 0)) return;
    if (plan.reason !== "ok") {
      writeAdvisorOrders([]);
      return;
    }
    const orders: AdvisorBuyOrder[] = plan.positions.map((position) => {
      const custom = customProfitPercent(profitDraft[position.symbol] ?? "");
      const mode = sellMode[position.symbol] ?? "full";
      const partialRaw = Number(
        (partialDraft[position.symbol] ?? "").replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit))).replace("٫", "."),
      );
      const partialQty = Number.isFinite(partialRaw) && partialRaw > 0 ? partialRaw : null;
      return {
        symbol: position.symbol,
        name: shortCompanyName(listedNameFor(position.symbol) || position.name),
        qty: position.qty,
        price: position.buy,
        target: sellPrice(position.buy, position.target, custom),
        stop: position.stop,
        sellQty: sellQuantity(position.qty, mode, partialQty),
      };
    });
    writeAdvisorOrders(orders);
  }, [candidates.length, loading, partialDraft, plan, profitDraft, ready, sellMode]);

  return (
    <section
      dir="rtl"
      onPointerDown={armSound}
      className="box-border w-full min-w-0 max-w-full overflow-x-hidden rounded-2xl border border-sky-500/20 bg-tape-panel/90 p-4 text-center text-zinc-100 shadow-glow sm:p-6"
    >
      <div className="mx-auto max-w-3xl border-b border-zinc-800 pb-4">
        <h2 className="text-xl font-bold text-zinc-50 sm:text-2xl">{ar.advisorTitle}</h2>
        <p className="mx-auto mt-3 max-w-3xl text-sm leading-7 text-zinc-300">{ar.advisorIntro}</p>
        <p className="mx-auto mt-2 max-w-3xl text-xs leading-6 text-zinc-500">{ar.advisorMethod}</p>
      </div>

      <div className="mx-auto mt-5 flex w-full min-w-0 max-w-xl flex-col items-center gap-4">
        <label className="flex w-full min-w-0 max-w-xs flex-col items-center gap-1.5 text-sm font-bold text-zinc-200">
          {ar.advisorCapital}
          <input
            inputMode="decimal"
            value={capitalText}
            placeholder="0.00"
            aria-label={ar.advisorCapital}
            onChange={(event) => setCapitalText(event.target.value)}
            className="box-border w-full max-w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-center font-mono text-base text-zinc-50 outline-none focus:border-sky-400"
          />
          <span className="text-[11px] font-normal text-zinc-500">{ar.advisorCapitalUnit}</span>
        </label>

        <div className="w-full min-w-0">
          <p className="mb-2 text-sm font-bold text-zinc-200">{ar.advisorHorizon}</p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            {(["intraday", "short"] as const).map((item) => {
              const selected = horizon === item;
              const label = item === "intraday" ? ar.advisorIntraday : ar.advisorShort;
              return (
                <button
                  key={item}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setHorizon(item)}
                  className={`max-w-full rounded-full border px-4 py-2 text-sm font-bold ${
                    selected
                      ? "border-sky-300/50 bg-sky-500/20 text-sky-50"
                      : "border-zinc-700 bg-zinc-950 text-zinc-300 hover:bg-zinc-900"
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-2">
          {soundOn ? (
            <p className="text-[11px] text-emerald-200/90">{ar.advisorSoundOn}</p>
          ) : (
            <button
              type="button"
              onClick={armSound}
              className="max-w-full rounded-full border border-amber-300/40 bg-amber-400/10 px-4 py-2 text-sm font-bold text-amber-100"
            >
              {ar.advisorSound}
            </button>
          )}
          <button
            type="button"
            aria-pressed={muted}
            onClick={() => setMuted((current) => !current)}
            className="max-w-full rounded-full border border-zinc-700 px-4 py-2 text-sm font-bold text-zinc-200"
          >
            {muted ? ar.advisorUnmute : ar.advisorMute}
          </button>
          <button
            type="button"
            onClick={() => {
              void enableScreenNotice().then(setScreenNotice);
            }}
            className="max-w-full rounded-full border border-sky-300/40 bg-sky-500/10 px-4 py-2 text-sm font-bold text-sky-50"
          >
            {screenNotice === "on" ? ar.advisorScreenOn : ar.advisorScreenNotice}
          </button>
        </div>
        {screenNotice === "denied" || screenNotice === "unsupported" ? (
          <p className="max-w-full text-xs text-amber-100">{ar.advisorScreenDenied}</p>
        ) : null}
      </div>
      {targetBanner ? (
        <p className="mx-auto mt-4 w-fit max-w-full break-words rounded-full border border-emerald-300/40 bg-emerald-400/10 px-3 py-1 text-xs font-bold text-emerald-50">
          {targetBanner}
        </p>
      ) : null}
      <AdvisorStructurePanel shariahFilter={shariahFilter} muted={muted} />

      <p className="mx-auto mt-4 max-w-3xl text-[11px] leading-6 text-zinc-500">{ar.advisorExclude}</p>

      <div className="mt-5 w-full min-w-0">
        {!ready || (loading && plan.reason === "none" && candidates.length === 0) ? (
          <DataSkeleton kind="grid" rows={2} />
        ) : error && plan.reason === "none" ? (
          <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">{error}</p>
        ) : plan.reason === "capital" ? (
          <p className="rounded-xl border border-dashed border-zinc-800 px-4 py-8 text-sm text-zinc-400">{ar.advisorCapitalEmpty}</p>
        ) : plan.reason === "none" ? (
          <p className="rounded-xl border border-dashed border-zinc-800 px-4 py-8 text-sm text-zinc-400">{ar.advisorEmpty}</p>
        ) : plan.reason === "small" ? (
          <p className="rounded-xl border border-dashed border-zinc-800 px-4 py-8 text-sm text-zinc-400">{ar.advisorTooSmall}</p>
        ) : (
          <>
            {plan.unallocated > 0 ? (
              <p className="mb-3 text-xs text-zinc-400">
                {ar.advisorLeft}:{" "}
                <span dir="ltr" className="font-mono tabular-nums text-zinc-200">
                  {money(plan.unallocated)}
                </span>
              </p>
            ) : null}
            <div className="grid w-full min-w-0 grid-cols-1 items-stretch gap-3 lg:grid-cols-2">
              {plan.positions.map((position) => {
                const custom = customProfitPercent(profitDraft[position.symbol] ?? "");
                const draft = profitDraft[position.symbol] ?? "";
                const invalidDraft = draft.trim() !== "" && custom == null;
                const sell = sellPrice(position.buy, position.target, custom);
                const mode = sellMode[position.symbol] ?? "full";
                const partialRaw = Number(
                  (partialDraft[position.symbol] ?? "").replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit))).replace("٫", "."),
                );
                const partialQty = Number.isFinite(partialRaw) && partialRaw > 0 ? partialRaw : null;
                const selling = sellQuantity(position.qty, mode, partialQty);
                const live = livePrices.get(position.symbol) ?? null;
                const reached = live != null && alertLevels(position.buy, position.target, custom).some((level) => live >= level);
                const title = shortCompanyName(listedNameFor(position.symbol) || position.name);
                return (
                  <article key={position.symbol} className="box-border flex h-full min-w-0 flex-col rounded-2xl border border-zinc-800 bg-zinc-950/70 p-3 sm:p-4">
                    <div className="min-w-0">
                      <p className="break-words text-base font-bold text-zinc-50">
                        {title || position.symbol}
                        <PureCrescent symbol={position.symbol} />
                        <LossFlag symbol={position.symbol} />
                      </p>
                      <p className="mt-1 font-mono text-xs text-zinc-400" dir="ltr">
                        {position.symbol}
                      </p>
                      <p className="mt-1 break-words text-xs text-sky-200/80">{position.sector}</p>
                    </div>
                    {reached ? (
                      <p className="mx-auto mt-3 w-fit max-w-full rounded-full border border-emerald-300/40 bg-emerald-400/15 px-3 py-1 text-xs font-bold text-emerald-100">
                        {ar.advisorHit}
                      </p>
                    ) : null}
                    {nearFirstTarget(live, sell) ? (
                      <p className="mx-auto mt-3 w-fit max-w-full rounded-full border border-emerald-300/40 bg-emerald-400/10 px-3 py-1 text-xs font-bold text-emerald-50">
                        {ar.advisorNearTarget}
                      </p>
                    ) : null}
                    <div className="mt-3 grid grid-cols-2 gap-2 min-[420px]:grid-cols-3">
                      <Field label={ar.advisorBuy} value={money(position.buy)} />
                      <Field label={ar.advisorQty} value={shares(position.qty)} />
                      <Field label={ar.advisorSell} value={money(sell)} />
                      <Field label={ar.advisorExit} value={money(position.stop)} tone="exit" />
                      <Field label={ar.advisorSlice} value={money(position.slice)} />
                      <Field label={ar.advisorLive} value={live == null ? "—" : money(live)} />
                    </div>

                    <div className="mt-3 min-w-0">
                      <p className="text-[11px] text-zinc-500">{ar.advisorProfit}</p>
                      <p className="mt-1 text-xs text-zinc-300">
                        {ar.advisorProfitSuggested}{" "}
                        <span dir="ltr" className={`font-mono font-bold tabular-nums ${signedClass(position.suggestedPercent)}`}>
                          {position.suggestedPercent.toFixed(2)}%
                        </span>
                      </p>
                      <input
                        inputMode="decimal"
                        aria-label={ar.advisorProfit}
                        value={draft}
                        placeholder={position.suggestedPercent.toFixed(2)}
                        onChange={(event) =>
                          setProfitDraft((current) => ({ ...current, [position.symbol]: event.target.value }))
                        }
                        className="mx-auto mt-2 box-border w-full max-w-[8rem] rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-center font-mono text-sm text-zinc-50 outline-none focus:border-sky-400"
                      />
                      <p className={`mt-1 text-[11px] leading-5 ${invalidDraft ? "text-amber-200" : "text-zinc-500"}`}>
                        {ar.advisorProfitRange}
                      </p>
                    </div>

                    <div className="mt-3 min-w-0">
                      <p className="text-[11px] text-zinc-500">{ar.advisorSellQty}</p>
                      <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
                        <button
                          type="button"
                          aria-pressed={mode === "partial"}
                          disabled={position.qty < 2}
                          onClick={() => setSellMode((current) => ({ ...current, [position.symbol]: "partial" }))}
                          className={`max-w-full rounded-full border px-3 py-1.5 text-xs font-bold disabled:cursor-not-allowed disabled:opacity-40 ${
                            mode === "partial"
                              ? "border-sky-300/50 bg-sky-500/20 text-sky-50"
                              : "border-zinc-700 bg-zinc-950 text-zinc-300"
                          }`}
                        >
                          {ar.advisorPartial}
                        </button>
                        <button
                          type="button"
                          aria-pressed={mode === "full"}
                          onClick={() => setSellMode((current) => ({ ...current, [position.symbol]: "full" }))}
                          className={`max-w-full rounded-full border px-3 py-1.5 text-xs font-bold ${
                            mode === "full"
                              ? "border-sky-300/50 bg-sky-500/20 text-sky-50"
                              : "border-zinc-700 bg-zinc-950 text-zinc-300"
                          }`}
                        >
                          {ar.advisorFull}
                        </button>
                      </div>
                      {position.qty < 2 ? <p className="mt-2 text-[11px] text-zinc-500">{ar.advisorSingle}</p> : null}
                      {mode === "partial" && position.qty >= 2 ? (
                        <label className="mt-2 flex flex-col items-center gap-1 text-[11px] text-zinc-500">
                          {ar.advisorPartialQty}
                          <input
                            inputMode="numeric"
                            aria-label={ar.advisorPartialQty}
                            value={partialDraft[position.symbol] ?? ""}
                            placeholder={String(sellQuantity(position.qty, "partial", null))}
                            onChange={(event) =>
                              setPartialDraft((current) => ({ ...current, [position.symbol]: event.target.value }))
                            }
                            className="box-border w-full max-w-[8rem] rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-center font-mono text-sm text-zinc-50 outline-none focus:border-sky-400"
                          />
                        </label>
                      ) : null}
                      <p className="mt-2 text-xs text-zinc-300">
                        {ar.advisorSold}:{" "}
                        <span dir="ltr" className="font-mono font-bold tabular-nums text-zinc-50">
                          {shares(selling)}
                        </span>
                      </p>
                    </div>
                  </article>
                );
              })}
            </div>
          </>
        )}
      </div>
    </section>
  );
}

function claimNotice(key: string): boolean {
  try {
    if (sessionStorage.getItem(key)) return false;
    sessionStorage.setItem(key, "1");
    return true;
  } catch {
    return true;
  }
}

function readNoticePermission(): "off" | "on" | "denied" | "unsupported" {
  if (typeof Notification === "undefined") return "unsupported";
  if (Notification.permission === "granted") return "on";
  if (Notification.permission === "denied") return "denied";
  return "off";
}

async function enableScreenNotice(): Promise<"off" | "on" | "denied" | "unsupported"> {
  if (typeof Notification === "undefined") return "unsupported";
  if (Notification.permission === "granted") return "on";
  if (Notification.permission === "denied") return "denied";
  try {
    const permission = await Notification.requestPermission();
    return permission === "granted" ? "on" : "denied";
  } catch {
    return "denied";
  }
}

async function pushTargetNotice(body: string, tag: string): Promise<void> {
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  const title = "اقتراب من الهدف الأول";
  try {
    const registration = await navigator.serviceWorker?.getRegistration();
    if (registration) {
      await registration.showNotification(title, { body, tag, dir: "rtl", lang: "ar" });
      return;
    }
  } catch {
    /* the page notification below is the fallback */
  }
  try {
    new Notification(title, { body, tag, dir: "rtl", lang: "ar" });
  } catch {
    /* the on-screen banner stays */
  }
}

function Field({ label, value, tone = "plain" }: { label: string; value: string; tone?: "plain" | "exit" }) {
  return (
    <div className="min-w-0 rounded-xl border border-zinc-800 bg-zinc-900/80 px-2 py-2 text-center">
      <p className="break-words text-[11px] leading-4 text-zinc-500">{label}</p>
      <p
        dir="ltr"
        className={`mt-1 break-all font-mono text-sm font-bold tabular-nums ${tone === "exit" ? "num-down" : "text-zinc-50"}`}
      >
        {value}
      </p>
    </div>
  );
}
