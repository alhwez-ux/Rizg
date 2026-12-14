export const entryPriceClass = "border-[#a16207] bg-[#f6c445] text-[#1c1404]";

export function EntryPriceMark({ label, value }: { label: string; value: string }) {
  return (
    <p
      data-entry-price
      className={`inline-flex max-w-full flex-wrap items-baseline justify-center gap-x-2 self-center rounded-xl border px-3 py-1.5 ${entryPriceClass}`}
    >
      <span className="text-[11px] font-bold leading-none">{label}</span>
      <span dir="ltr" className="font-mono text-base font-black tabular-nums leading-none">
        {value}
      </span>
    </p>
  );
}
