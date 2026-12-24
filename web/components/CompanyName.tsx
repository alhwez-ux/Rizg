"use client";

import { useLosingName } from "@/hooks/useLosingName";
import { displayCompanyTitle } from "@/lib/listedCompanies";
import { nameTone } from "@/lib/lossTone";

export function CompanyName({
  symbol,
  name,
  align = "center",
  changePct,
  pnl,
  live = true,
}: {
  symbol: string;
  name?: string | null;
  align?: "center" | "start";
  changePct?: number | null;
  pnl?: number | null;
  live?: boolean;
}) {
  const title = displayCompanyTitle(symbol, name || "");
  const losing = useLosingName(symbol, [changePct, pnl], live);
  return (
    <span className={`inline-flex min-w-0 flex-wrap items-center gap-2 ${align === "start" ? "justify-start" : "justify-center"}`}>
      {title ? <span data-losing={losing ? "yes" : undefined} className={`font-bold ${nameTone(losing)}`}>{title}</span> : null}
      <span className="font-mono text-xs font-normal text-zinc-400" dir="ltr">
        {symbol}
      </span>
    </span>
  );
}
