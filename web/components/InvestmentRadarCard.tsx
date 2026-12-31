"use client";

import { useMemo, useState } from "react";

import { DataSkeleton } from "@/components/DataSkeleton";
import { InvestmentValueModal } from "@/components/InvestmentValueModal";
import { LossFlag } from "@/components/LossFlag";
import { PureCrescent } from "@/components/PureCrescent";
import { QuoteSyncHint, UnsyncedPriceMark } from "@/components/QuoteSyncHint";
import { StaleSnapshotBadge } from "@/components/StaleSnapshotBadge";
import { useInvestmentRadar } from "@/hooks/useInvestmentRadar";
import { useNavView } from "@/hooks/useNavView";
import { useQuoteSession } from "@/hooks/useQuoteSession";
import { ar } from "@/lib/ar";
import {
  filterInvestmentRadarRows,
  formatInvestmentCoverage,
  formatInvestmentNumber,
  INVESTMENT_MANUAL,
  INVESTMENT_SORT_KEYS,
  INVESTMENT_VALUE_STATUSES,
  investmentRadarSectors,
  isInvestmentSortKey,
  sortInvestmentRadarRows,
  type InvestmentGuidance,
  type InvestmentRadarRow,
  type InvestmentSortDir,
  type InvestmentSortKey,
  type InvestmentSourceFilter,
  type InvestmentValueStatus,
} from "@/lib/investmentRadar";
import { LISTED_COMPANIES, normalizeCompanyQuery } from "@/lib/listedCompanies";
import { formatPrice } from "@/lib/liquidity";
import { canonicalCloseFields, quoteLinkAttrs } from "@/lib/quoteSession";
import { type ShariahFilter } from "@/lib/shariah";
import { shortCompanyName } from "@/lib/shortCompanyName";

const CELL = "overflow-hidden border px-0.5 py-1 align-middle text-[10px] leading-tight sm:px-1 sm:text-xs";
const NUM = `${CELL} whitespace-nowrap font-mono tabular-nums`;

const COLUMNS = [
  { id: "name", label: ar.investColCompany },
  { id: "symbol", label: ar.investColSymbol },
  { id: "close", label: ar.investColClose },
  { id: "yield", label: ar.investColYield },
  { id: "growth", label: ar.investColGrowth },
  { id: "coverage", label: ar.investColCoverage },
  { id: "value", label: ar.investColValue },
  { id: "guidance", label: ar.investColGuidance },
] as const;

const GUIDANCE_TONE: Record<InvestmentGuidance, string> = {
  تجميع: "invest-guidance-buy",
  تخفيف: "invest-guidance-sell",
  مراقبة: "invest-guidance-watch",
};

const ENGLISH_NAMES = new Map(LISTED_COMPANIES.map((item) => [item.symbol, item.nameEn || ""]));

const SORT_LABELS: Record<InvestmentSortKey, string> = {
  yield: ar.investSortYield,
  coverage: ar.investSortCoverage,
  value: ar.investSortValue,
  growth: ar.investSortGrowth,
  name: ar.investSortName,
};

function rowMatches(row: InvestmentRadarRow, query: string): boolean {
  const needle = normalizeCompanyQuery(query);
  if (!needle) return true;
  const haystack = normalizeCompanyQuery(`${row.symbol}${row.name}${ENGLISH_NAMES.get(row.symbol) || ""}`);
  return haystack.includes(needle) || row.symbol.includes(needle);
}

export function InvestmentRadarCard({
  shariahFilter = "all",
  enabled = true,
  onOpenSymbol,
}: {
  shariahFilter?: ShariahFilter;
  enabled?: boolean;
  onOpenSymbol?: (company: { symbol: string; name: string }) => void;
}) {
  const [statusFilter, setStatusFilter] = useState<InvestmentValueStatus | "all">("all");
  const [query, setQuery] = useState("");
  const [sortKey, setSortKey] = useState<InvestmentSortKey>("name");
  const [sortDir, setSortDir] = useState<InvestmentSortDir>("asc");
  const [sourceFilter, setSourceFilter] = useState<InvestmentSourceFilter>("all");
  const [excludeUnsynced, setExcludeUnsynced] = useState(false);
  const [sectorFilter, setSectorFilter] = useState("");
  const [openRow, setOpenRow] = useState<InvestmentRadarRow | null>(null);
  const { rows } = useInvestmentRadar(enabled, shariahFilter);
  useNavView("investStatusFilter", statusFilter, (value) => {
    if (value === "all" || (INVESTMENT_VALUE_STATUSES as readonly string[]).includes(value)) {
      setStatusFilter(value as InvestmentValueStatus | "all");
    }
  });
  useNavView("investSearch", query, setQuery);
  useNavView("investSortKey", sortKey, (value) => {
    if (isInvestmentSortKey(value)) setSortKey(value);
  });
  useNavView("investSortDir", sortDir, (value) => {
    if (value === "asc" || value === "desc") setSortDir(value);
  });
  useNavView("investSource", sourceFilter, (value) => {
    if (value === "all" || value === "manual") setSourceFilter(value);
  });
  useNavView("investExcludeUnsynced", excludeUnsynced ? "1" : "0", (value) => {
    setExcludeUnsynced(value === "1");
  });
  useNavView("investSector", sectorFilter, setSectorFilter);
  const quoteSession = useQuoteSession();
  const quotesPending = rows.some((row) => canonicalCloseFields(quoteSession.quoteMap.get(row.symbol)).unsynced);
  const sectors = useMemo(() => investmentRadarSectors(rows), [rows]);
  const visible = useMemo(() => {
    const filtered = filterInvestmentRadarRows(rows, {
      queryMatch: (row) => rowMatches(row, query),
      status: statusFilter,
      source: sourceFilter,
      excludeUnsynced,
      sector: sectorFilter,
    });
    return sortInvestmentRadarRows(filtered, sortKey, sortDir);
  }, [excludeUnsynced, query, rows, sectorFilter, sortDir, sortKey, sourceFilter, statusFilter]);
  const liveOpen = openRow ? rows.find((row) => row.symbol === openRow.symbol) ?? openRow : null;
  const filtersActive =
    Boolean(query.trim()) ||
    statusFilter !== "all" ||
    sourceFilter !== "all" ||
    excludeUnsynced ||
    Boolean(sectorFilter);

  return (
    <section data-invest-radar className="min-w-0 max-w-full overflow-x-hidden rounded-2xl border border-emerald-500/20 bg-tape-panel/90 p-4 text-center text-zinc-100 shadow-glow sm:p-6">
      <div className="mb-4 border-b border-zinc-800 pb-4">
        <h2 className="text-xl font-bold text-zinc-50">{ar.investRadarTitle}</h2>
        <p className="mx-auto mt-1 max-w-3xl text-xs leading-relaxed text-zinc-400">{ar.investRadarHint}</p>
        <p className="mx-auto mt-2 max-w-3xl text-[11px] leading-relaxed text-zinc-500">{ar.investSectorNote}</p>
        <QuoteSyncHint pending={quotesPending} />
      </div>
      <div className="mb-3 flex w-full justify-center">
        <input
          data-invest-search
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          maxLength={80}
          placeholder={ar.investRadarSearch}
          aria-label={ar.investRadarSearch}
          autoComplete="off"
          className="min-h-11 w-full max-w-md rounded-xl border px-3 text-sm outline-none"
        />
      </div>
      <div className="mb-4 flex flex-wrap items-center justify-center gap-1.5" role="group" aria-label={ar.investRadarTitle}>
        <FilterChip id="all" label={ar.investRadarAll} active={statusFilter === "all"} onPick={() => setStatusFilter("all")} />
        {INVESTMENT_VALUE_STATUSES.map((status) => (
          <FilterChip key={status} id={status} label={status} active={statusFilter === status} onPick={() => setStatusFilter(status)} />
        ))}
      </div>
      <div data-invest-toolbar className="mb-4 flex flex-wrap items-end justify-center gap-2 text-xs">
        <label className="flex min-w-[9rem] flex-col items-stretch gap-1 text-start">
          {ar.investSortBy}
          <select
            data-invest-select
            value={sortKey}
            onChange={(event) => {
              if (isInvestmentSortKey(event.target.value)) setSortKey(event.target.value);
            }}
            className="min-h-10 rounded-xl border px-2 text-xs outline-none"
          >
            {INVESTMENT_SORT_KEYS.map((key) => (
              <option key={key} value={key}>
                {SORT_LABELS[key]}
              </option>
            ))}
          </select>
        </label>
        <FilterChip
          id={sortDir}
          label={sortDir === "asc" ? ar.investSortAsc : ar.investSortDesc}
          active
          onPick={() => setSortDir((current) => (current === "asc" ? "desc" : "asc"))}
        />
        <div className="flex flex-wrap items-center justify-center gap-1.5" role="group" aria-label={ar.investSourceLabel}>
          <FilterChip id="source-all" label={ar.investSourceAll} active={sourceFilter === "all"} onPick={() => setSourceFilter("all")} />
          <FilterChip id="source-manual" label={ar.investSourceManual} active={sourceFilter === "manual"} onPick={() => setSourceFilter("manual")} />
        </div>
        <FilterChip
          id="exclude-unsynced"
          label={ar.investExcludeUnsynced}
          active={excludeUnsynced}
          onPick={() => setExcludeUnsynced((current) => !current)}
        />
        <label className="flex min-w-[9rem] flex-col items-stretch gap-1 text-start">
          {ar.investSectorLabel}
          <select
            data-invest-select
            value={sectorFilter}
            onChange={(event) => setSectorFilter(event.target.value)}
            className="min-h-10 rounded-xl border px-2 text-xs outline-none"
          >
            <option value="">{ar.investSectorAll}</option>
            {sectors.map((sector) => (
              <option key={sector} value={sector}>
                {sector}
              </option>
            ))}
          </select>
        </label>
      </div>
      {!enabled ? (
        <DataSkeleton kind="table" rows={4} />
      ) : visible.length === 0 ? (
        <p className="rounded-xl border border-dashed border-zinc-800 px-4 py-10 text-sm text-zinc-500">
          {filtersActive ? ar.investFilteredEmpty : ar.investRadarEmpty}
        </p>
      ) : (
        <div className="w-full min-w-0 max-w-full overflow-x-auto">
          <table data-invest-table className="w-full min-w-[52rem] table-fixed border-collapse text-center">
            <thead>
              <tr>
                {COLUMNS.map((column) => (
                  <th key={column.id} className="border px-1 py-1 text-[10px] font-bold sm:text-xs">
                    {column.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => (
                <InvestmentRadarRowView key={row.symbol} row={row} onOpen={onOpenSymbol} onOpenValue={setOpenRow} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      <InvestmentValueModal row={liveOpen} onClose={() => setOpenRow(null)} />
    </section>
  );
}

function FilterChip({
  id,
  label,
  active,
  onPick,
}: {
  id: string;
  label: string;
  active: boolean;
  onPick: () => void;
}) {
  return (
    <button
      type="button"
      data-invest-filter={id}
      aria-pressed={active}
      onClick={onPick}
      className={`rounded-full border px-3 py-1 text-[12px] font-bold ${
        active ? "border-emerald-300 bg-emerald-600 text-white" : "border-zinc-700 bg-zinc-900 text-zinc-200"
      }`}
    >
      {label}
    </button>
  );
}

function InvestmentRadarRowView({
  row,
  onOpen,
  onOpenValue,
}: {
  row: InvestmentRadarRow;
  onOpen?: (company: { symbol: string; name: string }) => void;
  onOpenValue: (row: InvestmentRadarRow) => void;
}) {
  const quoteSession = useQuoteSession();
  const quote = quoteSession.quoteMap.get(row.symbol) ?? null;
  const link = quoteLinkAttrs(quote);
  const name = shortCompanyName(row.name) || row.name;
  return (
    <tr
      data-invest-row={row.symbol}
      data-session-date={link["data-session-date"]}
      data-sync-status={link["data-sync-status"]}
      data-source-age={link["data-source-age"]}
      className="invest-radar-row"
    >
      <td className={CELL}>
        <button
          type="button"
          title={row.name}
          onClick={() => onOpen?.({ symbol: row.symbol, name: row.name })}
          className="invest-radar-name w-full min-w-0 whitespace-normal break-words text-[10px] font-bold leading-tight sm:text-xs"
        >
          {name}
          <PureCrescent symbol={row.symbol} />
          <LossFlag symbol={row.symbol} />
        </button>
      </td>
      <td className={NUM} dir="ltr">
        {row.symbol}
      </td>
      <td className={CELL}>
        <span dir="ltr" className="inline-block font-mono font-bold tabular-nums">
          {row.closePrice == null ? "—" : formatPrice(row.closePrice)}
        </span>
        <UnsyncedPriceMark show={row.unsynced} />
        <StaleSnapshotBadge symbol={row.symbol} />
      </td>
      <td className={NUM} dir="ltr">
        {formatInvestmentNumber(row.currentYieldPct)}
        {row.manual && row.currentYieldPct != null ? <ManualMark /> : null}
      </td>
      <td className={NUM} dir="ltr">
        {formatInvestmentNumber(row.dividendGrowthPct)}
        {row.manual && row.dividendGrowthPct != null ? <ManualMark /> : null}
      </td>
      <td className={NUM} dir="ltr">
        {formatInvestmentCoverage(row.fcfCoverage)}
        {row.manual && row.fcfCoverage != null ? <ManualMark /> : null}
      </td>
      <td className={CELL}>
        <button
          type="button"
          data-invest-status={row.valueStatus}
          onClick={() => onOpenValue(row)}
          className="invest-status-chip rounded-full border px-2 py-0.5 text-[10px] font-bold sm:text-xs"
        >
          {row.valueStatus}
        </button>
        {row.payoutWarning ? <p className="invest-warn mt-1 text-[9px] font-bold">{ar.investPayoutWarn}</p> : null}
      </td>
      <td className={CELL}>
        <div className="flex flex-col items-center gap-1">
          <span className={`inline-block rounded-full border px-2 py-0.5 text-[10px] font-bold sm:text-xs ${GUIDANCE_TONE[row.guidance]}`}>
            {row.guidance}
          </span>
          {row.gate ? <span className="invest-gate text-[9px] font-bold">{row.gate}</span> : null}
          <button type="button" className="text-[9px] font-bold underline" onClick={() => onOpenValue(row)}>
            {ar.investEditRow}
          </button>
        </div>
      </td>
    </tr>
  );
}

function ManualMark() {
  return <span className="invest-manual ms-1 text-[9px] font-bold">{INVESTMENT_MANUAL}</span>;
}
