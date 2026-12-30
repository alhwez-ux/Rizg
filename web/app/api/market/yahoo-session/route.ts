import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(
    { success: true, source: "tickerchart-web", data: [] },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
