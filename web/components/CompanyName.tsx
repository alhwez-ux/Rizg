"use client";

import { LossFlag } from "@/components/LossFlag";
import { displayCompanyTitle } from "@/lib/listedCompanies";

export function CompanyName({
  symbol,
  name,
  align = "center",
  changePct,
  pnl,
}: {
  symbol: string;
  name?: string | null;
  align?: "center" | "start";
  changePct?: number | null;
  pnl?: number | null;
}) {
  const title = displayCompanyTitle(symbol, name || "");
  return (
    <span className={`inline-flex min-w-0 flex-wrap items-center gap-2 ${align === "start" ? "justify-start" : "justify-center"}`}>
      {title ? (
        <span className="inline-flex items-center font-bold text-zinc-50">
          {title}
          <LossFlag symbol={symbol} changePct={changePct} pnl={pnl} />
        </span>
      ) : null}
      <span className="font-mono text-xs font-normal text-zinc-400" dir="ltr">
        {symbol}
      </span>
    </span>
  );
}
