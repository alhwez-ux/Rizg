"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { CompanyName } from "@/components/CompanyName";
import { FinancialGradeBadge } from "@/components/GradeBadge";
import { DataSkeleton } from "@/components/DataSkeleton";
import { PathBadge } from "@/components/PathBadge";
import { LiquidityRadarCard } from "@/components/LiquidityRadarCard";
import { ar } from "@/lib/ar";
import { formatMoney, formatPercent, formatPrice } from "@/lib/liquidity";
import { signedClass } from "@/lib/market-tone";
import {
  fetchSectorCompanies,
  fetchSectorRotation,
  type SectorCompany,
  type SectorData,
} from "@/lib/sectorRotation";
import { SESSION_REFRESHED_EVENT, refreshTickChartLive } from "@/lib/tickchartStatus";
import { useConnectionGuard } from "@/hooks/useConnectionGuard";
import { useQuoteSession } from "@/hooks/useQuoteSession";
import { canonicalCloseFields, watchQuoteSymbols } from "@/lib/quoteSession";
import { passesShariahFilter, type ShariahFilter } from "@/lib/shariah";

export function SectorHeatmapCard({
  selectedSector = null,
  radarSymbol = null,
  radarName = null,
  shariahFilter = "all",
  onSelectSector,
  onOpenRadar,
}: {
  selectedSector?: string | null;
  radarSymbol?: string | null;
  radarName?: string | null;
  shariahFilter?: ShariahFilter;
  onSelectSector?: (sector: string | null) => void;
  onOpenRadar?: (company: { symbol: string; name: string } | null) => void;
}) {
  const [sectors, setSectors] = useState<SectorData[]>([]);
  const [localSector, setLocalSector] = useState<string | null>(null);
  const [companies, setCompanies] = useState<SectorCompany[]>([]);
  const [loadingSectors, setLoadingSectors] = useState(true);
  const [loadingCompanies, setLoadingCompanies] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [companyError, setCompanyError] = useState<string | null>(null);
  const [localRadar, setLocalRadar] = useState<{ symbol: string; name: string } | null>(null);
  const [tapeMode, setTapeMode] = useState<string>("waiting");
  const requestId = useRef(0);
  const radarRef = useRef<HTMLDivElement | null>(null);
  const { isConnected } = useConnectionGuard();
  const session = useQuoteSession();
  const activeSector = onSelectSector ? selectedSector : localSector;
  const activeSymbolForRadar = onOpenRadar
    ? radarSymbol
      ? { symbol: radarSymbol, name: radarName || radarSymbol }
      : null
    : localRadar;
  const visibleCompanies = useMemo(
    () =>
      companies
        .filter((comp) => passesShariahFilter(comp.symbol, shariahFilter))
        .map((comp) => {
          const fields = canonicalCloseFields(session.quoteMap.get(comp.symbol.trim().toUpperCase()));
          if (fields.price == null) return comp;
          return {
            ...comp,
            last_price: fields.price,
            price_change_pct: fields.changePct ?? comp.price_change_pct,
          };
        }),
    [companies, session.quoteMap, shariahFilter],
  );

  useEffect(() => {
    watchQuoteSymbols(visibleCompanies.map((comp) => comp.symbol));
  }, [visibleCompanies]);
  const radarAllowed =
    activeSymbolForRadar != null && passesShariahFilter(activeSymbolForRadar.symbol, shariahFilter);
  const inflowSectors = useMemo(
    () => sectors.filter((row) => row.net_flow > 0).sort((left, right) => right.net_flow - left.net_flow),
    [sectors],
  );
  const visibleSectors = useMemo(
    () =>
      inflowSectors.length > 0
        ? inflowSectors
        : [...sectors].sort((left, right) => right.net_flow - left.net_flow),
    [inflowSectors, sectors],
  );

  const loadSectors = useCallback(async (silent = false) => {
    if (!silent) setLoadingSectors(true);
    try {
      const result = await fetchSectorRotation();
      if (result.success) {
        setSectors(result.sectors);
        setTapeMode(result.quote_mode || (result.sectors.length ? "last_close" : "waiting"));
        setError(null);
      } else {
        throw new Error(ar.heatmapLoadError);
      }
    } catch {
      setSectors([]);
      setError(ar.heatmapLoadError);
    } finally {
      setLoadingSectors(false);
    }
  }, []);

  useEffect(() => {
    if (!isConnected) {
      setLoadingSectors(false);
      return;
    }
    let alive = true;
    const boot = async () => {
      try {
        await refreshTickChartLive();
      } catch {
        /* heatmap still loads last-close / sample tape */
      }
      if (alive) await loadSectors();
    };
    void boot();
    const interval = window.setInterval(() => {
      void loadSectors(true);
    }, 2_000);
    const onRefresh = () => {
      void loadSectors(true);
    };
    window.addEventListener(SESSION_REFRESHED_EVENT, onRefresh);
    return () => {
      alive = false;
      window.clearInterval(interval);
      window.removeEventListener(SESSION_REFRESHED_EVENT, onRefresh);
    };
  }, [isConnected, loadSectors]);

  const loadCompanies = useCallback(async (sectorName: string, silent = false) => {
    const ticket = ++requestId.current;
    if (!silent) setLoadingCompanies(true);
    setCompanyError(null);
    try {
      const result = await fetchSectorCompanies(sectorName);
      if (ticket !== requestId.current) return;
      if (result.success) {
        setCompanies(result.companies);
      } else {
        throw new Error(ar.heatmapPanelError);
      }
    } catch {
      if (ticket !== requestId.current) return;
      setCompanies([]);
      setCompanyError(ar.heatmapPanelError);
    } finally {
      if (ticket === requestId.current) setLoadingCompanies(false);
    }
  }, []);

  useEffect(() => {
    if (!activeSector) {
      requestId.current += 1;
      setCompanies([]);
      setCompanyError(null);
      setLoadingCompanies(false);
      return;
    }
    if (!isConnected) return;
    void loadCompanies(activeSector);
    const timer = window.setInterval(() => {
      void loadCompanies(activeSector, true);
    }, 2_000);
    return () => window.clearInterval(timer);
  }, [activeSector, isConnected, loadCompanies]);

  const handleSectorClick = (sectorName: string) => {
    if (onSelectSector) {
      onSelectSector(sectorName);
      return;
    }
    setLocalRadar(null);
    setLocalSector(sectorName);
  };

  const handleBack = useCallback(() => {
    if (onSelectSector) {
      onSelectSector(null);
      return;
    }
    requestId.current += 1;
    setLocalSector(null);
    setCompanies([]);
    setCompanyError(null);
    setLoadingCompanies(false);
    setLocalRadar(null);
  }, [onSelectSector]);

  const handleBackToCompanies = useCallback(() => {
    if (onOpenRadar) {
      onOpenRadar(null);
      return;
    }
    setLocalRadar(null);
  }, [onOpenRadar]);

  const openRadar = useCallback(
    (company: SectorCompany) => {
      const next = { symbol: company.symbol, name: company.name };
      if (onOpenRadar) {
        onOpenRadar(next);
        return;
      }
      setLocalRadar(next);
    },
    [onOpenRadar],
  );

  useEffect(() => {
    if (!activeSymbolForRadar) return;
    radarRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [activeSymbolForRadar]);

  useEffect(() => {
    if (!activeSector) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (activeSymbolForRadar) {
        handleBackToCompanies();
        return;
      }
      handleBack();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeSector, activeSymbolForRadar, handleBack, handleBackToCompanies]);

  if (loadingSectors && sectors.length === 0) {
    return (
      <section className="rounded-2xl border border-zinc-800/80 bg-tape-panel/90 p-6 shadow-glow">
        <DataSkeleton kind="chart" />
      </section>
    );
  }

  if (error && sectors.length === 0) {
    return (
      <section className="rounded-2xl border border-rose-900/50 bg-rose-950/30 p-6 text-center text-sm text-rose-300">
        {ar.heatmapError}: {error}
      </section>
    );
  }

  return (
    <section className="mx-auto max-w-6xl space-y-6 rounded-2xl border border-zinc-800/80 bg-tape-panel/90 p-5 text-zinc-100 shadow-glow sm:p-6">
      <div className="flex flex-col items-center justify-center gap-3 border-b border-zinc-800 pb-4 text-center">
        <div>
          <h2 className="text-xl font-bold text-zinc-50">{ar.heatmapTitle}</h2>
          <p className="mt-1 text-xs text-zinc-500">{ar.heatmapHint}</p>
        </div>
        {activeSector ? (
          <button
            type="button"
            onClick={handleBack}
            className="rounded-xl bg-zinc-800 px-3 py-1.5 text-xs text-zinc-200 transition hover:bg-zinc-700"
          >
            {ar.heatmapBack}
          </button>
        ) : (
          <span className="rounded-xl bg-zinc-900 px-3 py-1 text-xs font-semibold text-zinc-300">
            {tapeMode === "last_close" ? ar.liveRadarLastClose : ar.heatmapLive} · {visibleSectors.length}
          </span>
        )}
      </div>

      {!activeSector ? (
        visibleSectors.length === 0 ? (
          <p className="text-center text-sm text-zinc-500">{ar.heatmapInflowEmpty}</p>
        ) : (
          <div className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
            {visibleSectors.map((sec) => (
              <SectorTile
                key={sec.sector}
                sector={sec}
                onSelect={() => handleSectorClick(sec.sector)}
              />
            ))}
          </div>
        )
      ) : radarAllowed && activeSymbolForRadar ? (
        <div ref={radarRef} className="animate-fadeIn space-y-4 scroll-mt-6">
          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={handleBackToCompanies}
              className="rounded-xl bg-zinc-800 px-3 py-1 text-xs text-zinc-200 transition hover:bg-zinc-700"
            >
              {ar.heatmapBackToCompanies}
            </button>
            <span className="text-xs text-zinc-400">{ar.heatmapRadarLiveHint}</span>
          </div>
          <LiquidityRadarCard
            symbol={activeSymbolForRadar.symbol}
            symbolName={activeSymbolForRadar.name}
            shariahFilter={shariahFilter}
          />
        </div>
      ) : (
        <CompanyTable
          sector={activeSector}
          companies={visibleCompanies}
          loading={loadingCompanies}
          error={companyError}
          onSelectCompany={openRadar}
        />
      )}
    </section>
  );
}

function SectorTile({
  sector,
  onSelect,
}: {
  sector: SectorData;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className="flex cursor-pointer flex-col justify-between rounded-2xl border border-emerald-500/30 bg-emerald-950/20 p-5 text-start shadow-lg transition-all hover:border-emerald-500/80 hover:bg-emerald-950/30"
    >
      <div>
        <div className="mb-3 flex items-start justify-between gap-2">
          <h3 className="text-lg font-bold text-zinc-100">{sector.sector}</h3>
          <span className="rounded-xl border border-emerald-500/20 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-400">
            {ar.heatmapLive}
          </span>
        </div>
        <div className="my-3 space-y-2 text-xs text-zinc-300">
          <div className="flex justify-between gap-3">
            <span className="text-zinc-400">{ar.heatmapColNetFlow}</span>
            <span className={`font-bold ${signedClass(sector.net_flow)}`} dir="ltr">
              {formatMoney(sector.net_flow)}
            </span>
          </div>
          <div className="flex justify-between gap-3">
            <span className="text-zinc-400">{ar.heatmapAvgChange}</span>
            <span className={`font-bold ${signedClass(sector.avg_price_change)}`} dir="ltr">
              {sector.avg_price_change > 0 ? "+" : ""}
              {sector.avg_price_change.toFixed(2)}%
            </span>
          </div>
          <div className="flex justify-between gap-3">
            <span className="text-zinc-400">{ar.heatmapValue}</span>
            <span className="font-semibold text-zinc-200" dir="ltr">
              {(sector.total_value_traded / 1_000_000).toLocaleString("en-US", {
                maximumFractionDigits: 1,
              })}{" "}
              {ar.heatmapMillion}
            </span>
          </div>
          <div className="flex justify-between gap-3">
            <span className="text-zinc-400">{ar.heatmapColVolume}</span>
            <span className="font-semibold text-zinc-200" dir="ltr">
              {Math.round(sector.total_volume).toLocaleString("en-US")}
            </span>
          </div>
        </div>
      </div>
      <div className="mt-2 flex items-center justify-between border-t border-zinc-800/60 pt-3 text-[11px] font-semibold text-sky-400">
        <span>{ar.heatmapClickCta}</span>
        <span aria-hidden="true">🔍</span>
      </div>
    </button>
  );
}

function CompanyTable({
  sector,
  companies,
  loading,
  error,
  onSelectCompany,
}: {
  sector: string;
  companies: SectorCompany[];
  loading: boolean;
  error: string | null;
  onSelectCompany: (company: SectorCompany) => void;
}) {
  return (
    <div className="animate-fadeIn space-y-4">
      <div className="flex items-center justify-between rounded-xl border border-zinc-800 bg-zinc-950 p-4">
        <h3 className="text-lg font-bold text-sky-400">
          {ar.heatmapPanelTitle}: {sector} ({ar.heatmapCompaniesHint})
        </h3>
        <span className="text-xs text-zinc-400">
          {companies.length} {ar.heatmapCompaniesUnit}
        </span>
      </div>

      {loading ? (
        <DataSkeleton kind="table" rows={5} />
      ) : error ? (
        <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
          {error}
        </p>
      ) : companies.length === 0 ? (
        <p className="py-8 text-center text-sm text-zinc-500">{ar.heatmapPanelEmpty}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] border-collapse text-start">
            <thead>
              <tr className="border-b border-zinc-800 text-xs text-zinc-400">
                <th className="p-3 font-medium">{ar.heatmapColSymbol}</th>
                <th className="p-3 font-medium">{ar.heatmapColCompany}</th>
                <th className="p-3 font-medium">{ar.heatmapColClose}</th>
                <th className="p-3 font-medium">{ar.heatmapColChange}</th>
                <th className="p-3 font-medium">{ar.heatmapColVolume}</th>
                <th className="p-3 font-medium">{ar.heatmapColNetFlow}</th>
                <th className="p-3 font-medium">{ar.heatmapColValue}</th>
                <th className="p-3 text-center font-medium">{ar.heatmapColAction}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/60 text-sm">
              {companies.map((comp) => (
                <tr
                  key={comp.symbol}
                  tabIndex={0}
                  onClick={() => onSelectCompany(comp)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      onSelectCompany(comp);
                    }
                  }}
                  className="group cursor-pointer transition-colors hover:bg-zinc-800/50 focus:bg-zinc-800/50 focus:outline-none focus:ring-2 focus:ring-sky-500/40"
                >
                  <td className="p-3 font-mono font-bold text-sky-300" dir="ltr">
                    {comp.symbol}
                  </td>
                  <td className="p-3 font-bold text-zinc-100 transition-colors group-hover:text-sky-400">
                    <span className="inline-flex flex-col items-start gap-1">
                      <CompanyName symbol={comp.symbol} name={comp.name} align="start" />
                      <FinancialGradeBadge symbol={comp.symbol} />
                    </span>
                  </td>
                  <td className="p-3 font-mono font-semibold text-zinc-100" dir="ltr">
                    {formatPrice(comp.last_price)}
                  </td>
                  <td
                    className={`p-3 font-bold ${comp.last_price != null ? signedClass(comp.price_change_pct) : "text-zinc-500"}`}
                    dir="ltr"
                  >
                    <span className="inline-flex flex-col items-start gap-1">
                      {formatPercent(comp.price_change_pct)}
                      <PathBadge price={comp.last_price} change={comp.price_change_pct} />
                    </span>
                  </td>
                  <td className="p-3 font-mono text-zinc-200" dir="ltr">
                    {comp.volume ? Math.round(comp.volume).toLocaleString("en-US") : ar.missingMetric}
                  </td>
                  <td
                    className={`p-3 font-mono ${signedClass(comp.net_flow)}`}
                    dir="ltr"
                  >
                    {comp.last_price != null || comp.net_flow ? formatMoney(comp.net_flow) : ar.missingMetric}
                  </td>
                  <td className="p-3 text-zinc-200" dir="ltr">
                    {comp.value_traded
                      ? `${(comp.value_traded / 1_000_000).toLocaleString("en-US", {
                          maximumFractionDigits: 2,
                        })} ${ar.heatmapMillion}`
                      : ar.missingMetric}
                  </td>
                  <td className="p-3 text-center">
                    <span className="rounded-lg border border-sky-500/20 bg-sky-500/10 px-2.5 py-1 text-xs font-semibold text-sky-400">
                      {ar.heatmapOpenRadar}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default SectorHeatmapCard;
