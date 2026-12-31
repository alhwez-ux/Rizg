"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { usePathname, useSearchParams } from "next/navigation";

import { AuthControls } from "@/components/AuthControls";
import { PinDock } from "@/components/PinDock";
import { AnalystConsensusCard } from "@/components/AnalystConsensusCard";
import { DailyLiquidityCard } from "@/components/DailyLiquidityCard";
import { DailyOpportunitiesCard } from "@/components/DailyOpportunitiesCard";
import { ExpectedRatiosCard } from "@/components/ExpectedRatiosCard";
import { WeeklyGiftCard } from "@/components/WeeklyGiftCard";
import { MarketDiscoverCard } from "@/components/MarketDiscoverCard";
import { ThemeToggle } from "@/components/ThemeToggle";
import { InstallAppButton } from "@/components/InstallAppButton";
import { LiquidityRadarCard } from "@/components/LiquidityRadarCard";
import { RankingRevealCard } from "@/components/RankingRevealCard";
import { RecommendationsCard } from "@/components/RecommendationsCard";
import { StickyMarketBar } from "@/components/StickyMarketBar";
import { SectorHeatmapCard } from "@/components/SectorHeatmapCard";
import { SahmkFallbackButton, TickChartSyncProvider, TickChartSyncSearch } from "@/components/TickChartSyncChip";
import { DashboardControlPanel } from "@/components/DashboardControlPanel";
import { HeaderCell } from "@/components/HeaderCell";
import { DataSkeleton } from "@/components/DataSkeleton";
import { PanelBoundary } from "@/components/PanelBoundary";
import { TrustBar } from "@/components/TrustBar";
import { InstitutionalMatrix } from "@/components/InstitutionalMatrix";
import { UnderWatchSection } from "@/components/UnderWatchSection";
import { ShariahFilterBar } from "@/components/ShariahFilterBar";
import { DividendsCalendarCard } from "@/components/DividendsCalendarCard";
import { PreOpenCard } from "@/components/PreOpenCard";
import { SmartMoneyCard } from "@/components/SmartMoneyCard";
import { RecoveryCard } from "@/components/RecoveryCard";
import { PurificationCard } from "@/components/PurificationCard";
import { TodayAlertsCard } from "@/components/TodayAlertsCard";
import { PaperPortfolioCard } from "@/components/PaperPortfolioCard";
import { SmartAdvisorCard } from "@/components/SmartAdvisorCard";
import { CorrectionRadarCard } from "@/components/CorrectionRadarCard";
import { IntradayScalpCard } from "@/components/IntradayScalpCard";
import { TradeBurstRadarCard } from "@/components/TradeBurstRadarCard";
import { ReversalRadarCard } from "@/components/ReversalRadarCard";
import { PreSpikeRadarCard } from "@/components/PreSpikeRadarCard";
import { CandleRadarCard } from "@/components/CandleRadarCard";
import { InvestmentRadarCard } from "@/components/InvestmentRadarCard";
import { StructureRadarCard } from "@/components/StructureRadarCard";
import { FastReboundCard } from "@/components/FastReboundCard";
import { PullbackDipCard } from "@/components/PullbackDipCard";
import { TasiForecastCard } from "@/components/TasiForecastCard";
import { RizgStrategyCard } from "@/components/RizgStrategyCard";
import { DigitalDesk } from "@/components/DigitalDesk";
import NotificationCenter from "./NotificationCenter";
import { useAnalystConsensus } from "@/hooks/useAnalystConsensus";
import { useDailyOpportunities } from "@/hooks/useDailyOpportunities";
import { useExpectedRatios } from "@/hooks/useExpectedRatios";
import { useWeeklyGift } from "@/hooks/useWeeklyGift";
import { useMarketDiscover } from "@/hooks/useMarketDiscover";
import { useOpeningBreakout } from "@/hooks/useOpeningBreakout";
import { useMarketRadarList } from "@/hooks/useMarketRadarList";
import { useUnderWatch } from "@/hooks/useUnderWatch";
import { useTapeLastPrices } from "@/hooks/useTapeLastPrices";
import { useDividends } from "@/hooks/useDividends";
import { usePreOpen } from "@/hooks/usePreOpen";
import { useSmartMoney } from "@/hooks/useSmartMoney";
import { companyIdentity, listedNameFor } from "@/lib/listedCompanies";
import { isDebtInstrument, isProhibitedStock, isUnlistedSymbol, parseShariahFilter, passesShariahFilter, type ShariahFilter } from "@/lib/shariah";
import { holdDisplayedRows, nextDisplayWake, type HeldRow } from "@/lib/radarHold";
import type { UnderWatchRow } from "@/lib/underWatch";
import { isFundName } from "@/lib/purification";
import { applyOsaimiReference, OSAIMI_SHARIAH_EVENT } from "@/lib/osaimiShariah";
import { SHARIAH_ASSIGNMENTS_EVENT, syncShariahAssignments } from "@/lib/shariahAssignments";
import { syncShariahOverrides } from "@/lib/shariahOverrides";
import { CatalogueAddButton, CatalogueAddForm } from "@/components/CatalogueAddForm";
import { FollowedStocksBoard } from "@/components/FollowedStocksBoard";
import { HomeBackButton } from "@/components/HomeBackButton";
import { SessionOverviewCard } from "@/components/SessionOverviewCard";
import type { OverviewDeepLink } from "@/lib/sessionOverview";
import { CATALOGUE_ADDITIONS_EVENT, catalogueNameLocked, prepareCatalogueAdditions, removeCatalogueAddition } from "@/lib/catalogueAdditions";
import { catalogueCompanies, type CatalogueFilter } from "@/lib/stockCatalogue";
import { useTasiTone } from "@/hooks/useTasiTone";
import { useDashboardVisibility } from "@/hooks/useDashboardVisibility";
import { ar } from "@/lib/ar";
import { recommendationsNavLabel } from "@/lib/tasiClock";
import type { VisibilityMap } from "@/lib/dashboardVisibility";

type PrimaryTab = "home" | "opportunities" | "consensus" | "tools";
type ToolId = "preopen" | "funds" | "analysts" | "recovery" | "purify" | "dividends" | "ranking" | "correction" | "scalp";
type RailId =
  | "followed"
  | "catalogue"
  | "advisor"
  | "radar"
  | "underWatch"
  | "expectedRatios"
  | "scalp"
  | "reversal"
  | "fvg"
  | "amd"
  | "bos"
  | "structure"
  | "candleRadar"
  | "investmentRadar"
  | "reboundGroup"
  | "expertsGroup"
  | "myToolsGroup"
  | "momentumGroup"
  | "tradeBurst"
  | "fastRebound"
  | "pullback"
  | "forecast"
  | "correction"
  | "analysts"
  | "consensus"
  | "recommendations"
  | "funds"
  | "weeklyGift"
  | "ranking"
  | "dividends"
  | "recovery"
  | "purify"
  | "todayAlerts"
  | "portfolio"
  | "discover"
  | "strategy";
type Focus = "home" | "daily" | "flow" | RailId | ToolId;

function parseTool(value: string | null): ToolId | null {
  if (
    value === "preopen" ||
    value === "funds" ||
    value === "analysts" ||
    value === "recovery" ||
    value === "purify" ||
    value === "dividends" ||
    value === "ranking" ||
    value === "correction" ||
    value === "scalp"
  ) {
    return value;
  }
  return null;
}

const RAIL: { id: RailId; icon: string }[] = [
  { id: "catalogue", icon: "☰" },
  { id: "forecast", icon: "✧" },
  { id: "followed", icon: "★" },
  { id: "advisor", icon: "✦" },
  { id: "radar", icon: "📡" },
  { id: "underWatch", icon: "🚀" },
  { id: "momentumGroup", icon: "⚡" },
  { id: "reboundGroup", icon: "↺" },
  { id: "structure", icon: "◇" },
  { id: "candleRadar", icon: "candles" },
  { id: "investmentRadar", icon: "▣" },
  { id: "strategy", icon: "◈" },
  { id: "expertsGroup", icon: "👁" },
  { id: "weeklyGift", icon: "🎁" },
  { id: "ranking", icon: "🏅" },
  { id: "dividends", icon: "💵" },
  { id: "todayAlerts", icon: "🔔" },
  { id: "myToolsGroup", icon: "💼" },
  { id: "discover", icon: "◎" },
];

type GroupId = "reboundGroup" | "expertsGroup" | "myToolsGroup" | "momentumGroup";

/** Grouped rail items. Members keep their own routes; reboundGroup itself is the stacked "الكل" view. */
const RAIL_GROUPS: Record<GroupId, { label: string; chips: { id: RailId; label: string }[] }> = {
  reboundGroup: {
    label: "رادار الارتداد والتصحيح",
    chips: [
      { id: "reboundGroup", label: "الكل" },
      { id: "correction", label: "تصحيح" },
      { id: "pullback", label: "هبوط" },
      { id: "fastRebound", label: "ارتداد" },
      { id: "reversal", label: "انعكاس" },
    ],
  },
  expertsGroup: {
    label: "آراء الخبراء والصناديق",
    chips: [
      { id: "analysts", label: "بيوت الخبرة" },
      { id: "consensus", label: "المحللين" },
      { id: "recommendations", label: "الاغلاق" },
      { id: "funds", label: "الصناديق" },
    ],
  },
  myToolsGroup: {
    label: "محفظتي والأدوات",
    chips: [
      { id: "portfolio", label: "محفظة رزق" },
      { id: "recovery", label: "حاسبة التعديل" },
      { id: "purify", label: "حاسبة التطهير" },
    ],
  },
  momentumGroup: {
    label: "المضاربة والزخم",
    chips: [
      { id: "scalp", label: "أسهم المضاربة" },
      { id: "tradeBurst", label: "انفجار الصفقات" },
      { id: "expectedRatios", label: "النسب المتوقعة" },
    ],
  },
};

function isGroupId(id: string): id is GroupId {
  return id in RAIL_GROUPS;
}

function groupOf(focus: string): GroupId | null {
  if (isGroupId(focus)) return focus;
  for (const [group, spec] of Object.entries(RAIL_GROUPS) as [GroupId, (typeof RAIL_GROUPS)[GroupId]][]) {
    if (spec.chips.some((chip) => chip.id === focus)) return group;
  }
  return null;
}

function railShown(id: RailId, visible: VisibilityMap): boolean {
  switch (id) {
    case "followed":
    case "radar":
      return visible.followedRadar;
    case "underWatch":
      return visible.underWatch;
    case "catalogue":
      return visible.toolCatalogue;
    case "advisor":
      return visible.toolAdvisor;
    case "weeklyGift":
      return visible.weeklyGift;
    case "funds":
      return visible.toolFunds;
    case "expectedRatios":
      return visible.expectedRatios;
    case "scalp":
      return visible.toolScalp;
    case "tradeBurst":
      return visible.toolTradeBurst;
    case "reversal":
      return visible.toolReversal;
    case "fvg":
      return visible.toolFvg;
    case "amd":
      return visible.toolAmd;
    case "bos":
      return visible.toolBos;
    case "structure":
      return visible.toolFvg || visible.toolAmd || visible.toolBos;
    case "candleRadar":
      return visible.toolCandle;
    case "investmentRadar":
      return visible.toolInvest;
    case "reboundGroup":
      return visible.toolReversal || visible.toolFastRebound || visible.toolCorrection || visible.toolPullback;
    case "expertsGroup":
    case "myToolsGroup":
    case "momentumGroup":
      return RAIL_GROUPS[id].chips.some((chip) => railShown(chip.id, visible));
    case "fastRebound":
      return visible.toolFastRebound;
    case "pullback":
      return visible.toolPullback;
    case "forecast":
      return visible.toolForecast;
    case "strategy":
      return visible.toolStrategy;
    case "correction":
      return visible.toolCorrection;
    case "analysts":
      return visible.toolAnalysts;
    case "consensus":
      return true;
    case "recommendations":
      return visible.opportunitiesReco;
    case "ranking":
      return visible.toolRanking;
    case "recovery":
      return visible.toolRecovery;
    case "purify":
      return visible.toolPurify;
    case "todayAlerts":
      return true;
    case "portfolio":
      return visible.toolPortfolio;
    case "discover":
      return visible.toolDiscover;
    case "dividends":
      return visible.toolDividends;
  }
}

function CandleRailIcon({ selected }: { selected: boolean }) {
  return (
    <svg data-candle-rail-icon data-selected={selected ? "1" : "0"} viewBox="0 0 18 16" className="h-3.5 w-[1.125rem] shrink-0" aria-hidden="true">
      <line className="candle-rail-wick" x1="3" x2="3" y1="1.5" y2="14.5" strokeWidth="1.2" />
      <rect className="candle-rail-down" x="1.4" y="5" width="3.2" height="6.2" rx="0.5" />
      <line className="candle-rail-wick" x1="9" x2="9" y1="1" y2="15" strokeWidth="1.2" />
      <rect className="candle-rail-up" x="7.4" y="3.2" width="3.2" height="8.2" rx="0.5" />
      <line className="candle-rail-wick" x1="15" x2="15" y1="2.2" y2="14" strokeWidth="1.2" />
      <rect className="candle-rail-down" x="13.4" y="6.2" width="3.2" height="5.4" rx="0.5" />
    </svg>
  );
}

function railLabel(id: RailId, recoLabel: string): string {
  switch (id) {
    case "followed":
      return ar.railFollowed;
    case "catalogue":
      return ar.railCatalogue;
    case "advisor":
      return ar.railAdvisor;
    case "radar":
      return ar.railRadar;
    case "underWatch":
      return ar.underWatchTitle;
    case "weeklyGift":
      return ar.weeklyGiftTitle;
    case "funds":
      return ar.railFunds;
    case "expectedRatios":
      return ar.railExpected;
    case "scalp":
      return ar.railScalp;
    case "tradeBurst":
      return ar.railTradeBurst;
    case "reversal":
      return ar.railReversal;
    case "fvg":
      return ar.railFvg;
    case "amd":
      return ar.railAmd;
    case "bos":
      return ar.railBos;
    case "structure":
      return "رادار السيولة والهيكل";
    case "candleRadar":
      return ar.railCandle;
    case "investmentRadar":
      return ar.railInvest;
    case "reboundGroup":
    case "expertsGroup":
    case "myToolsGroup":
    case "momentumGroup":
      return RAIL_GROUPS[id].label;
    case "fastRebound":
      return ar.railFastRebound;
    case "pullback":
      return ar.railPullback;
    case "forecast":
      return ar.railForecast;
    case "strategy":
      return "استراتيجية رزق";
    case "correction":
      return ar.railCorrection;
    case "analysts":
      return ar.railAnalysts;
    case "consensus":
      return ar.railConsensus;
    case "recommendations":
      return recoLabel;
    case "ranking":
      return ar.railRanking;
    case "recovery":
      return ar.railRecovery;
    case "purify":
      return ar.railPurify;
    case "todayAlerts":
      return ar.railTodayAlerts;
    case "portfolio":
      return ar.railPortfolio;
    case "discover":
      return ar.railDiscover;
    case "dividends":
      return ar.railDividends;
  }
}

function parseFocus(tab: string | null, section: string | null): Focus {
  if (tab === "consensus") return "consensus";
  const tool = parseTool(tab) || parseTool(section);
  if (tool) return tool;
  if (section === "weeklyGift" || section === "gift") return "weeklyGift";
  if (section === "expectedRatios" || section === "expected" || section === "ratios") return "expectedRatios";
  if (section === "recommendations") return "recommendations";
  if (section === "todayAlerts") return "todayAlerts";
  if (section === "portfolio") return "portfolio";
  if (section === "discover") return "discover";
  if (section === "advisor" || tab === "advisor") return "advisor";
  if (section === "followed" || tab === "followed") return "followed";
  if (section === "catalogue") return "catalogue";
  if (section === "reversal") return "reversal";
  if (section === "fvg") return "fvg";
  if (section === "amd") return "amd";
  if (section === "bos") return "bos";
  if (section === "structure") return "structure";
  if (section === "candleRadar" || section === "candles") return "candleRadar";
  if (section === "investmentRadar" || section === "invest") return "investmentRadar";
  if (section === "reboundGroup") return "reboundGroup";
  if (section === "fastRebound" || section === "rebound") return "fastRebound";
  if (section === "pullback" || section === "dip") return "pullback";
  if (section === "forecast" || section === "indexForecast") return "forecast";
  if (section === "strategy") return "strategy";
  if (section === "tradeBurst" || section === "burst") return "tradeBurst";
  if (section === "radar" || tab === "radar") return "radar";
  if (section === "underWatch" || tab === "underWatch") return "underWatch";
  if (section === "flow") return "flow";
  if (tab === "daily") return "daily";
  if (tab === "opportunities") return "weeklyGift";
  if (tab === "tools") return "preopen";
  if (tab === "home" || tab === "overview" || section === "overview" || section === "home") return "home";
  if (!tab && !section) return "home";
  return "followed";
}

function tabForFocus(focus: Focus): PrimaryTab {
  if (focus === "home" || focus === "followed" || focus === "radar" || focus === "underWatch") return "home";
  if (focus === "consensus") return "consensus";
  if (focus === "weeklyGift" || focus === "expectedRatios" || focus === "recommendations" || focus === "flow" || focus === "daily") {
    return "opportunities";
  }
  return "tools";
}

function toolForFocus(focus: Focus): ToolId | null {
  if (
    focus === "preopen" ||
    focus === "funds" ||
    focus === "analysts" ||
    focus === "recovery" ||
    focus === "purify" ||
    focus === "dividends" ||
    focus === "ranking" ||
    focus === "correction" ||
    focus === "scalp"
  ) {
    return focus;
  }
  return null;
}

function RadarCardGrid({
  cards,
  listEmpty,
  shariahFilter,
  highlightSymbol,
  onRemove,
}: {
  cards: { symbol: string; symbolName: string }[];
  listEmpty: boolean;
  shariahFilter: ShariahFilter;
  highlightSymbol: string;
  onRemove: (symbol: string) => void;
}) {
  return (
    <div className="space-y-4">
      <div className="text-center">
        <h3 className="whitespace-nowrap text-lg font-bold text-zinc-100">{ar.railRadar}</h3>
        <p className="mt-1 text-xs text-zinc-400">{ar.marketRadarHint}</p>
      </div>
      <div id="radar-card-grid" className="grid w-full min-w-0 grid-cols-1 items-stretch gap-5 [overflow-anchor:none] md:grid-cols-2 xl:grid-cols-3">
        {listEmpty ? (
          <p className="text-center text-sm text-zinc-500 md:col-span-2 xl:col-span-3">{ar.marketRadarEmpty}</p>
        ) : cards.length === 0 ? (
          <p className="text-center text-sm text-zinc-500 md:col-span-2 xl:col-span-3">{ar.shariahFilterEmpty}</p>
        ) : (
          cards.map((item) => (
            <PanelBoundary key={item.symbol}>
              <LiquidityRadarCard
                symbol={item.symbol}
                symbolName={item.symbolName}
                shariahFilter={shariahFilter}
                highlighted={highlightSymbol === item.symbol.toUpperCase()}
                onRemove={() => onRemove(item.symbol)}
              />
            </PanelBoundary>
          ))
        )}
      </div>
    </div>
  );
}

const CATALOGUE_ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";

function foldCatalogueQuery(value: string): string {
  let text = value
    .replace(/[٠-٩]/g, (digit) => String(CATALOGUE_ARABIC_DIGITS.indexOf(digit)))
    .trim()
    .replace(/[أإآٱ]/g, "ا")
    .replace(/[\s\-_./]+/g, "")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .toLowerCase();
  if (text.startsWith("ال") && text.length > 3) text = text.slice(2);
  return text;
}

function watchlistAddAllowed(symbol: string, name: string): boolean {
  const listed = listedNameFor(symbol);
  return (
    !isUnlistedSymbol(symbol) &&
    !isProhibitedStock(symbol) &&
    !isDebtInstrument(symbol, name) &&
    !isDebtInstrument(symbol, listed) &&
    !isFundName(name) &&
    !isFundName(listed)
  );
}

function CatalogueWatchFrame({
  query,
  onQuery,
  filter,
  onFilter,
}: {
  query: string;
  onQuery: (value: string) => void;
  filter: CatalogueFilter;
  onFilter: (value: CatalogueFilter) => void;
}) {
  const filters = [
    ["all", ar.catalogueAll],
    ["pure", ar.cataloguePure],
    ["permissible", ar.cataloguePermissible],
    ["mixed", ar.catalogueMixed],
  ] as const;
  return (
    <div data-catalogue-toolbar className="flex w-full min-w-0 flex-wrap items-center justify-center gap-1.5">
      <input
        value={query}
        onChange={(event) => onQuery(event.target.value)}
        maxLength={80}
        placeholder={ar.catalogueSearch}
        aria-label={ar.catalogueSearch}
        autoComplete="off"
        className="min-h-11 min-w-[8rem] flex-1 rounded-xl border border-zinc-800 bg-zinc-900 px-3 text-sm text-zinc-100 outline-none ring-sky-500/40 placeholder:text-zinc-500 focus:ring-2"
      />
      <div role="group" aria-label={ar.catalogueDisplay} className="flex min-w-0 max-w-full flex-wrap items-center justify-center gap-1">
        {filters.map(([id, label]) => (
          <button
            key={id}
            type="button"
            data-catalogue-filter={id}
            aria-pressed={filter === id}
            onClick={() => onFilter(id)}
            className={`max-w-full rounded-full border px-2.5 py-1 text-[12px] font-bold leading-none ${
              filter === id ? "border-sky-300 bg-sky-600 text-white" : "border-zinc-700 bg-zinc-900 text-zinc-200"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}

function DashboardShell() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { tone } = useTasiTone();
  const { map: visible, toggle: toggleVisible, reset: resetVisible } = useDashboardVisibility();
  const focus = parseFocus(searchParams.get("tab"), searchParams.get("section"));
  const activeTab = tabForFocus(focus);
  const activeTool = toolForFocus(focus);
  const selectedSector = searchParams.get("sector");
  const radarSymbol = searchParams.get("symbol");
  const radarName = searchParams.get("name");
  const { companies: radarCards, addCompany, removeCompany, ready: radarReady } = useMarketRadarList();
  const { rows: underWatchRows } = useUnderWatch();
  const heldWatchRef = useRef<HeldRow<UnderWatchRow>[]>([]);
  const [watchHoldTick, setWatchHoldTick] = useState(0);
  const shariahFilter = parseShariahFilter(searchParams.get("shariah"));
  const [shariahTick, setShariahTick] = useState(0);
  useEffect(() => {
    void syncShariahAssignments();
    void syncShariahOverrides();
    const refresh = () => setShariahTick((value) => value + 1);
    window.addEventListener(SHARIAH_ASSIGNMENTS_EVENT, refresh);
    window.addEventListener(CATALOGUE_ADDITIONS_EVENT, refresh);
    window.addEventListener(OSAIMI_SHARIAH_EVENT, refresh);
    prepareCatalogueAdditions();
    refresh();
    void fetch("/api/shariah-reference", { cache: "no-store", credentials: "include" })
      .then(async (response) => {
        if (!response.ok) return;
        applyOsaimiReference(await response.json());
      })
      .catch(() => {
        /* the bundled Osaimi list already drives the default filter */
      });
    return () => {
      window.removeEventListener(SHARIAH_ASSIGNMENTS_EVENT, refresh);
      window.removeEventListener(CATALOGUE_ADDITIONS_EVENT, refresh);
      window.removeEventListener(OSAIMI_SHARIAH_EVENT, refresh);
    };
  }, []);
  const [digital, setDigital] = useState(false);
  const { rows: dividendRows, hint: dividendHint, asOf: dividendAsOf, error: dividendError, loading: dividendLoading } =
    useDividends(shariahFilter === "pure", focus === "dividends");
  const { payload: preopenPayload, loading: preopenLoading, error: preopenError } = usePreOpen(
    focus === "preopen" || focus === "recommendations" || focus === "discover",
  );
  const { payload: fundsPayload, loading: fundsLoading, error: fundsError } = useSmartMoney(focus === "funds");
  const { payload: dailyPayload, loading: dailyLoading, error: dailyError } = useDailyOpportunities(
    shariahFilter === "pure",
    focus === "daily" || focus === "advisor" || digital,
  );
  const { payload: analystPayload, loading: analystLoading, error: analystError } = useAnalystConsensus(
    shariahFilter === "pure",
    0,
    focus === "analysts",
  );
  const {
    payload: consensusPayload,
    loading: consensusLoading,
    error: consensusError,
  } = useAnalystConsensus(shariahFilter === "pure", 5, focus === "consensus" || digital);
  const [catalogueFilter, setCatalogueFilter] = useState<CatalogueFilter>("all");
  const [catalogueAddOpen, setCatalogueAddOpen] = useState(false);
  const [catalogueQuery, setCatalogueQuery] = useState("");
  const [catalogueHidden, setCatalogueHidden] = useState<Set<string>>(() => new Set());
  const hideCatalogue = useCallback((symbol: string) => {
    const ticker = symbol.trim().toUpperCase();
    removeCatalogueAddition(ticker);
    setCatalogueHidden((current) => {
      if (current.has(ticker)) return current;
      const next = new Set(current);
      next.add(ticker);
      return next;
    });
  }, []);
  const catalogueRows = useMemo(() => {
    const needle = foldCatalogueQuery(catalogueQuery);
    return catalogueCompanies(undefined, shariahFilter === "pure" ? "pure" : catalogueFilter)
      .filter((item) => !catalogueHidden.has(item.symbol))
      .filter((item) => {
        if (!needle) return true;
        return foldCatalogueQuery(`${item.symbol}${item.name}`).includes(needle);
      })
      .map((item) => ({
        symbol: item.symbol,
        symbolName: item.name,
        nameLocked: catalogueNameLocked(item.symbol),
      }));
  }, [catalogueFilter, catalogueHidden, catalogueQuery, shariahFilter, shariahTick]);
  const addFollowedFromRow = useCallback(
    (company: { symbol: string; name: string }) => {
      if (!watchlistAddAllowed(company.symbol, company.name)) return;
      addCompany({ symbol: company.symbol, name: company.name });
    },
    [addCompany],
  );
  const visibleRadarCards = useMemo(
    () => radarCards.filter((item) => passesShariahFilter(item.symbol, shariahFilter)),
    [radarCards, shariahFilter, shariahTick],
  );
  const [radarScroll, setRadarScroll] = useState(0);
  const visibleWatchRows = useMemo(() => {
    const incoming = underWatchRows.filter((row) => passesShariahFilter(row.symbol, shariahFilter));
    const fresh = new Map(incoming.map((row) => [row.symbol, row]));
    const eligible = heldWatchRef.current.filter((item) => passesShariahFilter(item.symbol, shariahFilter));
    const held = holdDisplayedRows(eligible, incoming, Date.now(), undefined, Number.POSITIVE_INFINITY);
    const next = held.map((item) => {
      const live = fresh.get(item.symbol);
      if (!live) return item;
      return { ...item, row: { ...item.row, price: live.price, change_percent: live.change_percent } };
    });
    heldWatchRef.current = next;
    return next.map((item) => item.row);
  }, [shariahFilter, shariahTick, underWatchRows, watchHoldTick]);
  const watchOpen = focus === "underWatch";
  const showExpectedRatios = visible.expectedRatios && focus === "expectedRatios" && !watchOpen;
  const showWeeklyGift = visible.weeklyGift && focus === "weeklyGift" && !watchOpen;
  const {
    payload: expectedPayload,
    loading: expectedLoading,
    error: expectedError,
  } = useExpectedRatios(shariahFilter === "pure", showExpectedRatios);
  const {
    payload: giftPayload,
    loading: giftLoading,
    error: giftError,
  } = useWeeklyGift(shariahFilter === "pure", showWeeklyGift);
  const {
    payload: openingPayload,
    loading: openingLoading,
    error: openingError,
  } = useOpeningBreakout(shariahFilter === "pure", visible.openingAlert && visible.toolDiscover);
  const discoverBook = useMarketDiscover(
    preopenPayload?.data,
    preopenPayload?.reading ?? "preopen",
    preopenPayload?.scanned_at ?? "",
    shariahFilter,
  );
  const watchSymbols = useMemo(() => (watchOpen ? visibleWatchRows.map((row) => row.symbol) : []), [visibleWatchRows, watchOpen]);
  const watchPrices = useTapeLastPrices(watchSymbols);
  const watchRows = useMemo(
    () =>
      visibleWatchRows.map((row) => ({
        ...row,
        price: watchPrices.get(row.symbol.toUpperCase()) ?? row.price,
      })),
    [visibleWatchRows, watchPrices],
  );
  const railGesture = useRef({ x: 0, y: 0, moved: false });
  const [railFolded, setRailFolded] = useState(false);
  const [navClock, setNavClock] = useState(() => Date.now());
  useEffect(() => {
    let timer = 0;
    const tick = () => {
      if (document.visibilityState === "hidden") return;
      setNavClock(Date.now());
    };
    const arm = () => {
      window.clearInterval(timer);
      if (document.visibilityState === "hidden") return;
      timer = window.setInterval(tick, 60_000);
    };
    const onVis = () => {
      if (document.visibilityState === "visible") setNavClock(Date.now());
      arm();
    };
    arm();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);
  const recoNavLabel = recommendationsNavLabel(new Date(navClock));
  const preOpenReco = recoNavLabel === "توصيات ما قبل الافتتاح";
  const railItems = useMemo(
    () => RAIL.filter((item) => railShown(item.id, visible)).map((item) => ({ ...item, label: railLabel(item.id, recoNavLabel) })),
    [recoNavLabel, visible],
  );

  const replaceQuery = useCallback(
    (patch: Record<string, string | null>) => {
      const params = new URLSearchParams(searchParams.toString());
      for (const [key, value] of Object.entries(patch)) {
        if (!value) params.delete(key);
        else params.set(key, value);
      }
      const query = params.toString();
      const href = query ? `${pathname}?${query}` : pathname || "/";
      /** The page is force-dynamic and reads no params on the server, so router.replace would only wait on a server render. */
      window.history.replaceState(null, "", href);
    },
    [pathname, searchParams],
  );

  const closeWatch = useCallback(() => {
    if (focus === "underWatch") {
      replaceQuery({ tab: null, section: null, sector: null, symbol: null, name: null });
    }
  }, [focus, replaceQuery]);

  const goHome = useCallback(() => {
    replaceQuery({ tab: null, section: null, sector: null, symbol: null, name: null });
  }, [replaceQuery]);

  const selectRail = useCallback(
    (picked: RailId) => {
      const id =
        picked !== "reboundGroup" && isGroupId(picked)
          ? RAIL_GROUPS[picked].chips.find((chip) => railShown(chip.id, visible))?.id ?? picked
          : picked;
      if (focus === id || (picked !== id && groupOf(focus) === picked)) {
        replaceQuery({ tab: null, section: null, sector: null, symbol: null, name: null });
        return;
      }
      if (id === "consensus") {
        replaceQuery({ tab: "consensus", section: null, sector: null, symbol: null, name: null });
        return;
      }
      if (id === "weeklyGift") {
        replaceQuery({ tab: "opportunities", section: "weeklyGift", sector: null, symbol: null, name: null });
        return;
      }
      if (id === "expectedRatios") {
        replaceQuery({ tab: "opportunities", section: "expectedRatios", sector: null, symbol: null, name: null });
        return;
      }
      if (id === "recommendations") {
        replaceQuery({ tab: "opportunities", section: "recommendations", sector: null, symbol: null, name: null });
        return;
      }
      if (id === "followed" || id === "radar" || id === "underWatch") {
        replaceQuery({ tab: null, section: id, sector: null, symbol: null, name: null });
        return;
      }
      replaceQuery({ tab: "tools", section: id, sector: null, symbol: null, name: null });
    },
    [focus, replaceQuery, visible],
  );

  const openOverviewSection = useCallback(
    (section: OverviewDeepLink) => {
      if (section === "flow") {
        replaceQuery({ tab: "opportunities", section: "flow", sector: null, symbol: null, name: null });
        return;
      }
      selectRail(section);
    },
    [replaceQuery, selectRail],
  );

  const activeGroup = groupOf(focus);
  const groupChips = activeGroup
    ? RAIL_GROUPS[activeGroup].chips.filter((chip) => chip.id === "reboundGroup" || railShown(chip.id, visible))
    : [];

  useEffect(() => {
    const wait = nextDisplayWake(heldWatchRef.current, Date.now());
    if (wait == null) return;
    const timer = window.setTimeout(() => setWatchHoldTick((value) => value + 1), Math.max(wait, 0) + 30);
    return () => window.clearTimeout(timer);
  }, [visibleWatchRows]);

  useEffect(() => {
    if (!radarReady || !radarSymbol) return;
    addCompany({ symbol: radarSymbol, name: listedNameFor(radarSymbol) || radarName || radarSymbol }, { keepOrder: true });
  }, [addCompany, radarName, radarReady, radarSymbol]);

  const removeRadarCompany = useCallback(
    (symbol: string) => {
      removeCompany(symbol);
      if (radarSymbol?.toUpperCase() === symbol.toUpperCase()) {
        replaceQuery({ symbol: null, name: null });
      }
    },
    [radarSymbol, removeCompany, replaceQuery],
  );

  const openWatchedCompany = useCallback(
    (company: { symbol: string; name: string }) => {
      const identity = companyIdentity(company.symbol, company.name);
      if (!identity.symbol || isProhibitedStock(identity.symbol) || isDebtInstrument(identity.symbol, identity.name)) return;
      addCompany(identity, { keepOrder: true });
      try {
        sessionStorage.setItem("rizg-radar-focus", identity.symbol);
      } catch {
        /* the scroll effect falls back to the in-memory nudge */
      }
      setRadarScroll((value) => value + 1);
      replaceQuery({ tab: null, section: "radar", symbol: identity.symbol, name: identity.name, sector: null });
    },
    [addCompany, replaceQuery],
  );

  useEffect(() => {
    if ((focus !== "home" && focus !== "radar") || !radarReady || !radarSymbol) return;
    const ticker = radarSymbol.trim().toUpperCase();
    let pending = "";
    try {
      pending = sessionStorage.getItem("rizg-radar-focus") || "";
    } catch {
      pending = radarScroll > 0 ? ticker : "";
    }
    if (pending !== ticker) return;
    let timer = 0;
    let cancelled = false;
    let nudged = false;
    const started = Date.now();
    const finish = () => {
      try {
        sessionStorage.removeItem("rizg-radar-focus");
      } catch {
        /* the card is already in view */
      }
    };
    const center = (behavior: ScrollBehavior) => {
      const node = document.getElementById(`radar-card-${ticker}`);
      if (!node) return false;
      const rect = node.getBoundingClientRect();
      const delta = (rect.top + rect.bottom) / 2 - window.innerHeight / 2;
      if (Math.abs(delta) > 36) {
        window.scrollTo({ top: Math.max(0, window.scrollY + delta), behavior });
      }
      return true;
    };
    const stopForUser = () => {
      cancelled = true;
      window.clearTimeout(timer);
      finish();
    };
    window.addEventListener("wheel", stopForUser, { passive: true });
    window.addEventListener("touchmove", stopForUser, { passive: true });
    const seek = () => {
      if (cancelled || Date.now() - started > 8000) {
        finish();
        return;
      }
      if (center(nudged ? "auto" : "smooth")) nudged = true;
      timer = window.setTimeout(seek, nudged ? 400 : 100);
    };
    timer = window.setTimeout(seek, 80);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.removeEventListener("wheel", stopForUser);
      window.removeEventListener("touchmove", stopForUser);
    };
  }, [focus, radarReady, radarScroll, radarSymbol, visibleRadarCards.length]);

  return (
    <section className="mx-auto box-border flex w-full min-w-0 max-w-[100rem] flex-col items-stretch gap-3 overflow-x-clip px-4 pb-28 pt-0 text-center text-zinc-100 sm:px-6 lg:px-6">
      <PinDock />
      <TickChartSyncProvider
        showSearch={visible.search}
        onFollow={(company) => {
          addCompany(company);
          if (focus === "followed") return;
          try {
            sessionStorage.setItem("rizg-radar-focus", company.symbol.trim().toUpperCase());
          } catch {
            /* the scroll effect falls back to the in-memory nudge */
          }
          setRadarScroll((value) => value + 1);
          replaceQuery({ tab: null, section: "radar", symbol: company.symbol, name: null, sector: null });
        }}
      >
      <StickyMarketBar
        tone={tone}
        digital={digital}
        onDigital={setDigital}
        shariahFilter={shariahFilter}
        onShariahChange={(next) => replaceQuery({ shariah: next === "pure" ? "pure" : null })}
        showShariah={visible.shariah}
        shariahDetails={
          <ShariahFilterBar
            value={shariahFilter}
            onChange={(next) => replaceQuery({ shariah: next === "pure" ? "pure" : null })}
          />
        }
        action={
          !watchOpen && focus === "catalogue" && visible.toolCatalogue ? (
            <CatalogueAddButton open={catalogueAddOpen} onToggle={() => setCatalogueAddOpen((open) => !open)} />
          ) : null
        }
      />
      <header className="flex w-full flex-col gap-2">
        <h1 className="sr-only">{ar.brand}</h1>
        <div data-header-row="3" className="grid w-full min-w-0 items-stretch gap-2">
          {!digital && (visible.search || focus === "catalogue") ? (
            <HeaderCell>
              <div data-header-frame="watch" className="flex w-full min-w-0 items-center justify-center overflow-visible">
                {focus === "catalogue" ? (
                  <CatalogueWatchFrame
                    query={catalogueQuery}
                    onQuery={setCatalogueQuery}
                    filter={catalogueFilter}
                    onFilter={setCatalogueFilter}
                  />
                ) : (
                  <TickChartSyncSearch shariahFilter={shariahFilter} />
                )}
              </div>
            </HeaderCell>
          ) : null}
          <HeaderCell className="!px-1">
            <div data-header-frame="controls" className="flex w-max flex-nowrap items-center justify-center gap-0.5">
              {visible.theme ? <ThemeToggle /> : null}
              <DashboardControlPanel map={visible} onToggle={toggleVisible} onReset={resetVisible} />
              <SahmkFallbackButton />
              {visible.notifications ? (
                <NotificationCenter embedded shariahFilter={shariahFilter} onOpenSymbol={openWatchedCompany} />
              ) : null}
              {visible.password ? <AuthControls showLogout={false} /> : null}
              {visible.auth ? <AuthControls showPassword={false} /> : null}
              {visible.install ? <InstallAppButton compact /> : null}
            </div>
          </HeaderCell>
        </div>
      </header>

      <div className={digital ? "hidden" : "contents"}>
      <div data-desk data-rail-folded={railFolded ? "1" : "0"} className="grid w-full min-w-0 items-start gap-4">
      {visible.tabs && railItems.length ? (
        <nav
          aria-label={ar.brand}
          data-section-rail
          className="flex w-full min-w-0 max-w-full content-start items-stretch gap-1 overflow-x-hidden"
          onPointerDown={(event) => {
            railGesture.current = { x: event.clientX, y: event.clientY, moved: false };
          }}
          onPointerMove={(event) => {
            const dx = Math.abs(event.clientX - railGesture.current.x);
            const dy = Math.abs(event.clientY - railGesture.current.y);
            if (dx > 10 || dy > 10) railGesture.current.moved = true;
          }}
        >
          {railItems.map((item, index) => {
            const selected = focus === item.id || groupOf(focus) === item.id;
            return (
              <button
                key={item.id}
                type="button"
                data-rail={item.id}
                aria-current={selected ? "page" : undefined}
                aria-expanded={selected ? !railFolded : false}
                style={{ "--rail-order": index * 2 } as CSSProperties}
                onClick={() => {
                  if (railGesture.current.moved) {
                    railGesture.current.moved = false;
                    return;
                  }
                  if (window.matchMedia("(max-width: 768px)").matches) {
                    if (selected) {
                      setRailFolded((folded) => !folded);
                      return;
                    }
                    setRailFolded(false);
                  }
                  selectRail(item.id);
                }}
                className={`flex min-h-0 w-max min-w-full shrink-0 items-center justify-start gap-1.5 overflow-visible whitespace-nowrap rounded-lg px-2.5 py-1.5 text-start text-[13px] font-bold leading-none transition-colors ${
                  selected
                    ? "bg-sky-600 text-white shadow-md shadow-sky-900/30"
                    : "border border-zinc-800 bg-zinc-900 text-zinc-300 hover:bg-zinc-800 hover:text-zinc-100"
                }`}
              >
                {item.id === "candleRadar" ? (
                  <CandleRailIcon selected={selected} />
                ) : (
                  <span aria-hidden="true" className="shrink-0 text-sm leading-none">{item.icon}</span>
                )}
                <span className="whitespace-nowrap">{item.label}</span>
                {item.id === "underWatch" && visibleWatchRows.length ? (
                  <span className={`ms-auto rounded-full px-1.5 py-0.5 font-mono text-[10px] tabular-nums ${selected ? "bg-white/20 text-white" : "bg-amber-400/20 text-amber-50"}`}>
                    {visibleWatchRows.length}
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>
      ) : null}
      <div
        role="region"
        data-section-panel
        aria-label={ar.brand}
        style={{ "--panel-order": Math.max(0, railItems.findIndex((item) => item.id === focus || item.id === activeGroup)) * 2 + 1 } as CSSProperties}
        className="w-full min-w-0 animate-fadeIn space-y-6"
      >
        {focus !== "home" ? <HomeBackButton onHome={goHome} /> : null}

        {!watchOpen && focus === "home" ? (
          <PanelBoundary>
            <SessionOverviewCard
              enabled
              shariahFilter={shariahFilter}
              trackedSymbols={radarCards.map((item) => item.symbol)}
              onOpenSymbol={openWatchedCompany}
              onOpenSection={openOverviewSection}
            />
          </PanelBoundary>
        ) : null}

        {!watchOpen && groupChips.length > 1 ? (
          <div role="tablist" aria-label={activeGroup ? RAIL_GROUPS[activeGroup].label : undefined} className="flex flex-wrap justify-center gap-2">
            {groupChips.map((chip) => (
              <button
                key={chip.id}
                type="button"
                role="tab"
                aria-selected={focus === chip.id}
                onClick={() => {
                  if (focus !== chip.id) selectRail(chip.id);
                }}
                className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${
                  focus === chip.id ? "border-sky-400 bg-sky-500/20 text-sky-100" : "border-zinc-700 text-zinc-400 hover:border-zinc-500"
                }`}
              >
                {chip.label}
              </button>
            ))}
          </div>
        ) : null}
        {!watchOpen && focus === "weeklyGift" && visible.weeklyGift ? (
          <PanelBoundary>
            <WeeklyGiftCard
              payload={giftPayload}
              loading={giftLoading}
              error={giftError}
              shariahFilter={shariahFilter}
            />
          </PanelBoundary>
        ) : null}
        {!watchOpen && focus === "expectedRatios" && visible.expectedRatios ? (
          <PanelBoundary>
            <ExpectedRatiosCard
              payload={expectedPayload}
              loading={expectedLoading}
              error={expectedError}
              shariahFilter={shariahFilter}
              onOpenSymbol={openWatchedCompany}
            />
          </PanelBoundary>
        ) : null}
        {!watchOpen && focus === "daily" && visible.opportunitiesDaily ? (
          <PanelBoundary>
            <DailyOpportunitiesCard
              payload={dailyPayload}
              loading={dailyLoading}
              error={dailyError}
              shariahFilter={shariahFilter}
              onOpenSymbol={openWatchedCompany}
            />
          </PanelBoundary>
        ) : null}
        {!watchOpen && focus === "recommendations" && visible.opportunitiesReco ? (
          <PanelBoundary>
            {preOpenReco ? (
              <PreOpenCard
                payload={preopenPayload}
                loading={preopenLoading}
                error={preopenError}
                shariahFilter={shariahFilter}
                onOpenSymbol={openWatchedCompany}
              />
            ) : (
              <RecommendationsCard shariahFilter={shariahFilter} />
            )}
          </PanelBoundary>
        ) : null}
        {!watchOpen && focus === "flow" && visible.opportunitiesFlow ? (
          <PanelBoundary>
            <DailyLiquidityCard shariahFilter={shariahFilter} onOpenSymbol={openWatchedCompany} />
          </PanelBoundary>
        ) : null}

        {!watchOpen && focus === "consensus" ? (
          <PanelBoundary>
            <AnalystConsensusCard
              mode="window"
              payload={consensusPayload}
              loading={consensusLoading}
              error={consensusError}
              onOpenSymbol={openWatchedCompany}
            />
          </PanelBoundary>
        ) : null}

        {!watchOpen && focus === "preopen" && visible.toolPreopen ? (
          <PanelBoundary>
            <PreOpenCard
              payload={preopenPayload}
              loading={preopenLoading}
              error={preopenError}
              shariahFilter={shariahFilter}
              onOpenSymbol={openWatchedCompany}
            />
          </PanelBoundary>
        ) : null}
        {!watchOpen && focus === "funds" && visible.toolFunds ? (
          <PanelBoundary>
            <SmartMoneyCard
              payload={fundsPayload}
              loading={fundsLoading}
              error={fundsError}
              shariahFilter={shariahFilter}
              onOpenSymbol={openWatchedCompany}
            />
          </PanelBoundary>
        ) : null}
        {!watchOpen && focus === "analysts" && visible.toolAnalysts ? (
          <PanelBoundary>
            <AnalystConsensusCard
              payload={analystPayload}
              loading={analystLoading}
              error={analystError}
              onOpenSymbol={openWatchedCompany}
            />
          </PanelBoundary>
        ) : null}
        {!watchOpen && focus === "recovery" && visible.toolRecovery ? <PanelBoundary><RecoveryCard shariahFilter={shariahFilter} onOpenSymbol={openWatchedCompany} /></PanelBoundary> : null}
        {!watchOpen && focus === "purify" && visible.toolPurify ? <PanelBoundary><PurificationCard shariahFilter={shariahFilter} /></PanelBoundary> : null}
        {!watchOpen && focus === "todayAlerts" ? <PanelBoundary><TodayAlertsCard shariahFilter={shariahFilter} onOpenSymbol={openWatchedCompany} /></PanelBoundary> : null}
        {!watchOpen && focus === "advisor" && visible.toolAdvisor ? (
          <PanelBoundary>
            <SmartAdvisorCard
              shariahFilter={shariahFilter}
              dailyRows={dailyPayload?.data ?? []}
              dailyLoading={dailyLoading}
              dailyError={dailyError}
            />
          </PanelBoundary>
        ) : null}
        {!watchOpen && focus === "portfolio" && visible.toolPortfolio ? <PanelBoundary><PaperPortfolioCard shariahFilter={shariahFilter} /></PanelBoundary> : null}
        {!watchOpen && focus === "discover" && visible.toolDiscover ? (
          <PanelBoundary>
            <MarketDiscoverCard
              buys={discoverBook.buys}
              sells={discoverBook.sells}
              lastSlot={discoverBook.lastSlot}
              nextSlot={discoverBook.nextSlot}
              pinned={discoverBook.pinned}
              shariahFilter={shariahFilter}
              openingPayload={openingPayload}
              openingLoading={openingLoading}
              openingError={openingError}
              showOpening={visible.openingAlert}
            />
          </PanelBoundary>
        ) : null}
        {!watchOpen && focus === "dividends" && visible.toolDividends ? (
          <PanelBoundary>
            <DividendsCalendarCard
              rows={dividendRows}
              loading={dividendLoading}
              error={dividendError}
              hint={dividendHint}
              asOf={dividendAsOf}
              onOpen={openWatchedCompany}
            />
          </PanelBoundary>
        ) : null}
        {!watchOpen && focus === "ranking" && visible.toolRanking ? <PanelBoundary><RankingRevealCard shariahFilter={shariahFilter} /></PanelBoundary> : null}
        {!watchOpen && (focus === "correction" || focus === "reboundGroup") && visible.toolCorrection ? (
          <PanelBoundary>
            <CorrectionRadarCard shariahFilter={shariahFilter} onOpenSymbol={openWatchedCompany} />
          </PanelBoundary>
        ) : null}
        {!watchOpen && focus === "scalp" && visible.toolScalp ? (
          <PanelBoundary>
            <IntradayScalpCard shariahFilter={shariahFilter} onOpenSymbol={openWatchedCompany} />
          </PanelBoundary>
        ) : null}
        {!watchOpen && focus === "tradeBurst" && visible.toolTradeBurst ? (
          <PanelBoundary>
            <TradeBurstRadarCard shariahFilter={shariahFilter} enabled onOpenSymbol={openWatchedCompany} />
          </PanelBoundary>
        ) : null}
        {!watchOpen && (focus === "reversal" || focus === "reboundGroup") && visible.toolReversal ? (
          <PanelBoundary>
            <ReversalRadarCard shariahFilter={shariahFilter} enabled onOpenSymbol={openWatchedCompany} />
            <PreSpikeRadarCard shariahFilter={shariahFilter} enabled onOpenSymbol={openWatchedCompany} />
          </PanelBoundary>
        ) : null}
        {!watchOpen &&
        (focus === "structure" || focus === "fvg" || focus === "amd" || focus === "bos") &&
        (visible.toolFvg || visible.toolAmd || visible.toolBos) ? (
          <PanelBoundary>
            <StructureRadarCard shariahFilter={shariahFilter} onOpenSymbol={openWatchedCompany} />
          </PanelBoundary>
        ) : null}
        {!watchOpen && focus === "candleRadar" && visible.toolCandle ? (
          <PanelBoundary>
            <CandleRadarCard shariahFilter={shariahFilter} enabled onOpenSymbol={openWatchedCompany} />
          </PanelBoundary>
        ) : null}
        {!watchOpen && focus === "investmentRadar" && visible.toolInvest ? (
          <PanelBoundary>
            <InvestmentRadarCard shariahFilter={shariahFilter} enabled onOpenSymbol={openWatchedCompany} />
          </PanelBoundary>
        ) : null}
        {!watchOpen && (focus === "fastRebound" || focus === "reboundGroup") && visible.toolFastRebound ? (
          <PanelBoundary>
            <FastReboundCard shariahFilter={shariahFilter} enabled onOpenSymbol={openWatchedCompany} />
          </PanelBoundary>
        ) : null}
        {!watchOpen && focus === "forecast" && visible.toolForecast ? (
          <PanelBoundary>
            <TasiForecastCard shariahFilter={shariahFilter} enabled />
          </PanelBoundary>
        ) : null}
        {!watchOpen && (focus === "pullback" || focus === "reboundGroup") && visible.toolPullback ? (
          <PanelBoundary>
            <PullbackDipCard shariahFilter={shariahFilter} enabled onOpenSymbol={openWatchedCompany} />
          </PanelBoundary>
        ) : null}
        {!watchOpen && focus === "strategy" && visible.toolStrategy ? (
          <PanelBoundary>
            <RizgStrategyCard shariahFilter={shariahFilter} enabled onOpenSymbol={openWatchedCompany} />
          </PanelBoundary>
        ) : null}

        {!watchOpen && focus === "catalogue" && visible.toolCatalogue ? (
          <div data-catalogue className="min-w-0 max-w-full overflow-x-hidden">
            <CatalogueAddForm
              open={catalogueAddOpen}
              onClose={() => setCatalogueAddOpen(false)}
              onAdded={() => setCatalogueFilter("all")}
            />
            <FollowedStocksBoard
              companies={catalogueRows}
              emptyLabel={ar.catalogueEmpty}
              onOpen={openWatchedCompany}
              onRemove={hideCatalogue}
              onAdd={addFollowedFromRow}
              mobileColumns="catalogue"
              pace
            />
          </div>
        ) : null}

        {activeTab === "home" ? (
          <div className="space-y-6">
            {watchOpen ? (
              visible.underWatch ? (
                <PanelBoundary>
                  <UnderWatchSection rows={watchRows} onClose={closeWatch} />
                </PanelBoundary>
              ) : null
            ) : focus === "followed" ? (
              visible.followedRadar ? (
                <FollowedStocksBoard
                  companies={visibleRadarCards}
                  emptyLabel={radarCards.length === 0 ? ar.marketRadarEmpty : ar.shariahFilterEmpty}
                  onOpen={openWatchedCompany}
                  onRemove={removeRadarCompany}
                  onAdd={addFollowedFromRow}
                  addPlacement="mobile"
                />
              ) : null
            ) : focus === "radar" ? (
              visible.followedRadar ? (
                <RadarCardGrid
                  cards={visibleRadarCards}
                  listEmpty={radarCards.length === 0}
                  shariahFilter={shariahFilter}
                  highlightSymbol={(radarSymbol || "").trim().toUpperCase()}
                  onRemove={removeRadarCompany}
                />
              ) : null
            ) : focus === "home" ? null : (
              <>
                {visible.matrix ? (
                  <PanelBoundary>
                  <InstitutionalMatrix
                    shariahFilter={shariahFilter}
                    funds={fundsPayload?.data ?? []}
                    fundsLoading={fundsLoading}
                    showEntry={visible.columnEntry}
                    showExit={visible.columnExit}
                    showAccumulation={visible.columnAccumulation}
                    showDistribution={visible.columnDistribution}
                    onOpen={openWatchedCompany}
                  />
                  </PanelBoundary>
                ) : null}
                {visible.heatmap ? (
                <PanelBoundary>
                <SectorHeatmapCard
                  selectedSector={selectedSector}
                  radarSymbol={radarSymbol}
                  radarName={radarName}
                  shariahFilter={shariahFilter}
                  onSelectSector={(sector) => replaceQuery({ tab: null, section: null, sector, symbol: null, name: null })}
                  onOpenRadar={(company) => {
                    if (!company?.symbol) {
                      replaceQuery({
                        tab: null,
                        section: null,
                        sector: selectedSector,
                        symbol: null,
                        name: null,
                      });
                      return;
                    }
                    try {
                      sessionStorage.setItem("rizg-radar-focus", company.symbol.trim().toUpperCase());
                    } catch {
                      /* the scroll effect falls back to the in-memory nudge */
                    }
                    setRadarScroll((value) => value + 1);
                    replaceQuery({
                      tab: null,
                      section: "radar",
                      sector: selectedSector,
                      symbol: company.symbol,
                      name: company.name ?? null,
                    });
                  }}
                />
                </PanelBoundary>
                ) : null}
                {visible.followedRadar ? (
                  <RadarCardGrid
                    cards={visibleRadarCards}
                    listEmpty={radarCards.length === 0}
                    shariahFilter={shariahFilter}
                    highlightSymbol={(radarSymbol || "").trim().toUpperCase()}
                    onRemove={removeRadarCompany}
                  />
                ) : null}
                {visible.opportunitiesDaily ? (
                  <PanelBoundary>
                    <DailyOpportunitiesCard
                      payload={dailyPayload}
                      loading={dailyLoading}
                      error={dailyError}
                      shariahFilter={shariahFilter}
                      onOpenSymbol={openWatchedCompany}
                    />
                  </PanelBoundary>
                ) : null}
                {visible.opportunitiesFlow ? (
                  <PanelBoundary>
                    <DailyLiquidityCard shariahFilter={shariahFilter} onOpenSymbol={openWatchedCompany} />
                  </PanelBoundary>
                ) : null}
                {visible.toolPreopen ? (
                  <PanelBoundary>
                    <PreOpenCard
                      payload={preopenPayload}
                      loading={preopenLoading}
                      error={preopenError}
                      shariahFilter={shariahFilter}
                      onOpenSymbol={openWatchedCompany}
                    />
                  </PanelBoundary>
                ) : null}
              </>
            )}
          </div>
        ) : null}
      </div>
      </div>
      </div>
      <div className={digital ? "w-full text-right" : "hidden"}>
        <DigitalDesk
          live={digital}
          shariah={shariahFilter}
          buys={consensusPayload?.data ?? []}
          exits={consensusPayload?.exits ?? []}
          opportunities={dailyPayload?.data ?? []}
          onBack={() => setDigital(false)}
          onOpen={(company) => {
            openWatchedCompany(company);
            setDigital(false);
          }}
        />
      </div>
      </TickChartSyncProvider>
      <TrustBar />
    </section>
  );
}

export function RizgDashboardTabs() {
  return (
    <Suspense
      fallback={
        <section className="mx-auto max-w-7xl px-4 py-10">
          <DataSkeleton kind="chart" />
        </section>
      }
    >
      <DashboardShell />
    </Suspense>
  );
}

export default RizgDashboardTabs;
