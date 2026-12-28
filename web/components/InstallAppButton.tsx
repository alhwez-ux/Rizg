"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";

import { ar } from "@/lib/ar";

type InstallPrompt = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

function isStandalone(): boolean {
  if (typeof window === "undefined") return false;
  const navigatorWithStandalone = window.navigator as Navigator & { standalone?: boolean };
  return window.matchMedia("(display-mode: standalone)").matches || navigatorWithStandalone.standalone === true;
}

function isIosSafari(): boolean {
  if (typeof window === "undefined") return false;
  const ua = window.navigator.userAgent;
  const iOS = /iPad|iPhone|iPod/.test(ua) || (window.navigator.platform === "MacIntel" && window.navigator.maxTouchPoints > 1);
  const webkit = /WebKit/.test(ua);
  const other = /CriOS|FxiOS|EdgiOS|OPiOS/.test(ua);
  return iOS && webkit && !other;
}

export function InstallAppButton({ compact = false }: { compact?: boolean } = {}) {
  const pathname = usePathname();
  const [prompt, setPrompt] = useState<InstallPrompt | null>(null);
  const [installed, setInstalled] = useState(false);
  const [showHint, setShowHint] = useState(false);
  const [iosHint, setIosHint] = useState(false);

  useEffect(() => {
    setInstalled(isStandalone());
    setIosHint(isIosSafari());
    if (pathname === "/login") return;
    if ("serviceWorker" in navigator) {
      void navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => undefined);
    }
    const onPrompt = (event: Event) => {
      event.preventDefault();
      setPrompt(event as InstallPrompt);
    };
    const onInstalled = () => {
      setInstalled(true);
      setPrompt(null);
      setShowHint(false);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, [pathname]);

  if (installed) return null;

  const onClick = async () => {
    if (!prompt) {
      setShowHint(true);
      return;
    }
    await prompt.prompt();
    const choice = await prompt.userChoice;
    setPrompt(null);
    if (choice.outcome === "accepted") setInstalled(true);
  };

  const hint = iosHint ? ar.installIosHint : ar.installHint;

  return (
    <div className={compact ? "relative flex" : "flex flex-col items-center"}>
      <button
        type="button"
        onClick={() => void onClick()}
        aria-label={ar.installApp}
        title={ar.installApp}
        className={
          compact
            ? "inline-flex h-11 min-h-11 w-11 min-w-11 shrink-0 items-center justify-center rounded-full border border-zinc-700 bg-zinc-950 text-zinc-200 transition hover:border-emerald-400 hover:text-emerald-200"
            : "inline-flex h-11 min-h-11 items-center gap-2 rounded-full border border-zinc-700 bg-zinc-950/70 px-3 text-xs font-semibold text-zinc-200 transition hover:border-emerald-400 hover:text-emerald-200"
        }
      >
        <InstallIcon />
        <span className={compact ? "sr-only" : ""}>{ar.installApp}</span>
      </button>
      {showHint ? (
        <p
          className={
            compact
              ? "fixed start-3 top-[max(4rem,calc(env(safe-area-inset-top)+3.5rem))] z-40 max-w-xs rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-start text-[11px] leading-relaxed text-zinc-400"
              : "mt-2 max-w-xs text-start text-[11px] leading-relaxed text-zinc-400"
          }
        >
          {hint}
        </p>
      ) : null}
    </div>
  );
}

function InstallIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" aria-hidden>
      <path d="M12 4v10" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <path d="M8.5 10.5 12 14l3.5-3.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M5 18.5h14" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}
