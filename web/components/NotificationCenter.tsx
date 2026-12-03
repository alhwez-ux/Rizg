"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { CompanyName } from "@/components/CompanyName";
import { ar } from "@/lib/ar";
import {
  alertCompanyTarget,
  alertMessageLine,
  collectLiveAlerts,
  pushSystemNotice,
  type MarketAlert,
  type NoticeType,
} from "@/lib/notifications";
import { useConnectionGuard } from "@/hooks/useConnectionGuard";
import { passesShariahFilter, type ShariahFilter } from "@/lib/shariah";

const TOAST_MS = 6000;

export default function NotificationCenter({
  shariahFilter = "all",
  onOpenSymbol,
  embedded = false,
}: {
  shariahFilter?: ShariahFilter;
  onOpenSymbol?: (company: { symbol: string; name: string }) => void;
  embedded?: boolean;
}) {
  const [notifications, setNotifications] = useState<MarketAlert[]>([]);
  const [isOpen, setIsOpen] = useState(false);
  const [latestToast, setLatestToast] = useState<MarketAlert | null>(null);
  const [mounted, setMounted] = useState(false);
  const root = useRef<HTMLDivElement | null>(null);
  const known = useRef<Set<string>>(new Set());
  const primed = useRef(false);
  const { isConnected } = useConnectionGuard();

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!isConnected) return;
    let alive = true;
    const load = async () => {
      const next = (await collectLiveAlerts()).filter((item) => passesShariahFilter(item.symbol, shariahFilter));
      if (!alive) return;
      if (!primed.current) {
        next.forEach((item) => known.current.add(item.id));
        setNotifications(next);
        primed.current = true;
        return;
      }
      const newcomers = next.filter((item) => !known.current.has(item.id));
      newcomers.forEach((item) => known.current.add(item.id));
      setNotifications(next);
      if (newcomers[0]) {
        setLatestToast(newcomers[0]);
        newcomers.forEach((item) => pushSystemNotice(item));
        window.setTimeout(() => setLatestToast((current) => (current?.id === newcomers[0].id ? null : current)), TOAST_MS);
      }
    };
    void load();
    const timer = window.setInterval(() => {
      void load();
    }, 2_000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [isConnected, shariahFilter]);

  const close = useCallback(() => setIsOpen(false), []);

  const openAlert = useCallback(
    (item: MarketAlert) => {
      const target = alertCompanyTarget(item);
      if (!target || !onOpenSymbol) return;
      onOpenSymbol(target);
      setIsOpen(false);
      setLatestToast((current) => (current?.id === item.id ? null : current));
    },
    [onOpenSymbol],
  );

  useEffect(() => {
    if (!isOpen) return;
    const onPointer = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) close();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("mousedown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [close, isOpen]);

  const clearAll = () => {
    setNotifications([]);
    setIsOpen(false);
    setLatestToast(null);
  };

  const chrome = (
    <div className={embedded ? "rizg-notify-anchor rizg-notify-embedded" : "rizg-notify-anchor"} dir="ltr" ref={root}>
      <button
        type="button"
        onClick={() => setIsOpen((open) => !open)}
        aria-expanded={isOpen}
        aria-haspopup="menu"
        title={ar.notifyBell}
        aria-label={ar.notifyBell}
        className="relative inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-zinc-800 bg-zinc-950 p-0 text-zinc-300 shadow-md transition-all hover:bg-zinc-800"
      >
        <span aria-hidden="true">🔔</span>
        {notifications.length > 0 ? (
          <span className="absolute -top-1 left-auto right-0 flex h-5 w-5 animate-pulse items-center justify-center rounded-full bg-rose-500 text-[10px] font-bold text-white">
            {notifications.length > 9 ? "9+" : notifications.length}
          </span>
        ) : null}
      </button>

      {isOpen ? (
        <div
          role="menu"
          dir="rtl"
          className="rizg-notify-panel animate-fadeIn rounded-2xl border border-zinc-800 bg-zinc-950 p-4 text-right shadow-2xl"
        >
          <div className="mb-3 flex items-center justify-between border-b border-zinc-800 pb-2">
            <h3 className="text-sm font-bold text-zinc-100">{ar.notifyTitle}</h3>
            <button type="button" onClick={clearAll} className="text-[11px] text-zinc-400 hover:text-sky-400">
              {ar.notifyClear}
            </button>
          </div>
          <div className="max-h-72 space-y-2.5 overflow-y-auto">
            {notifications.length === 0 ? (
              <p className="py-6 text-center text-xs text-zinc-500">{ar.notifyEmpty}</p>
            ) : (
              notifications.map((item) => (
                <AlertNotice key={item.id} item={item} onOpen={onOpenSymbol ? openAlert : undefined} />
              ))
            )}
          </div>
        </div>
      ) : null}
    </div>
  );

  return (
    <>
      {embedded || !mounted ? chrome : createPortal(chrome, document.body)}
      {mounted && latestToast
        ? createPortal(
            <div className="fixed bottom-6 left-6 right-auto z-[60] max-w-sm animate-bounce rounded-2xl border border-sky-500/40 bg-zinc-950 p-4 text-right shadow-2xl">
              <div className="flex items-start gap-3">
                <span className="text-xl" aria-hidden="true">
                  ⚡
                </span>
                <AlertNotice item={latestToast} onOpen={onOpenSymbol ? openAlert : undefined} toast />
                <button
                  type="button"
                  onClick={() => setLatestToast(null)}
                  className="text-xs text-zinc-400 hover:text-zinc-200"
                  aria-label="إغلاق"
                >
                  ✕
                </button>
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

function AlertNotice({
  item,
  onOpen,
  toast = false,
}: {
  item: MarketAlert;
  onOpen?: (item: MarketAlert) => void;
  toast?: boolean;
}) {
  const target = onOpen ? alertCompanyTarget(item) : null;
  const body = toast ? (
    <>
      <CompanyName symbol={item.symbol} name={item.name} align="start" />
      <p className={`mt-1 text-xs font-bold ${typeTone(item.type)}`}>{item.title}</p>
      <p dir="ltr" className="mt-1 text-right font-mono text-[11px] text-zinc-400">
        {item.time}
      </p>
      <p className="mt-1 text-xs leading-relaxed text-zinc-200">{alertMessageLine(item.time, item.message)}</p>
    </>
  ) : (
    <>
      <div className="flex items-start justify-between gap-2">
        <CompanyName symbol={item.symbol} name={item.name} align="start" />
        <span dir="ltr" className="shrink-0 whitespace-nowrap font-mono text-[11px] text-zinc-400">
          {item.time}
        </span>
      </div>
      <p className={`text-xs font-bold ${typeTone(item.type)}`}>{item.title}</p>
      <p className="text-xs leading-relaxed text-zinc-300">{alertMessageLine(item.time, item.message)}</p>
    </>
  );
  const idleClass = toast
    ? "min-w-0 flex-1"
    : "space-y-1 rounded-xl border border-zinc-800/80 bg-zinc-950/60 p-3";
  if (!target || !onOpen) {
    return <div className={idleClass}>{body}</div>;
  }
  return (
    <button
      type="button"
      role={toast ? undefined : "menuitem"}
      onClick={() => onOpen(item)}
      className={
        toast
          ? "min-w-0 flex-1 text-right"
          : "w-full space-y-1 rounded-xl border border-zinc-800/80 bg-zinc-950/60 p-3 text-right transition hover:border-sky-500/40 hover:bg-zinc-900/80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
      }
    >
      {body}
    </button>
  );
}

function typeTone(type: NoticeType): string {
  if (type === "success") return "text-emerald-400";
  if (type === "alert") return "text-amber-400";
  return "text-sky-400";
}
