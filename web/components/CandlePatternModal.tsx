"use client";

import { useEffect } from "react";

import { ar } from "@/lib/ar";
import { CANDLE_PATTERN_COPY, type CandleBar, type CandleRadarRow, type CandleStatus } from "@/lib/candleRadar";
import { formatPrice } from "@/lib/liquidity";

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

function CandleMark({ item, width = 24 }: { item: CandleDraw; width?: number }) {
  const top = Math.min(item.open, item.close);
  const height = Math.max(3, Math.abs(item.close - item.open));
  return (
    <g>
      <line x1={item.x} x2={item.x} y1={item.high} y2={item.low} stroke={WICK} strokeWidth="2" />
      <rect x={item.x - width / 2} y={top} width={width} height={height} rx="1.5" fill={item.fill} />
    </g>
  );
}

const CHART_LEFT = 18;
const CHART_RIGHT = 202;
const CHART_TOP = 16;
const CHART_BOTTOM = 114;
const MODAL_CANDLES = 10;

function realCandleDraws(bars: CandleBar[]): { draws: CandleDraw[]; width: number } {
  const window = bars.slice(-MODAL_CANDLES);
  if (!window.length) return { draws: [], width: 24 };
  const high = Math.max(...window.map((bar) => bar.high));
  const low = Math.min(...window.map((bar) => bar.low));
  const span = Math.max(high - low, high * 0.004, 0.01);
  const pad = span * 0.08;
  const topPrice = high + pad;
  const bottomPrice = low - pad;
  const priceSpan = Math.max(topPrice - bottomPrice, 0.01);
  const yOf = (price: number) => CHART_TOP + ((topPrice - price) / priceSpan) * (CHART_BOTTOM - CHART_TOP);
  const slot = (CHART_RIGHT - CHART_LEFT) / window.length;
  const width = Math.max(6, Math.min(16, slot * 0.62));
  return {
    width,
    draws: window.map((bar, index) =>
      candle(
        CHART_LEFT + slot * (index + 0.5),
        yOf(bar.open),
        yOf(bar.close),
        yOf(bar.high),
        yOf(bar.low),
        bar.close >= bar.open ? UP : DOWN,
      ),
    ),
  };
}

function levelText(value: number | null | undefined): string {
  if (value == null) return "—";
  return formatPrice(value);
}

export function CandlePatternModal({
  row,
  onClose,
}: {
  row: CandleRadarRow | null;
  onClose: () => void;
}) {
  const status = row?.status ?? null;

  useEffect(() => {
    if (!status) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, status]);

  if (!row || !status) return null;
  const copy = CANDLE_PATTERN_COPY[status];
  const summary = row.patternSummary || copy.summary;
  const invalidation = row.invalidation || copy.invalidation;
  const gated = row.unsynced;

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
        className="candle-modal-panel relative w-full max-w-md rounded-2xl border p-4 pt-12 text-center shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <button
          type="button"
          aria-label="إغلاق"
          onClick={onClose}
          className="candle-modal-close absolute top-3 end-3 z-10 inline-flex h-8 w-8 items-center justify-center rounded-full border text-lg leading-none"
        >
          ×
        </button>
        <div className="mb-3 flex flex-col items-center gap-2 px-10">
          <h3 id="candle-pattern-title" className="text-base font-bold">
            {copy.title}
          </h3>
          <span data-candle-modal-status={status} className="candle-status-chip rounded-full border px-2 py-0.5 text-[10px] font-bold sm:text-xs">
            {status}
          </span>
        </div>
        <svg viewBox="0 0 220 130" className="mx-auto h-40 w-full max-w-sm" aria-hidden="true" data-candle-chart={row.bars?.length ? "real" : "diagram"}>
          <rect className="candle-modal-chart" x="8" y="8" width="204" height="114" rx="10" />
          {(() => {
            const real = realCandleDraws(row.bars ?? []);
            const draws = real.draws.length ? real.draws : DIAGRAMS[status];
            const width = real.draws.length ? real.width : 24;
            return draws.map((item) => <CandleMark key={`${status}-${item.x}`} item={item} width={width} />);
          })()}
        </svg>
        <dl className="candle-modal-levels mt-3 grid grid-cols-3 gap-2 text-xs">
          <div>
            <dt>{ar.candleRadarColPrice}</dt>
            <dd className="font-mono font-bold tabular-nums" dir="ltr">
              {gated ? "—" : levelText(row.price)}
            </dd>
          </div>
          <div>
            <dt>{ar.candleRadarColTarget}</dt>
            <dd className="font-mono tabular-nums" dir="ltr">
              {gated ? "—" : levelText(row.target)}
            </dd>
          </div>
          <div>
            <dt>{ar.candleRadarColStop}</dt>
            <dd className="font-mono tabular-nums" dir="ltr">
              {gated ? "—" : levelText(row.stop)}
            </dd>
          </div>
        </dl>
        <p className="candle-modal-summary mt-3 text-xs leading-relaxed">{summary}</p>
        {row.contextNote ? (
          <p className="candle-modal-context mt-2 text-xs font-semibold">{row.contextNote}</p>
        ) : null}
        <p className="candle-modal-rule mt-2 rounded-xl border px-3 py-2 text-xs font-semibold">
          {invalidation}
        </p>
      </div>
    </div>
  );
}
