import { NextResponse } from "next/server";

import { serveDividends } from "@/lib/dividendsPipeline";

export const dynamic = "force-dynamic";
export const revalidate = 900;

export async function GET(request: Request) {
  const url = new URL(request.url);
  const pureOnly = url.searchParams.get("pure_only") === "true";
  try {
    const payload = await serveDividends(pureOnly);
    return NextResponse.json(payload, {
      headers: {
        "Cache-Control": "private, max-age=60, stale-while-revalidate=840",
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "dividends_refresh_failed";
    return NextResponse.json(
      { success: false, message, count: 0, as_of: "", updated_at: "", timezone: "Asia/Riyadh", hint: "", data: [] },
      { status: 502 },
    );
  }
}
