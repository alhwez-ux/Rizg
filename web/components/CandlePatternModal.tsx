"use client";

import { useEffect } from "react";

import { CANDLE_PATTERN_COPY, type CandleStatus } from "@/lib/candleRadar";

type CandleDraw = {
  x: number;
  open: number;
  close: number;
  high: number;
  low: number;
  fill: string;
};

const UP = "var(--candle-up)";
const DOWN = "var(--candle-down)";
const WICK = "var(--candle-wick)";

function candle(x: number, open: number, close: number, high: number, low: number, fill: string): CandleDraw {
  return { x, open, close, high, low, fill };
}

const DIAGRAMS: Record<CandleStatus, CandleDraw[]> = {
  "ابتلاع بيعي": [
    candle(78, 78, 52, 86, 46, UP),
    candle(142, 46, 90, 42, 96, DOWN),
  ],
  "ابتلاع شرائي": [
    candle(78, 52, 78, 86, 46, DOWN),
    candle(142, 90, 46, 96, 40, UP),
  ],
  "اختراق شرائي": [
    candle(58, 78, 70, 82, 64, DOWN),
    candle(102, 72, 64, 76, 58, UP),
    candle(148, 66, 38, 70, 32, UP),
  ],
  "اختراق بيعي": [
    candle(58, 52, 60, 48, 68, UP),
    candle(102, 58, 66, 52, 72, DOWN),
    candle(148, 64, 96, 60, 102, DOWN),
  ],
  انعكاس: [
    candle(70, 44, 70, 40, 76, DOWN),
    candle(114, 72, 80, 68, 86, DOWN),
    candle(158, 78, 70, 82, 108, UP),
  ],
  هبوط: [
    candle(70, 48, 58, 44, 64, DOWN),
    candle(114, 60, 74, 56, 80, DOWN),
    candle(158, 76, 92, 72, 98, DOWN),
  ],
  ترقب: [
    candle(70, 62, 58, 68, 52, UP),
    candle(114, 56, 64, 70, 50, DOWN),
    candle(158, 62, 60, 72, 50, UP),
  ],
};

function CandleMark({ item }: { item: CandleDraw }) {
  const top = Math.min(item.open, item.close);
  const height = Math.max(4, Math.abs(item.close - item.open));
  return (
    <g>
      <line x1={item.x} x2={item.x} y1={item.high} y2={item.low} stroke={WICK} strokeWidth="2" />
      <rect x={item.x - 12} y={top} width="24" height={height} rx="2" fill={item.fill} />
    </g>
  );
}

export function CandlePatternModal({
  status,
  contextNote,
  onClose,
}: {
  status: CandleStatus | null;
  contextNote?: string | null;
  onClose: () => void;
}) {
  useEffect(() => {
    if (!status) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, status]);

  if (!status) return null;
  const copy = CANDLE_PATTERN_COPY[status];

  return (
    <div
      data-candle-modal
      className="candle-modal-backdrop fixed inset-0 z-50 flex items-center justify-center p-4"
      onClick={onClose}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="candle-pattern-title"
        className="candle-modal-panel w-full max-w-md rounded-2xl border p-4 text-center shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between gap-2">
          <h3 id="candle-pattern-title" className="text-base font-bold">
            {copy.title}
          </h3>
          <button
            type="button"
            aria-label="إغلاق"
            onClick={onClose}
            className="candle-modal-close inline-flex h-8 w-8 items-center justify-center rounded-full border text-lg leading-none"
          >
            ×
          </button>
        </div>
        <svg viewBox="0 0 220 130" className="mx-auto h-36 w-full max-w-xs" aria-hidden="true">
          <rect className="candle-modal-chart" x="8" y="8" width="204" height="114" rx="10" />
          {DIAGRAMS[status].map((item) => (
            <CandleMark key={`${status}-${item.x}`} item={item} />
          ))}
        </svg>
        <p className="candle-modal-summary mt-3 text-xs leading-relaxed">{copy.summary}</p>
        {contextNote ? (
          <p className="candle-modal-context mt-2 text-xs font-semibold">{contextNote}</p>
        ) : null}
        <p className="candle-modal-rule mt-2 rounded-xl border px-3 py-2 text-xs font-semibold">
          {copy.invalidation}
        </p>
      </div>
    </div>
  );
}
