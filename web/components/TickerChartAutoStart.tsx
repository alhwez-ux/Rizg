"use client";

import { useEffect } from "react";

import { requestTickerChartAutoStart } from "@/lib/tickerchartAutoStart";

/** Opens TickerChart Net as soon as Rizg is entered, including the login screen. */
export function TickerChartAutoStart() {
  useEffect(() => {
    requestTickerChartAutoStart(true);
    const retry = () => requestTickerChartAutoStart(true);
    const onVisible = () => {
      if (document.visibilityState === "visible") requestTickerChartAutoStart();
    };
    window.addEventListener("pointerdown", retry, true);
    window.addEventListener("keydown", retry, true);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("pointerdown", retry, true);
      window.removeEventListener("keydown", retry, true);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
  return null;
}
