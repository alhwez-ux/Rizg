import { NextResponse } from "next/server";

import { liveFeedIsFresh } from "@/lib/liveFeed";
import { readLiveFeed } from "@/lib/liveFeedStore";

export const dynamic = "force-dynamic";

export async function GET() {
  const live = await readLiveFeed();
  if (!live?.tasi?.price) {
    return NextResponse.json(
      {
        index: "TASI",
        value: null,
        change: null,
        changePercent: null,
        marketTime: null,
        cached: false,
        fetchedAt: new Date().toISOString(),
        feed: "tickerchart-web",
      },
      { status: 503, headers: { "Cache-Control": "private, no-store" } },
    );
  }
  const fresh = liveFeedIsFresh(live);
  return NextResponse.json(
    {
      index: "TASI",
      value: live.tasi.price,
      change: live.tasi.change,
      changePercent: live.tasi.changePct,
      marketTime: live.tasi.timestamp || live.receivedAt,
      cached: !fresh,
      fetchedAt: live.receivedAt,
      feed: "tickerchart-web",
      liquidity: live.tasi.turnover ?? live.tasi.liquidity,
      turnover: live.tasi.turnover ?? live.tasi.liquidity,
      volume: live.tasi.volume,
      trades: live.tasi.trades,
      advances: live.tasi.advances,
      declines: live.tasi.declines,
      unchanged: live.tasi.unchanged,
      marketFlowPct: live.tasi.marketFlowPct,
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
