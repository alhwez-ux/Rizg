import { NextResponse } from "next/server";

import { activeSessionDate } from "@/lib/liquidityGuard";
import { forecastFromHistory, forecastIsPopulated } from "@/lib/tasiForecast";
import { loadTasiHistoryServer, liveTasiValue } from "@/lib/tasiHistoryServer";

export const dynamic = "force-dynamic";

let lastGood: { at: number; payload: Record<string, unknown> } | null = null;

export async function GET() {
  try {
    const history = await loadTasiHistoryServer();
    const live = await liveTasiValue();
    const forecast = forecastFromHistory(history.bars, live);
    const sessionDate = activeSessionDate();
    const payload = {
      success: forecastIsPopulated(forecast),
      ...forecast,
      source: history.source,
      sessionDate,
      lastDate: history.lastDate,
      cached: false,
    };
    if (forecastIsPopulated(forecast)) lastGood = { at: Date.now(), payload };
    if (forecastIsPopulated(forecast)) return NextResponse.json(payload);
    if (lastGood) return NextResponse.json({ ...lastGood.payload, cached: true, source: "cache" });
    return NextResponse.json(payload);
  } catch {
    if (lastGood) return NextResponse.json({ ...lastGood.payload, cached: true, source: "cache" });
    return NextResponse.json({ success: false, coverage: "none", last: null }, { status: 502 });
  }
}
