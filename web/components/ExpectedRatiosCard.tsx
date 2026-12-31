"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";

import { DataSkeleton } from "@/components/DataSkeleton";
import { useConnectionGuard } from "@/hooks/useConnectionGuard";
import { useLiveFeedQuotes } from "@/hooks/useLiveFeedQuotes";
import { useCanonicalQuote, useQuoteSession } from "@/hooks/useQuoteSession";
import { canonicalCloseFields, watchQuoteSymbols } from "@/lib/quoteSession";
import { LossFlag } from "@/components/LossFlag";
import { PureCrescent } from "@/components/PureCrescent";
import { apiFetch } from "@/lib/api";
import { ar } from "@/lib/ar";
import {
  adoptExpectedPin,
  readExpectedPin,
  VERIFICATION_LABEL,
  VERIFICATION_RANK,
  verificationFinal,
  verificationPrices,
  verificationStatus,
  verificationWindowOpen,
  withVerification,
  writeExpectedPin,
  type ExpectedRatioPin,
  type VerificationStatus,
} from "@/lib/expectedRatioPin";
import { TOP_CLOSE_BADGE, type ExpectedRatioRow, type ExpectedRatiosResponse, type OpeningSurpriseRow } from "@/lib/expectedRatios";
import {
  nextRatioSort,
  orderExpectedRows,
  orderSurpriseRows,
  type RatioSort,
  type RatioSortColumn,
  type SurpriseSortColumn,
} from "@/lib/expectedRatiosTableSort";
import { formatPrice } from "@/lib/liquidity";
import { signedClass } from "@/lib/market-tone";
import { closedSessionDay, holdClosedRows } from "@/lib/closedListPin";
import { sessionPollMs } from "@/lib/sessionPoll";
import { mergeSurprises, moverSurpriseRow, sessionMovers, verificationPricesFromLiveFeed } from "@/lib/sessionMovers";
import { isPostCloseSession } from "@/lib/tasiClock";
import { isBlockedSymbol, passesShariahFilter, type ShariahFilter } from "@/lib/shariah";
import { shortCompanyName } from "@/lib/shortCompanyName";

const MONTHS = [
  "يناير",
  "فبراير",
  "مارس",
  "أبريل",
  "مايو",
  "يونيو",
  "يوليو",
  "أغسطس",
  "سبتمبر",
  "أكتوبر",
  "نوفمبر",
  "ديسمبر",
];

const CELL = "overflow-hidden border border-zinc-600 px-0.5 py-1 align-middle text-[9px] leading-tight sm:text-[11px]";
const NUM = `${CELL} whitespace-nowrap font-mono tabular-nums`;

const RATIO_COLUMNS: { id: RatioSortColumn; label: string; width: string }[] = [
  { id: "name", label: ar.followedColCompany, width: "13%" },
  { id: "symbol", label: ar.followedColSymbol, width: "7%" },
  { id: "close", label: ar.expectedRatiosReference, width: "11%" },
  { id: "trigger", label: ar.expectedRatiosTrigger, width: "13%" },
  { id: "confidence", label: ar.expectedRatiosConfidence, width: "9%" },
  { id: "gain", label: ar.expectedRatiosGain, width: "17%" },
  { id: "note", label: "الإشارة", width: "14%" },
  { id: "verified", label: "التحقق", width: "16%" },
];

const NO_RANKS: ReadonlyMap<string, number> = new Map();

const SURPRISE_COLUMNS: { id: SurpriseSortColumn; label: string; width: string }[] = [
  { id: "name", label: ar.followedColCompany, width: "16%" },
  { id: "symbol", label: ar.followedColSymbol, width: "10%" },
  { id: "price", label: ar.expectedRatiosLivePrice, width: "14%" },
  { id: "move", label: ar.expectedRatiosSurge, width: "16%" },
  { id: "liquidity", label: ar.expectedRatiosLiquidity, width: "14%" },
  { id: "note", label: "الإشارة", width: "30%" },
];

export function ExpectedRatiosCard({
  payload,
  loading,
  error,
  shariahFilter = "all",
  onOpenSymbol,
}: {
  payload: ExpectedRatiosResponse | null;
  loading?: boolean;
  error?: string | null;
  shariahFilter?: ShariahFilter;
  onOpenSymbol?: (company: { symbol: string; name: string }) => void;
}) {
  const { isConnected } = useConnectionGuard();
  const feed = useLiveFeedQuotes();
  const quoteSession = useQuoteSession();
  const [pin, setPin] = useState<ExpectedRatioPin | null>(null);
  const [quotes, setQuotes] = useState<Map<string, number>>(() => new Map());
  const [lasts, setLasts] = useState<Map<string, number>>(() => new Map());
  const [highs, setHighs] = useState<Map<string, number>>(() => new Map());
  const [clock, setClock] = useState(() => Date.now());
  const [ratioSort, setRatioSort] = useState<RatioSort<RatioSortColumn> | null>(null);
  const [surpriseSort, setSurpriseSort] = useState<RatioSort<SurpriseSortColumn> | null>(null);

  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const now = new Date(clock);
    setPin((current) => {
      const base = current ?? readExpectedPin();
      const incoming = payload?.sessionDate
        ? { sessionDate: payload.sessionDate, rows: payload.data, formula: payload.formulaVersion || undefined }
        : null;
      const next = adoptExpectedPin(base, incoming, now);
      if (next !== base) writeExpectedPin(next);
      return next === current ? current : next;
    });
  }, [clock, payload]);

  const watching = Boolean(pin && verificationWindowOpen(pin.sessionDate, new Date(clock)));

  useEffect(() => {
    if (!isConnected || !watching) return;
    let alive = true;
    let timer = 0;
    const pull = async () => {
      try {
        const response = await apiFetch("/api/v1/tickchart/market", { timeoutMs: 20_000 });
        if (!response.ok) return;
        const body = await response.json().catch(() => null);
        if (!alive || !body) return;
        const prices = verificationPrices(body);
        setQuotes(prices);
        setLasts(liveLastPrices(body));
        setHighs(liveHighPrices(body));
        setPin((current) => {
          if (!current) return current;
          const next = withVerification(current, prices, new Date());
          if (next !== current) writeExpectedPin(next);
          return next;
        });
      } catch {
        /* the next print can still confirm the move */
      } finally {
        if (alive) timer = window.setTimeout(pull, sessionPollMs(60_000));
      }
    };
    void pull();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [isConnected, watching]);

  useEffect(() => {
    if (!watching || !feed.live) return;
    const prices = verificationPricesFromLiveFeed(feed);
    if (!prices.size) return;
    setQuotes((current) => {
      const merged = new Map(current);
      for (const [symbol, price] of prices) merged.set(symbol, Math.max(merged.get(symbol) ?? 0, price));
      return merged;
    });
    setLasts((current) => {
      const merged = new Map(current);
      for (const quote of feed.stocks) {
        if (quote.price > 0) merged.set(quote.symbol, quote.price);
      }
      return merged;
    });
    setHighs((current) => {
      const merged = new Map(current);
      for (const quote of feed.stocks) {
        const high = Math.max(quote.high || 0, quote.price || 0);
        if (high > 0) merged.set(quote.symbol, Math.max(merged.get(quote.symbol) ?? 0, high));
      }
      return merged;
    });
    setPin((current) => {
      if (!current) return current;
      const next = withVerification(current, prices, new Date());
      if (next !== current) writeExpectedPin(next);
      return next;
    });
  }, [feed, watching]);

  const movers = useMemo(() => sessionMovers(feed, "all", new Date(clock)).map(moverSurpriseRow), [clock, feed]);
  const incomingSurprises = useMemo(() => mergeSurprises(payload?.surprises ?? [], movers), [movers, payload?.surprises]);
  const source = pin?.rows.length ? pin.rows : (payload?.data ?? []);
  const rows = source.filter((row) => passesShariahFilter(row.symbol, shariahFilter) && !isBlockedSymbol(row.symbol, row.shariahStatus, row.name));
  const surpriseBook = holdClosedRows("expected-surprises", incomingSurprises, {
    closed: isPostCloseSession(new Date(clock)),
    day: closedSessionDay(new Date(clock)),
  });
  const near =
    rows.length === 0
      ? (payload?.near ?? []).filter(
          (row) => passesShariahFilter(row.symbol, shariahFilter) && !isBlockedSymbol(row.symbol, row.shariahStatus, row.name),
        )
      : [];
  const surprises = surpriseBook.filter(
    (row) =>
      passesShariahFilter(row.symbol, shariahFilter) &&
      !isBlockedSymbol(row.symbol, row.shariahStatus, row.name) &&
      !rows.some((item) => item.symbol === row.symbol) &&
      !near.some((item) => item.symbol === row.symbol),
  );
  const final = Boolean(pin && verificationFinal(pin.sessionDate, new Date(clock)));
  const statuses = useMemo(() => {
    const map = new Map<string, VerificationStatus>();
    if (!pin) return map;
    for (const row of pin.rows) {
      const live = watching || final ? quotes.get(row.symbol) : undefined;
      const peak = Math.max(pin.peaks?.[row.symbol] ?? 0, highs.get(row.symbol) ?? 0, live ?? 0) || null;
      const last = canonicalCloseFields(quoteSession.quoteMap.get(row.symbol)).price;
      map.set(
        row.symbol,
        verificationStatus(row, peak, {
          started: watching,
          final,
          hit: pin.verified.includes(row.symbol),
          last,
        }),
      );
    }
    return map;
  }, [final, highs, lasts, pin, quoteSession, quotes, watching]);
  const ranks = useMemo(
    () => new Map([...statuses].map(([symbol, status]) => [symbol, VERIFICATION_RANK[status]] as const)),
    [statuses],
  );
  const ratioRows = useMemo(() => orderExpectedRows(rows, ratioSort, ranks), [ranks, ratioSort, rows]);
  const nearRows = useMemo(() => orderExpectedRows(near, ratioSort, NO_RANKS), [near, ratioSort]);
  const surpriseRows = useMemo(() => orderSurpriseRows(surprises, surpriseSort), [surprises, surpriseSort]);
  useEffect(() => {
    watchQuoteSymbols([...rows, ...near, ...surprises].map((row) => row.symbol));
  }, [near, rows, surprises]);
  const session = (pin?.sessionDate || payload?.sessionDate) ? arabicSessionDate(pin?.sessionDate || payload?.sessionDate || "") : "";

  return (
    <section
      data-expected-ratios
      className="min-w-0 max-w-full touch-pan-y overflow-x-hidden rounded-2xl border border-sky-500/20 bg-tape-panel/90 p-4 text-center text-zinc-100 shadow-glow sm:p-6"
    >
      <style>{`
        [data-expected-table] { width: 100%; max-width: 100%; table-layout: fixed; }
        [data-expected-table] th, [data-expected-table] td { max-width: 0; overflow: hidden; text-align: center; vertical-align: middle; }
        [data-expected-table] th button { white-space: normal; }
      `}</style>
      <div className="mb-4 border-b border-zinc-800 pb-4">
        <h2 className="text-xl font-bold text-zinc-50">{ar.expectedRatiosTitle}</h2>
        <p className="mx-auto mt-1 max-w-2xl text-xs leading-relaxed text-zinc-400">{ar.expectedRatiosHint}</p>
        <p className="mt-2 min-h-4 text-[11px] text-zinc-500">
          {payload?.sessionLabel || "\u00a0"}
          {session ? ` · إغلاق ${session}` : ""}
        </p>
        {payload?.dataDate && payload.sessionDate && payload.dataDate < payload.sessionDate ? (
          <p className="mt-1 text-[11px] text-amber-200">
            {ar.expectedRatiosDataFallback(arabicSessionDate(payload.dataDate))}
          </p>
        ) : null}
      </div>
      {error && rows.length === 0 && near.length === 0 && surprises.length === 0 ? (
        <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">{error}</p>
      ) : loading && rows.length === 0 && near.length === 0 && surprises.length === 0 ? (
        <DataSkeleton kind="table" rows={3} />
      ) : rows.length === 0 && near.length === 0 && surprises.length === 0 ? (
        <p className="rounded-xl border border-dashed border-zinc-800 px-4 py-10 text-sm text-zinc-500">{ar.expectedRatiosEmpty}</p>
      ) : (
        <div className="space-y-5">
          {near.length > 0 ? (
            <div data-expected-near className="w-full min-w-0 max-w-full overflow-x-hidden">
              <h3 className="text-sm font-bold text-sky-100">{ar.expectedRatiosNearTitle}</h3>
              <p className="mb-3 mt-1 text-[11px] leading-relaxed text-zinc-500">
                {ar.expectedRatiosNearHint(payload?.nearMin ?? 60)}
              </p>
              <SortableTable
                columns={RATIO_COLUMNS}
                sort={ratioSort}
                onSort={(column) => setRatioSort((current) => nextRatioSort(current, column))}
              >
                {nearRows.map((row) => (
                  <RatioRowView key={row.symbol} row={row} status="pending" onOpen={onOpenSymbol} />
                ))}
              </SortableTable>
            </div>
          ) : null}
          {rows.length > 0 ? (
            <div className="w-full min-w-0 max-w-full overflow-x-hidden">
              {surprises.length > 0 ? <h3 className="mb-3 text-sm font-bold text-sky-100">{ar.expectedRatiosPriorBadge}</h3> : null}
              <VerificationSummary rows={rows} statuses={statuses} final={final} />
              <SortableTable
                columns={RATIO_COLUMNS}
                sort={ratioSort}
                onSort={(column) => setRatioSort((current) => nextRatioSort(current, column))}
              >
                {ratioRows.map((row) => (
                  <RatioRowView
                    key={row.symbol}
                    row={row}
                    status={statuses.get(row.symbol) ?? "watch"}
                    last={lasts.get(row.symbol) ?? null}
                    high={Math.max(highs.get(row.symbol) ?? 0, pin?.peaks?.[row.symbol] ?? 0) || null}
                    onOpen={onOpenSymbol}
                  />
                ))}
              </SortableTable>
            </div>
          ) : null}
          {surprises.length > 0 ? (
            <div className="w-full min-w-0 max-w-full overflow-x-hidden">
              <h3 className="mb-3 text-sm font-bold text-amber-100">{ar.expectedRatiosSurpriseTitle}</h3>
              <SortableTable
                columns={SURPRISE_COLUMNS}
                sort={surpriseSort}
                onSort={(column) => setSurpriseSort((current) => nextRatioSort(current, column))}
              >
                {surpriseRows.map((row) => (
                  <SurpriseRowView key={row.symbol} row={row} onOpen={onOpenSymbol} />
                ))}
              </SortableTable>
            </div>
          ) : null}
        </div>
      )}
      <p className="mt-4 text-xs leading-relaxed text-zinc-500">{payload?.hint || ar.expectedRatiosHint}</p>
      <p className="mt-1 text-[11px] leading-5 text-zinc-500">{ar.disclaimer}</p>
    </section>
  );
}

function SortableTable<Column extends string>({
  columns,
  sort,
  onSort,
  children,
}: {
  columns: { id: Column; label: string; width: string }[];
  sort: RatioSort<Column> | null;
  onSort: (column: Column) => void;
  children: ReactNode;
}) {
  return (
    <table data-expected-table className="w-full max-w-full table-fixed border-collapse text-center">
      <colgroup>
        {columns.map((column) => (
          <col key={column.id} style={{ width: column.width }} />
        ))}
      </colgroup>
      <thead>
        <tr>
          {columns.map((column) => {
            const active = sort?.column === column.id ? sort.dir : null;
            return (
              <th key={column.id} aria-sort={active === "asc" ? "ascending" : active === "desc" ? "descending" : "none"} className="border border-zinc-600 px-0 py-1 align-middle">
                <button
                  type="button"
                  onClick={() => onSort(column.id)}
                  className={`mx-auto flex w-full min-w-0 max-w-full flex-col items-center justify-center whitespace-normal break-words text-[8px] font-bold leading-tight sm:text-[10px] ${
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
      <tbody>{children}</tbody>
    </table>
  );
}

const STATUS_TONE: Record<VerificationStatus, string> = {
  hit: "followed-up",
  up: "text-emerald-200",
  watch: "text-amber-200",
  miss: "followed-down",
  pending: "text-zinc-400",
};

function VerificationSummary({
  rows,
  statuses,
  final,
}: {
  rows: ExpectedRatioRow[];
  statuses: ReadonlyMap<string, VerificationStatus>;
  final: boolean;
}) {
  if (!rows.length) return null;
  const count = (status: VerificationStatus) => rows.filter((row) => (statuses.get(row.symbol) ?? "pending") === status).length;
  const hit = count("hit");
  const shown: VerificationStatus[] = final ? ["hit", "up", "miss"] : ["hit", "up", "watch"];
  return (
    <p data-verification-summary data-final={final ? "yes" : "no"} className="mb-2 flex max-w-full flex-wrap items-center justify-center gap-x-2 gap-y-0.5 text-[11px] font-bold leading-tight sm:text-xs">
      {shown.map((status) => (
        <span key={status} className={STATUS_TONE[status]}>
          {VERIFICATION_LABEL[status]} {count(status) + (status === "watch" ? count("pending") : 0)}
        </span>
      ))}
      <span className="text-zinc-500">·</span>
      <span dir="ltr" className="whitespace-nowrap text-zinc-200">
        {hit} / {rows.length} تحقّق
      </span>
      {final ? <span className="text-zinc-500">· نهائي عند 15:00</span> : null}
    </p>
  );
}

function RatioRowView({
  row,
  status,
  last,
  high,
  onOpen,
}: {
  row: ExpectedRatioRow;
  status: VerificationStatus;
  last?: number | null;
  high?: number | null;
  onOpen?: (company: { symbol: string; name: string }) => void;
}) {
  const name = shortCompanyName(row.name) || row.name;
  const fields = canonicalCloseFields(useCanonicalQuote(row.symbol));
  const closePrice = fields.price;
  const changePercent = fields.changePct;
  const note = row.reboundBadge || row.badge || ar.expectedRatiosPriorBadge;
  const detail = [row.reason, reboundDetail(row)].filter(Boolean).join(" · ");
  return (
    <tr data-expected-row={row.symbol} className="bg-zinc-950/40">
      <td className={CELL}>
        <button
          type="button"
          title={row.name}
          onClick={() => onOpen?.({ symbol: row.symbol, name: row.name })}
          className="w-full min-w-0 whitespace-normal break-words text-[9px] font-bold leading-tight text-zinc-50 sm:text-[11px]"
        >
          {name}
          <PureCrescent symbol={row.symbol} />
          <LossFlag symbol={row.symbol} />
        </button>
      </td>
      <td className={NUM} dir="ltr">
        {row.symbol}
      </td>
      <td className={NUM} dir="ltr">
        {formatPrice(closePrice)}
      </td>
      <td className={`${NUM} text-sky-100`} dir="ltr">
        {formatPrice(Number(row.triggerPrice))}
      </td>
      <td className={NUM} dir="ltr">
        {row.confidence}%
      </td>
      <td className={CELL}>
        <GainLabel label={row.expectedLabel} low={row.expectedLow} />
      </td>
      <td className={CELL}>
        <p title={detail} className="whitespace-normal break-words text-[8px] font-bold leading-tight text-sky-100 sm:text-[10px]">
          {note}
        </p>
        {row.topClosePriority ? (
          <p
            title={`موقع الإغلاق ${Math.round((row.closeLocation ?? 0) * 100)}% · سيولة صافية ${row.netLiquidityPct?.toFixed(1) ?? "—"}% · متبقٍ للحد الأعلى ${row.limitRoomPct?.toFixed(1) ?? "—"}%`}
            className="mt-0.5 whitespace-normal break-words text-[8px] font-bold leading-tight text-emerald-300 sm:text-[10px]"
          >
            {TOP_CLOSE_BADGE}
          </p>
        ) : null}
        {row.reboundBadge && changePercent != null ? (
          <p dir="ltr" className={`mt-0.5 whitespace-nowrap font-mono text-[8px] font-bold tabular-nums sm:text-[10px] ${signedClass(changePercent)}`} title={fields.openPct != null ? `من الافتتاح ${exactChange(fields.openPct)}` : undefined}>
            {exactChange(changePercent)}
          </p>
        ) : null}
      </td>
      <td data-verified={status} className={`${NUM} font-bold ${STATUS_TONE[status]}`} title={`مرجع ${formatPrice(closePrice)} · أعلى ${formatPrice(high ?? null)} · حالي ${formatPrice(last ?? null)}`}>
        <p>{VERIFICATION_LABEL[status]}</p>
        <p className="mt-0.5 font-mono text-[8px] font-medium tabular-nums text-zinc-400 sm:text-[10px]" dir="ltr">
          {formatPrice(closePrice)} · {closePrice != null ? gainLabel(high, closePrice) : "—"} · {closePrice != null ? gainLabel(last ?? fields.price, closePrice) : "—"}
        </p>
      </td>
    </tr>
  );
}

function SurpriseRowView({
  row,
  onOpen,
}: {
  row: OpeningSurpriseRow;
  onOpen?: (company: { symbol: string; name: string }) => void;
}) {
  const name = shortCompanyName(row.name) || row.name;
  const fields = canonicalCloseFields(useCanonicalQuote(row.symbol));
  const lastPrice = fields.price;
  const changePercent = fields.changePct;
  const liquidity = row.liquidityMultiple == null ? "—" : `${row.liquidityMultiple.toFixed(1)}×`;
  return (
    <tr data-surprise-row={row.symbol} className="bg-zinc-950/40">
      <td className={CELL}>
        <button
          type="button"
          title={row.name}
          onClick={() => onOpen?.({ symbol: row.symbol, name: row.name })}
          className="w-full min-w-0 whitespace-normal break-words text-[9px] font-bold leading-tight text-zinc-50 sm:text-[11px]"
        >
          {name}
          <PureCrescent symbol={row.symbol} />
          <LossFlag symbol={row.symbol} />
        </button>
      </td>
      <td className={NUM} dir="ltr">
        {row.symbol}
      </td>
      <td className={`${NUM} text-amber-100`} dir="ltr">
        {formatPrice(lastPrice)}
      </td>
      <td className={`${NUM} ${signedClass(changePercent)}`} dir="ltr" title={fields.openPct != null ? `من الافتتاح ${exactChange(fields.openPct)}` : undefined}>
        {exactChange(changePercent)}
      </td>
      <td className={NUM} dir="ltr">
        {liquidity}
      </td>
      <td className={CELL}>
        <p title={row.reason} className="whitespace-normal break-words text-[8px] font-bold leading-tight text-amber-100 sm:text-[10px]">
          {row.badge || ar.expectedRatiosSurpriseTitle}
        </p>
      </td>
    </tr>
  );
}

function liveLastPrices(payload: unknown): Map<string, number> {
  return namedPrices(payload, false);
}

function liveHighPrices(payload: unknown): Map<string, number> {
  return namedPrices(payload, true);
}

function namedPrices(payload: unknown, high: boolean): Map<string, number> {
  const map = new Map<string, number>();
  const body = payload && typeof payload === "object" ? (payload as { data?: unknown }) : {};
  const data = Array.isArray(body.data) ? body.data : Array.isArray(payload) ? payload : [];
  for (const item of data) {
    if (!item || typeof item !== "object") continue;
    const raw = item as Record<string, unknown>;
    const symbol = String(raw.symbol ?? "").trim().toUpperCase();
    if (!/^\d{4}$/.test(symbol)) continue;
    const last = Number(raw.last_price ?? raw.price);
    const sessionHigh = Number(raw.session_high ?? raw.high);
    const price = high ? Math.max(Number.isFinite(sessionHigh) ? sessionHigh : 0, Number.isFinite(last) ? last : 0) : last;
    if (Number.isFinite(price) && price > 0) map.set(symbol, price);
  }
  return map;
}

function gainLabel(price: number | null | undefined, reference: number): string {
  if (price == null || !(price > 0) || !(reference > 0)) return "—";
  const gain = ((price - reference) / reference) * 100;
  const sign = gain > 0 ? "+" : "";
  return `${sign}${gain.toFixed(2)}%`;
}

function GainLabel({ label, low }: { label: string; low: number }) {
  const parts = label.split(" إلى ");
  return (
    <span dir="ltr" className={`font-mono text-[9px] font-bold tabular-nums sm:text-[11px] ${signedClass(low)}`}>
      {parts.length === 2 ? (
        <>
          <span className="whitespace-nowrap">{parts[0]}</span>
          <span className="whitespace-nowrap"> إلى {parts[1]}</span>
        </>
      ) : (
        <span className="whitespace-nowrap">{label}</span>
      )}
    </span>
  );
}

function reboundDetail(row: ExpectedRatioRow): string {
  if (row.reboundBadge !== ar.reboundCloseBadge) return "";
  return `${ar.reboundClosePrice} ${exactPrice(row.closePrice)} · ${ar.reboundPriorClose} ${exactPrice(row.previousClose)} · ${ar.reboundChange} ${exactChange(row.changePercent)}`;
}

function exactPrice(value: number | null): string {
  if (value == null || !Number.isFinite(value) || value <= 0) return "—";
  return value.toFixed(2);
}

function exactChange(value: number | null): string {
  if (value == null || !Number.isFinite(value)) return "—";
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toFixed(2)}%`;
}

function arabicSessionDate(iso: string): string {
  const [year, month, day] = iso.split("-").map((part) => Number(part));
  if (!year || !month || !day || month < 1 || month > 12) return iso;
  return `${day} ${MONTHS[month - 1]} ${year}`;
}
