import { NextResponse } from "next/server";

import { turnoverFromMarketSummary } from "@/lib/marketLiquidity";

export const dynamic = "force-dynamic";

const SUMMARY = "https://api.sahmk.sa/api/v1/market/summary/?index=TASI";
const CACHE_MS = 15 * 60 * 1000;
let cached: { at: number; value: number } | null = null;

export async function GET(request: Request) {
  const manual = new URL(request.url).searchParams.get("manual") === "1";
  if (!process.env.VERCEL && !manual) {
    try {
      const local = await fetch("http://127.0.0.1:4000/ingest", { cache: "no-store" });
      if (local.ok) {
        const body = (await local.json()) as { tasi?: { turnover?: number | null; liquidity?: number | null } };
        const value = Number(body?.tasi?.turnover ?? body?.tasi?.liquidity);
        if (Number.isFinite(value) && value > 1000) {
          cached = { at: Date.now(), value };
          return NextResponse.json({ session_turnover: value, source: "local-bridge" });
        }
      }
    } catch {
      /* local ingest is optional until the open window publishes */
    }
    return NextResponse.json({ session_turnover: cached?.value ?? null, source: "local-bridge" });
  }
  const now = Date.now();
  if (cached && now - cached.at < CACHE_MS) {
    return NextResponse.json({ session_turnover: cached.value });
  }
  const key = (process.env.SAHMK_API_KEY || process.env.SAHM_API_KEY || "").trim();
  if (!key) {
    return NextResponse.json({ session_turnover: cached?.value ?? null });
  }
  try {
    const response = await fetch(SUMMARY, {
      cache: "no-store",
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${key}`,
        "X-API-Key": key,
      },
    });
    if (!response.ok) {
      return NextResponse.json({ session_turnover: cached?.value ?? null });
    }
    const value = turnoverFromMarketSummary(await response.json());
    if (value == null) {
      return NextResponse.json({ session_turnover: cached?.value ?? null });
    }
    cached = { at: now, value };
    return NextResponse.json({ session_turnover: value });
  } catch {
    return NextResponse.json({ session_turnover: cached?.value ?? null });
  }
}
