"use client";

import { useEffect, useState } from "react";

import { ar } from "@/lib/ar";
import {
  clearInvestmentOverride,
  draftFromOverride,
  readInvestmentOverride,
  saveInvestmentOverride,
  type InvestmentOverrideDraft,
} from "@/lib/investmentOverrides";
import {
  formatInvestmentCoverage,
  formatInvestmentNumber,
  INVESTMENT_MANUAL,
  INVESTMENT_MISSING,
  type InvestmentRadarRow,
} from "@/lib/investmentRadar";

export function InvestmentValueModal({
  row,
  onClose,
}: {
  row: InvestmentRadarRow | null;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<InvestmentOverrideDraft>(draftFromOverride(null));

  useEffect(() => {
    if (!row) return;
    setDraft(draftFromOverride(readInvestmentOverride(row.symbol)));
  }, [row]);

  useEffect(() => {
    if (!row) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, row]);

  if (!row) return null;

  const setField = (key: keyof InvestmentOverrideDraft, value: string) => {
    setDraft((current) => ({ ...current, [key]: value }));
  };

  return (
    <div data-invest-modal className="fixed inset-0 z-50 flex items-end justify-center p-3 sm:items-center" role="dialog" aria-modal="true" aria-labelledby="invest-modal-title">
      <button type="button" className="invest-modal-backdrop absolute inset-0" aria-label={ar.investClose} onClick={onClose} />
      <div className="invest-modal-panel relative z-10 w-full max-w-lg rounded-2xl border p-4 text-start shadow-glow sm:p-5">
        <div className="mb-3 flex items-start justify-between gap-3">
          <div>
            <h3 id="invest-modal-title" className="text-base font-bold">
              {row.name} · {row.symbol}
            </h3>
            <p className="mt-1 text-xs">
              {ar.investValueStatus}: {row.valueStatus}
              {row.manual ? ` · ${INVESTMENT_MANUAL}` : ""}
            </p>
          </div>
          <button type="button" className="invest-modal-close rounded-full border px-3 py-1 text-xs font-bold" onClick={onClose}>
            {ar.investClose}
          </button>
        </div>
        <dl className="mb-3 grid grid-cols-2 gap-2 text-xs">
          <div>
            <dt>{ar.investColYield}</dt>
            <dd className="font-mono tabular-nums" dir="ltr">
              {formatInvestmentNumber(row.currentYieldPct)}
            </dd>
          </div>
          <div>
            <dt>{ar.investColGrowth}</dt>
            <dd className="font-mono tabular-nums" dir="ltr">
              {formatInvestmentNumber(row.dividendGrowthPct)}
            </dd>
          </div>
          <div>
            <dt>{ar.investColCoverage}</dt>
            <dd className="font-mono tabular-nums" dir="ltr">
              {formatInvestmentCoverage(row.fcfCoverage)}
            </dd>
          </div>
          <div>
            <dt>{ar.investPayout}</dt>
            <dd className="font-mono tabular-nums" dir="ltr">
              {formatInvestmentNumber(row.payoutRatioPct)}
            </dd>
          </div>
        </dl>
        {row.payoutWarning ? <p className="invest-warn mb-3 rounded-xl border px-3 py-2 text-xs font-bold">{ar.investPayoutWarn}</p> : null}
        {row.gate ? <p className="invest-gate mb-3 text-xs font-bold">{row.gate}</p> : null}
        {row.sourceNote || row.asOf ? (
          <p className="mb-3 text-xs">
            {row.sourceNote || INVESTMENT_MISSING}
            {row.asOf ? ` · ${row.asOf}` : ""}
          </p>
        ) : null}
        <form
          className="space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            saveInvestmentOverride(row.symbol, draft);
            onClose();
          }}
        >
          <p className="text-xs font-bold">{ar.investManualTitle}</p>
          <div className="grid grid-cols-2 gap-2">
            <Field label={ar.investColYield} value={draft.currentYieldPct} onChange={(value) => setField("currentYieldPct", value)} />
            <Field label={ar.investDividendShare} value={draft.dividendPerShare} onChange={(value) => setField("dividendPerShare", value)} />
            <Field label={ar.investColGrowth} value={draft.dividendGrowthPct} onChange={(value) => setField("dividendGrowthPct", value)} />
            <Field label={ar.investPayout} value={draft.payoutRatioPct} onChange={(value) => setField("payoutRatioPct", value)} />
            <Field label={ar.investFcf} value={draft.fcf} onChange={(value) => setField("fcf", value)} />
            <Field label={ar.investCashDividends} value={draft.cashDividends} onChange={(value) => setField("cashDividends", value)} />
          </div>
          <label className="block text-xs">
            {ar.investSourceNote}
            <input
              data-invest-input
              value={draft.sourceNote}
              onChange={(event) => setField("sourceNote", event.target.value)}
              placeholder={ar.investSourcePlaceholder}
              className="mt-1 min-h-10 w-full rounded-xl border px-3 text-sm outline-none"
            />
          </label>
          <label className="block text-xs">
            {ar.investAsOf}
            <input
              data-invest-input
              value={draft.asOf}
              onChange={(event) => setField("asOf", event.target.value)}
              placeholder="2026-12-30"
              className="mt-1 min-h-10 w-full rounded-xl border px-3 text-sm outline-none"
              dir="ltr"
            />
          </label>
          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            {row.manual ? (
              <button
                type="button"
                className="rounded-full border px-3 py-1.5 text-xs font-bold"
                onClick={() => {
                  clearInvestmentOverride(row.symbol);
                  onClose();
                }}
              >
                {ar.investClearManual}
              </button>
            ) : null}
            <button type="submit" className="rounded-full border border-emerald-400/50 bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white">
              {ar.investSaveManual}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function Field({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className="block text-xs">
      {label}
      <input
        data-invest-input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        inputMode="decimal"
        className="mt-1 min-h-10 w-full rounded-xl border px-3 font-mono text-sm tabular-nums outline-none"
        dir="ltr"
      />
    </label>
  );
}
