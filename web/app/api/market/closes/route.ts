import { NextResponse } from "next/server";

import { readLiveFeed } from "@/lib/liveFeedStore";

export const dynamic = "force-dynamic";

type CloseQuote = {
  symbol: string;
  close: number;
  previous_close: number | null;
  change_percent: number;
  volume: number;
  value_traded: number;
  open: number | null;
  high: number | null;
  low: number | null;
  volume_ratio: number | null;
  as_of: string;
};

export async function GET() {
  const live = await readLiveFeed();
  const asOf = live?.receivedAt ? live.receivedAt.slice(0, 10) : null;
  const data: CloseQuote[] = [];
  for (const row of live?.stocks ?? []) {
    if (!(row.price > 0)) continue;
    const prev =
      row.changePct != null && Number.isFinite(row.changePct) && row.changePct > -100
        ? row.price / (1 + row.changePct / 100)
        : row.change != null
          ? row.price - row.change
          : null;
    data.push({
      symbol: row.symbol,
      close: row.price,
      previous_close: prev != null && prev > 0 ? Number(prev.toFixed(4)) : null,
      change_percent: row.changePct ?? 0,
      volume: Math.round(row.volume ?? 0),
      value_traded: Math.round(row.turnover ?? 0),
      open: row.open,
      high: row.high,
      low: row.low,
      volume_ratio: null,
      as_of: (row.sessionDate || asOf || "").slice(0, 10),
    });
  }
  return NextResponse.json(
    {
      success: data.length > 0,
      as_of: asOf,
      source: "TickChart",
      data,
    },
    { status: data.length ? 200 : 503, headers: { "Cache-Control": "private, no-store" } },
  );
}
