"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";

import { HeaderCell } from "@/components/HeaderCell";
import { TasiSchedulerChip } from "@/components/TasiSchedulerChip";
import { ar } from "@/lib/ar";
import { resolveListedCompany, searchListedCompanies, type ListedCompany } from "@/lib/listedCompanies";
import { GradeBadge } from "@/components/GradeBadge";
import { companyRankFor } from "@/lib/rankingMatrix";
import { financialGrade } from "@/lib/rankingGrade";
import {
  fetchTickChartStatus,
  followTickChartSymbol,
  refreshTickChartLive,
  type TickChartStatus,
} from "@/lib/tickchartStatus";
import { useConnectionGuard } from "@/hooks/useConnectionGuard";
import { tasiSessionPhase } from "@/lib/tasiClock";
import { stocksPayloadFresh } from "@/lib/tasiQuoteSource";
import { useLiveFeedQuotes } from "@/hooks/useLiveFeedQuotes";

type RankNote = { symbol: string; category: string | null; grade: ReturnType<typeof financialGrade> } | null;

type TickChartSyncModel = {
  showSearch: boolean;
  query: string;
  setQuery: (value: string) => void;
  suggestions: ListedCompany[];
  setSuggestions: (items: ListedCompany[]) => void;
  busy: "follow" | "refresh" | null;
  lastSyncAt: string | null;
  message: string | null;
  linkLate: boolean;
  rankNote: RankNote;
  status: TickChartStatus | null;
  follow: (picked?: ListedCompany) => Promise<void>;
  refresh: () => Promise<void>;
};

const TickChartSyncContext = createContext<TickChartSyncModel | null>(null);

function useTickChartSyncModel() {
  const model = useContext(TickChartSyncContext);
  if (!model) throw new Error("TickChartSync controls must render inside TickChartSyncProvider");
  return model;
}

export function TickChartRefreshButton() {
  const { busy, refresh } = useTickChartSyncModel();
  return (
    <button
      type="button"
      onClick={() => void refresh()}
      disabled={busy !== null}
      title={ar.tickchartRefresh}
      aria-label={ar.tickchartRefresh}
      className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-sky-500/40 bg-zinc-950 text-sky-200 transition hover:border-sky-300 hover:bg-sky-500/15 disabled:opacity-50"
    >
      <svg viewBox="0 0 24 24" className={`h-5 w-5 ${busy === "refresh" ? "animate-spin" : ""}`} fill="none" aria-hidden>
        <path d="M20 12a8 8 0 0 1-13.7 5.6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        <path d="M4 12a8 8 0 0 1 13.7-5.6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        <path d="M16 3.5h2.5V6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M8 20.5H5.5V18" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  );
}

export function TickChartSyncProvider({
  children,
  onFollow,
  showSearch = true,
}: {
  children: ReactNode;
  onFollow?: (company: { symbol: string; name: string }) => void;
  showSearch?: boolean;
}) {
  const [status, setStatus] = useState<TickChartStatus | null>(null);
  const [query, setQuery] = useState("");
  const [suggestions, setSuggestions] = useState<ListedCompany[]>([]);
  const [busy, setBusy] = useState<"follow" | "refresh" | null>(null);
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [linkLate, setLinkLate] = useState(false);
  const [rankNote, setRankNote] = useState<RankNote>(null);
  const followSeq = useRef(0);
  const { isConnected } = useConnectionGuard();

  useEffect(() => {
    if (!isConnected) return;
    let alive = true;
    const load = async () => {
      const next = await fetchTickChartStatus();
      if (!alive) return;
      if (next) {
        setStatus(next);
        setLinkLate(false);
        if (next.last_sync_at) setLastSyncAt(next.last_sync_at);
      } else {
        setLinkLate(true);
      }
    };
    const bootstrap = async () => {
      try {
        const pulled = await refreshTickChartLive();
        if (!alive) return;
        const next = await fetchTickChartStatus();
        setStatus(next);
        if (pulled.last_sync_at || next?.last_sync_at) {
          setLastSyncAt(pulled.last_sync_at || next?.last_sync_at || null);
        }
        if (pulled.count > 0) {
          setMessage(`${ar.tickchartRefreshed} (${pulled.count})`);
        }
      } catch (err) {
        if (alive) {
          setMessage(err instanceof Error ? err.message : ar.tickchartRefreshError);
          await load();
        }
      }
    };
    void bootstrap();
    const timer = window.setInterval(() => {
      void load();
    }, 2_000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [isConnected]);

  const follow = async (picked?: ListedCompany) => {
    const raw = picked?.symbol || query.trim();
    if (!raw) return;
    const local = picked || resolveListedCompany(raw);
    const matches = local ? [local] : searchListedCompanies(raw, 5);
    if (!local && matches.length > 1) {
      setSuggestions(matches);
      setMessage(ar.tickchartFollowAmbiguous);
      return;
    }
    const ticker = local?.symbol || raw;
    setBusy("follow");
    setMessage(null);
    try {
      const result = await followTickChartSymbol(ticker);
      const name = result.name && result.name !== result.symbol ? result.name : local?.name || result.symbol;
      setQuery("");
      setSuggestions([]);
      setRankNote(null);
      onFollow?.({ symbol: result.symbol, name });
      setMessage(`${ar.tickchartFollowed} ${name} (${result.symbol})`);
      const followed = result.symbol;
      const seq = ++followSeq.current;
      void companyRankFor(followed)
        .then((rank) => {
          if (followSeq.current !== seq) return;
          setRankNote({ symbol: followed, category: rank?.category ?? null, grade: rank ? financialGrade(rank) : null });
        })
        .catch(() => {
          if (followSeq.current !== seq) return;
          setRankNote({ symbol: followed, category: null, grade: null });
        });
    } catch (err) {
      setMessage(err instanceof Error ? err.message : ar.tickchartFollowError);
    } finally {
      setBusy(null);
    }
  };

  const refresh = async () => {
    setBusy("refresh");
    setMessage(null);
    try {
      const pulled = await refreshTickChartLive();
      void fetch(`/api/market/tasi?bust=${Date.now()}`, { cache: "no-store" }).catch(() => undefined);
      const next = await fetchTickChartStatus();
      if (next) setStatus(next);
      setLinkLate(false);
      setLastSyncAt(pulled.last_sync_at || next?.last_sync_at || new Date().toISOString());
      setMessage(pulled.count > 0 ? `${ar.tickchartRefreshed} (${pulled.count})` : ar.tickchartRefreshed);
    } catch (err) {
      setLinkLate(true);
      setMessage(err instanceof Error ? err.message : ar.tickchartRefreshError);
    } finally {
      setBusy(null);
    }
  };

  return (
    <TickChartSyncContext.Provider
      value={{
        showSearch,
        query,
        setQuery,
        suggestions,
        setSuggestions,
        busy,
        lastSyncAt,
        message,
        linkLate,
        rankNote,
        status,
        follow,
        refresh,
      }}
    >
      {children}
    </TickChartSyncContext.Provider>
  );
}

export function TickChartSyncStatus({
  showStream = true,
  showSession = true,
  showStamp = true,
  framed = false,
}: {
  showStream?: boolean;
  showSession?: boolean;
  showStamp?: boolean;
  framed?: boolean;
}) {
  const model = useTickChartSyncModel();
  const { status, busy, linkLate, lastSyncAt, refresh } = model;
  const bridge = useLiveFeedQuotes();
  const phase = tasiSessionPhase();
  const sessionHot = phase === "preopen" || phase === "open" || phase === "auction";
  const socketUp = Boolean(status?.connected || status?.trades_live || status?.depth_live || status?.quote_mode === "live");
  const live = bridge.live || (sessionHot ? stocksPayloadFresh(status) : socketUp);
  const local = Boolean(status?.autosync_watching);
  const lastClose = !live && (status?.quote_mode === "last_close" || Number(status?.last_quotes || 0) > 0);
  const stale = sessionHot && !bridge.live && status != null && !live;
  const label = bridge.live
    ? ar.forecastSourceTickerchart
    : live
      ? ar.tickchartSyncLive
      : stale
        ? ar.tickchartSyncStale
        : local
          ? ar.tickchartSyncLocal
          : lastClose
            ? ar.tickchartSyncLastClose
            : ar.tickchartSyncIdle;

  if (!showStream && !showSession && !showStamp) return null;

  const tone = live
    ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
    : stale
      ? "border-amber-500/40 bg-amber-500/10 text-amber-200"
      : local
        ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
        : lastClose
          ? "border-sky-500/40 bg-sky-500/10 text-sky-200"
          : "border-zinc-700 bg-zinc-900 text-zinc-300";
  const dotHot = live || busy === "refresh" || local || (!stale && sessionHot && Boolean(status) && !linkLate);
  const lateNote = linkLate ? <p className="w-full text-center text-[11px] leading-5 text-zinc-500">{ar.liveTicksUpdating}</p> : null;
  const notes = model.showSearch ? null : <TickChartSyncNotes />;
  const streamBody = (
    <div className="flex flex-nowrap items-center justify-center gap-2 whitespace-nowrap text-xs font-semibold" title={ar.tickchartSyncHint}>
      <span className="relative flex h-2.5 w-2.5 shrink-0" aria-hidden="true">
        {live || busy === "refresh" || (!stale && sessionHot && Boolean(status) && !linkLate) ? (
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-300 opacity-75" />
        ) : null}
        <span className={`relative inline-flex h-2.5 w-2.5 rounded-full ${dotHot ? "bg-emerald-400" : lastClose ? "bg-sky-400" : "bg-zinc-500"}`} />
      </span>
      <span className="whitespace-nowrap">
        {ar.tickchartStream}
        <span className="font-medium opacity-80"> · {label}</span>
      </span>
    </div>
  );
  const sessionBody = (
    <div className="flex max-w-full flex-wrap items-center justify-center gap-2">
      <button
        type="button"
        onClick={() => void refresh()}
        disabled={busy !== null}
        className="inline-flex min-h-10 items-center justify-center whitespace-nowrap rounded-xl border border-sky-500/40 bg-sky-500/15 px-3 text-center text-sm font-semibold text-sky-200 transition hover:bg-sky-500/25 disabled:opacity-50"
      >
        {busy === "refresh" ? ar.liveTicksUpdating : ar.tickchartRefresh}
      </button>
      <TasiSchedulerChip />
    </div>
  );
  const stampBody = (
    <p className="whitespace-nowrap text-center text-[11px] leading-5 text-zinc-500">
      {ar.tickchartLastSync}
      <span dir="ltr" className="ms-2 font-mono text-zinc-300">
        {formatSyncTime(lastSyncAt || status?.last_sync_at)}
      </span>
    </p>
  );

  if (framed) {
    const showFeed = showStream || showSession;
    const showUpdate = showSession || showStamp;
    return (
      <>
        {showFeed ? (
          <HeaderCell>
            <div data-header-frame="feed" className="flex w-full flex-col items-center justify-center gap-1">
              {showStream ? <div className={`rounded-xl border px-3 py-1.5 ${tone}`}>{streamBody}</div> : null}
              {showSession ? <TasiSchedulerChip /> : null}
              {!showUpdate ? lateNote : null}
              {!showUpdate ? notes : null}
            </div>
          </HeaderCell>
        ) : null}
        {showUpdate ? (
          <HeaderCell>
            <div data-header-frame="update" className="flex w-full flex-col items-center justify-center gap-1">
              {showSession ? (
                <button
                  type="button"
                  onClick={() => void refresh()}
                  disabled={busy !== null}
                  className="inline-flex min-h-10 items-center justify-center whitespace-nowrap rounded-xl border border-sky-500/40 bg-sky-500/15 px-3 text-center text-sm font-semibold text-sky-200 transition hover:bg-sky-500/25 disabled:opacity-50"
                >
                  {busy === "refresh" ? ar.liveTicksUpdating : ar.tickchartRefresh}
                </button>
              ) : null}
              {showStamp ? stampBody : null}
              {lateNote}
              {notes}
            </div>
          </HeaderCell>
        ) : null}
      </>
    );
  }

  return (
    <div className="flex w-full flex-col gap-3">
      {showStream ? (
        <div className="flex justify-center">
          <div className={`inline-flex items-center rounded-xl border px-3 py-1.5 ${tone}`}>{streamBody}</div>
        </div>
      ) : null}
      {lateNote}
      {showSession ? sessionBody : null}
      {showStamp ? stampBody : null}
      {notes}
    </div>
  );
}

export function TickChartSyncSearch() {
  const { query, setQuery, suggestions, setSuggestions, busy, follow } = useTickChartSyncModel();

  return (
    <div className="flex w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-1 overflow-visible min-[720px]:flex-nowrap">
      <div className="relative flex min-w-0 flex-1 basis-full items-center gap-2 min-[720px]:basis-auto">
        <div className="relative min-w-0 flex-1">
          <input
            value={query}
            onChange={(event) => {
              const next = event.target.value;
              setQuery(next);
              setSuggestions(searchListedCompanies(next, 6));
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                void follow();
              }
              if (event.key === "Escape") setSuggestions([]);
            }}
            maxLength={80}
            placeholder={ar.tickchartSymbolPlaceholder}
            className="min-h-11 w-full min-w-0 overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900 px-3 text-sm text-zinc-100 outline-none ring-sky-500/40 placeholder:text-zinc-500 focus:ring-2"
            aria-label={ar.tickchartSymbolPlaceholder}
            autoComplete="off"
          />
          {suggestions.length ? (
            <ul className="absolute z-20 mt-1 w-full overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950 py-1 shadow-lg">
              {suggestions.map((item) => (
                <li key={item.symbol}>
                  <button
                    type="button"
                    onClick={() => void follow(item)}
                    className="flex w-full items-center justify-between gap-3 px-3 py-2 text-start text-sm text-zinc-200 hover:bg-sky-500/15"
                  >
                    <span className="min-w-0 break-words">{item.name}</span>
                    <span className="shrink-0 font-mono text-xs text-zinc-500" dir="ltr">
                      {item.symbol}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
        <button
          type="button"
          onClick={() => void follow()}
          disabled={busy !== null || !query.trim()}
          className="min-h-11 shrink-0 rounded-xl bg-sky-600 px-4 text-sm font-semibold text-white transition hover:bg-sky-500 disabled:opacity-50"
        >
          {busy === "follow" ? ar.tickchartFollowing : ar.tickchartFollow}
        </button>
      </div>
      <TickChartSyncNotes />
    </div>
  );
}

function TickChartSyncNotes() {
  const { message, rankNote } = useTickChartSyncModel();
  if (!message && !rankNote) return null;
  return (
    <div className="flex min-w-0 max-w-full basis-full items-center justify-center gap-2 min-[720px]:basis-auto min-[720px]:justify-start">
      {message ? (
        <p className="min-w-0 max-w-full text-center text-xs leading-snug text-zinc-400 min-[720px]:truncate">{message}</p>
      ) : null}
      {rankNote ? (
        rankNote.grade ? (
          <GradeBadge grade={rankNote.grade} />
        ) : (
          <span className="shrink-0 text-[10px] text-zinc-600">{ar.followStrengthMissing}</span>
        )
      ) : null}
    </div>
  );
}

export function TickChartSyncChip({
  onFollow,
  showStream = true,
  showSearch = true,
  showSession = true,
  showStamp = true,
}: {
  onFollow?: (company: { symbol: string; name: string }) => void;
  showStream?: boolean;
  showSearch?: boolean;
  showSession?: boolean;
  showStamp?: boolean;
}) {
  if (!showStream && !showSearch && !showSession && !showStamp) return null;
  return (
    <TickChartSyncProvider onFollow={onFollow} showSearch={showSearch}>
      <div className="flex w-full flex-col gap-3">
        <TickChartSyncStatus showStream={showStream} showSession={showSession} showStamp={showStamp} />
        {showSearch ? <TickChartSyncSearch /> : null}
      </div>
    </TickChartSyncProvider>
  );
}

export default TickChartSyncChip;

function formatSyncTime(value: string | null | undefined): string {
  if (!value) return ar.tickchartLastSyncNever;
  const stamp = new Date(value);
  if (Number.isNaN(stamp.getTime())) return ar.tickchartLastSyncNever;
  return stamp.toLocaleString("ar-SA", {
    timeZone: "Asia/Riyadh",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    day: "numeric",
    month: "short",
    hour12: true,
    numberingSystem: "latn",
  });
}
