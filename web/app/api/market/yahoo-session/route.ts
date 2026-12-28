import { NextResponse } from "next/server";

import { fetchYahooSessionQuotes } from "@/lib/yahooLast";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const symbols = (url.searchParams.get("symbols") ?? "")
    .split(",")
    .map((symbol) => symbol.trim().toUpperCase())
    .filter((symbol) => /^\d{4}$/.test(symbol))
    .slice(0, 40);
  if (symbols.length === 0) {
    return NextResponse.json({ success: true, source: "YF", data: [] }, { headers: { "Cache-Control": "private, no-store" } });
  }
  try {
    const data = await fetchYahooSessionQuotes(symbols);
    return NextResponse.json(
      { success: data.length > 0, source: "YF", data },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch {
    return NextResponse.json(
      { success: false, source: "YF", data: [] },
      { status: 502, headers: { "Cache-Control": "private, no-store" } },
    );
  }
}
