"use client";

import { useEffect } from "react";

import { requestTickerChartAutoStart } from "@/lib/tickerchartAutoStart";

/** Opens TickerChart Net as soon as Rizg is entered, including the login screen. */
export function TickerChartAutoStart() {
  useEffect(() => {
    requestTickerChartAutoStart(true);
    const onVisible = () => {
      if (document.visibilityState === "visible") requestTickerChartAutoStart();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);
  return null;
}
