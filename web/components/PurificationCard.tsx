"use client";

import { useMemo, useState } from "react";

import { PureCrescent } from "@/components/PureCrescent";
import { ar } from "@/lib/ar";
import { shortCompanyName } from "@/lib/shortCompanyName";
import type { ListedCompany } from "@/lib/listedCompanies";
import {
  calculatePurification,
  dividendBase,
  holdingDaysPurification,
  purificationPercentFor,
  readAmount,
  searchPurificationCompanies,
} from "@/lib/purification";
import { osaimiLastUpdated } from "@/lib/osaimiShariah";
import type { ShariahFilter } from "@/lib/shariah";

function money(value: number | null): string {
  if (value == null) return "—";
  return value.toLocaleString("ar-SA", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    numberingSystem: "latn",
  });
}

const fieldClass =
  "min-h-11 w-full min-w-0 rounded-xl border border-zinc-800 bg-zinc-900 px-3 text-center text-sm text-zinc-100 outline-none ring-cyan-500/40 placeholder:text-zinc-500 focus:ring-2";

export function PurificationCard({ shariahFilter }: { shariahFilter: ShariahFilter }) {
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<ListedCompany | null>(null);
  const [suggestions, setSuggestions] = useState<ListedCompany[]>([]);
  const [percent, setPercent] = useState("");
  const [dividendMode, setDividendMode] = useState<"shares" | "total">("shares");
  const [shares, setShares] = useState("");
  const [perShare, setPerShare] = useState("");
  const [dividendTotal, setDividendTotal] = useState("");
  const [profit, setProfit] = useState("");
  const [useDays, setUseDays] = useState(false);
  const [days, setDays] = useState("");
  const [sharePurification, setSharePurification] = useState("");

  const heldDays = readAmount(days);
  const shareDue = holdingDaysPurification(readAmount(shares), readAmount(sharePurification), heldDays);

  const result = useMemo(() => {
    const base = dividendBase(
      readAmount(shares),
      readAmount(perShare),
      readAmount(dividendTotal),
      dividendMode,
    );
    return calculatePurification({
      dividendBase: base,
      profitBase: readAmount(profit),
      percent: readAmount(percent),
      holdingDays: useDays ? readAmount(days) : null,
      prorate: useDays,
    });
  }, [days, dividendMode, dividendTotal, perShare, percent, profit, shares, useDays]);

  const choose = (item: ListedCompany) => {
    setPicked(item);
    setQuery(`${shortCompanyName(item.name)} ${item.symbol}`);
    setSuggestions([]);
    const rate = purificationPercentFor(item.symbol);
    if (rate != null) setPercent(String(rate));
  };

  const reset = () => {
    setQuery("");
    setPicked(null);
    setSuggestions([]);
    setPercent("");
    setDividendMode("shares");
    setShares("");
    setPerShare("");
    setDividendTotal("");
    setProfit("");
    setUseDays(false);
    setDays("");
    setSharePurification("");
  };

  return (
    <section data-purify-card className="mx-auto w-full min-w-0 max-w-3xl overflow-x-hidden rounded-2xl border border-cyan-500/25 bg-tape-panel/90 p-5 text-center text-zinc-100 shadow-glow sm:p-6">
      <div className="mb-5 border-b border-zinc-800 pb-4">
        <h2 className="text-xl font-bold text-zinc-50">{ar.purifyTitle}</h2>
        <p className="mt-1 text-xs leading-6 text-zinc-400">{ar.purifyHint}</p>
        <p data-compliance-badge className="mt-1 text-[11px] leading-5 text-zinc-500">
          {ar.shariahReferenceScholar} · {ar.shariahReferenceUpdated}{" "}
          <span dir="ltr">{osaimiLastUpdated()}</span>
          {" — "}
          {ar.shariahReferenceDisclaimer}
        </p>
      </div>

      <div className="grid gap-4">
        <div className="relative">
          <label className="mb-1 block text-[11px] text-zinc-500">{ar.purifySymbol}</label>
          <input
            value={query}
            onChange={(event) => {
              const next = event.target.value;
              setQuery(next);
              setPicked(null);
              setSuggestions(searchPurificationCompanies(next, shariahFilter, 6));
            }}
            autoComplete="off"
            className={fieldClass}
          />
          {suggestions.length ? (
            <ul className="absolute z-20 mt-1 max-h-52 w-full overflow-auto rounded-xl border border-zinc-800 bg-zinc-950 py-1 text-start shadow-lg">
              {suggestions.map((item) => (
                <li key={item.symbol}>
                  <button
                    type="button"
                    onClick={() => choose(item)}
                    className="flex w-full items-center justify-between gap-3 px-3 py-2 text-sm text-zinc-200 hover:bg-cyan-500/15"
                  >
                    <span className="inline-flex min-w-0 items-center truncate">
                      {shortCompanyName(item.name)}
                      <PureCrescent symbol={item.symbol} />
                    </span>
                    <span className="shrink-0 font-mono text-xs text-zinc-500" dir="ltr">
                      {item.symbol}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>

        <div>
          <label className="mb-1 block text-[11px] text-zinc-500">{ar.purifyRate}</label>
          <input value={percent} onChange={(event) => setPercent(event.target.value)} inputMode="decimal" className={fieldClass} dir="ltr" />
        </div>

        <fieldset className="rounded-2xl border border-zinc-800 p-4">
          <legend className="px-2 text-sm font-bold text-zinc-100">{ar.purifyDividend}</legend>
          <div className="mb-3 flex flex-wrap justify-center gap-2">
            <ModeButton active={dividendMode === "shares"} onClick={() => setDividendMode("shares")} label={ar.purifyByShares} />
            <ModeButton active={dividendMode === "total"} onClick={() => setDividendMode("total")} label={ar.purifyByTotal} />
          </div>
          {dividendMode === "shares" ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={ar.purifyShares} value={shares} onChange={setShares} />
              <Field label={ar.purifyPerShare} value={perShare} onChange={setPerShare} />
            </div>
          ) : (
            <Field label={ar.purifyDividendTotal} value={dividendTotal} onChange={setDividendTotal} />
          )}
        </fieldset>

        <fieldset className="rounded-2xl border border-zinc-800 p-4">
          <legend className="px-2 text-sm font-bold text-zinc-100">{ar.purifyHolding}</legend>
          <Field label={ar.purifyProfit} value={profit} onChange={setProfit} />
          <label className="mt-3 flex items-center justify-center gap-2 text-sm text-zinc-300">
            <input type="checkbox" checked={useDays} onChange={(event) => setUseDays(event.target.checked)} />
            {ar.purifyDaysToggle}
          </label>
        </fieldset>

        <fieldset className="min-w-0 rounded-2xl border border-zinc-800 p-4">
          <legend className="px-2 text-sm font-bold text-zinc-100">{ar.purifyHoldingDays}</legend>
          {dividendMode !== "shares" ? (
            <div className="mb-3">
              <Field label={ar.purifyShares} value={shares} onChange={setShares} />
            </div>
          ) : null}
          <div className="grid min-w-0 gap-3 sm:grid-cols-2">
            <Field label={ar.purifyShareAmount} value={sharePurification} onChange={setSharePurification} />
            <label className="block min-w-0">
              <span className="mb-1 block text-[11px] text-zinc-500">{ar.purifyHoldingDays}</span>
              <div className="flex min-w-0 items-stretch gap-2">
                <input
                  value={days}
                  onChange={(event) => setDays(event.target.value)}
                  inputMode="numeric"
                  className={`${fieldClass} min-w-0 flex-1`}
                  dir="ltr"
                />
                <button
                  type="button"
                  data-purify-full-year
                  aria-pressed={heldDays === 365}
                  onClick={() => setDays("365")}
                  className={`shrink-0 rounded-xl border px-3 py-1 text-center leading-tight ${
                    heldDays === 365
                      ? "border-cyan-300/50 bg-cyan-400/20 text-cyan-50"
                      : "border-zinc-700 text-zinc-200 hover:bg-zinc-800"
                  }`}
                >
                  <span className="block font-mono text-sm font-black" dir="ltr">
                    {ar.purifyFullYear}
                  </span>
                  <span className="block text-[10px] font-bold">{ar.purifyFullYearCaption}</span>
                </button>
              </div>
            </label>
          </div>
          <p className="mt-3 text-sm text-zinc-200">
            {ar.purifyShareDue}
            <span className="ms-2 font-mono font-black text-emerald-200" dir="ltr">
              {money(shareDue)}
            </span>
          </p>
        </fieldset>
      </div>

      <div className="mt-5 rounded-2xl border border-emerald-400/30 bg-emerald-400/10 p-4">
        <p className="text-sm text-emerald-100">{ar.purifyTotal}</p>
        <p className="mt-1 font-mono text-3xl font-black text-emerald-200" dir="ltr">
          {money(result.total ?? shareDue)}
        </p>
        <div className="mt-3 grid gap-1 text-sm text-zinc-200">
          <Line label={ar.purifyDividendLine} value={result.dividendDue} />
          <Line label={ar.purifyProfitLine} value={result.profitDue} />
          <Line label={ar.purifyShareDue} value={shareDue} />
        </div>
        {result.total == null && shareDue == null ? <p className="mt-2 text-xs text-zinc-400">{ar.purifyEmpty}</p> : null}
        {picked ? (
          <p className="mt-2 inline-flex items-center text-xs text-zinc-400">
            {shortCompanyName(picked.name)}
            <PureCrescent symbol={picked.symbol} />
          </p>
        ) : null}
      </div>

      <button
        type="button"
        onClick={reset}
        className="mt-4 rounded-full border border-zinc-700 px-4 py-2 text-sm font-bold text-zinc-200 hover:bg-zinc-800"
      >
        {ar.purifyReset}
      </button>
    </section>
  );
}

function Field({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1 block text-[11px] text-zinc-500">{label}</span>
      <input value={value} onChange={(event) => onChange(event.target.value)} inputMode="decimal" className={fieldClass} dir="ltr" />
    </label>
  );
}

function ModeButton({ active, onClick, label }: { active: boolean; onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-full border px-3 py-1.5 text-xs font-bold ${
        active ? "border-cyan-300/50 bg-cyan-400/20 text-cyan-50" : "border-zinc-700 text-zinc-300 hover:bg-zinc-800"
      }`}
    >
      {label}
    </button>
  );
}

function Line({ label, value }: { label: string; value: number | null }) {
  return (
    <p className="flex items-center justify-between gap-3">
      <span>{label}</span>
      <span className="font-mono" dir="ltr">
        {money(value)}
      </span>
    </p>
  );
}
