"use client";

import { useEffect, useState, type FormEvent } from "react";

import { addCatalogueCompany, type CatalogueAddStatus } from "@/lib/catalogueAdditions";
import { ar } from "@/lib/ar";

const CLASSES: Array<{ id: CatalogueAddStatus; label: string }> = [
  { id: "PURE", label: ar.catalogueClassPure },
  { id: "PERMISSIBLE", label: ar.catalogueClassPermissible },
  { id: "MIXED", label: ar.catalogueClassMixed },
];

export function CatalogueAddButton({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      data-catalogue-add
      aria-expanded={open}
      onClick={onToggle}
      className="inline-flex h-7 shrink-0 items-center whitespace-nowrap rounded-full border border-emerald-400/70 bg-emerald-500/15 px-2 text-[11px] font-bold text-emerald-50"
    >
      {ar.catalogueAdd}
    </button>
  );
}

export function CatalogueAddForm({
  open,
  onClose,
  onAdded,
}: {
  open: boolean;
  onClose: () => void;
  onAdded?: () => void;
}) {
  const [name, setName] = useState("");
  const [symbol, setSymbol] = useState("");
  const [status, setStatus] = useState<CatalogueAddStatus>("PURE");
  const [notice, setNotice] = useState("");
  const [failed, setFailed] = useState(false);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const result = addCatalogueCompany({ name, symbol, status });
    if (!result.ok) {
      setFailed(true);
      setNotice(ar.catalogueAddRejected);
      return;
    }
    setFailed(false);
    setNotice(result.classificationSaved ? ar.catalogueAddSaved : ar.catalogueAddClassKept);
    setName("");
    setSymbol("");
    onClose();
    onAdded?.();
  };

  useEffect(() => {
    if (open) setNotice("");
  }, [open]);

  if (!open && !notice) return null;

  return (
    <form onSubmit={submit} className="mb-3 flex w-full min-w-0 max-w-full flex-col items-center gap-2 overflow-hidden">
      {open ? (
        <div className="grid w-full min-w-0 max-w-xl grid-cols-1 gap-2 sm:grid-cols-2">
          <label className="flex min-w-0 flex-col gap-1 text-[11px] font-bold text-zinc-300">
            {ar.catalogueAddName}
            <input
              required
              value={name}
              onChange={(event) => setName(event.target.value)}
              className="w-full min-w-0 rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-center text-sm font-semibold text-zinc-50 outline-none focus:border-sky-400"
            />
          </label>
          <label className="flex min-w-0 flex-col gap-1 text-[11px] font-bold text-zinc-300">
            {ar.catalogueAddSymbol}
            <input
              required
              inputMode="numeric"
              maxLength={4}
              dir="ltr"
              value={symbol}
              onChange={(event) => setSymbol(event.target.value)}
              className="w-full min-w-0 rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-center font-mono text-sm font-semibold text-zinc-50 outline-none focus:border-sky-400"
            />
          </label>
          <fieldset className="flex min-w-0 flex-wrap items-center justify-center gap-1.5 sm:col-span-2">
            <legend className="w-full text-center text-[11px] font-bold text-zinc-300">{ar.catalogueAddClass}</legend>
            {CLASSES.map((item) => (
              <button
                key={item.id}
                type="button"
                data-catalogue-class={item.id}
                aria-pressed={status === item.id}
                onClick={() => setStatus(item.id)}
                className={`rounded-full border px-2.5 py-1 text-[12px] font-bold ${
                  status === item.id ? "border-sky-300 bg-sky-600 text-white" : "border-zinc-700 bg-zinc-900 text-zinc-200"
                }`}
              >
                {item.label}
              </button>
            ))}
          </fieldset>
          <button
            type="submit"
            className="rounded-full border border-sky-300 bg-sky-600 px-3 py-1.5 text-[12px] font-black text-white sm:col-span-2"
          >
            {ar.catalogueAddSave}
          </button>
        </div>
      ) : null}
      {notice ? (
        <p className={`max-w-full text-center text-[12px] font-bold ${failed ? "text-rose-200" : "text-emerald-200"}`}>{notice}</p>
      ) : null}
    </form>
  );
}
