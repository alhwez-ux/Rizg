import type { ReactNode } from "react";

export function headerCellClass({
  wide = false,
  compact = false,
  mobileFull = false,
  surface = true,
  className = "",
}: {
  wide?: boolean;
  compact?: boolean;
  mobileFull?: boolean;
  surface?: boolean;
  className?: string;
} = {}) {
  const grow = wide ? "lg:!grow-[1.9]" : compact ? "lg:!min-w-[4.25rem] lg:!grow-[0.56]" : "lg:!grow";
  const mobileBasis = wide || mobileFull ? "basis-full" : "basis-[calc(50%-0.25rem)]";
  const face = surface ? "border-zinc-800/80 bg-tape-panel/90" : "";
  return [
    "flex min-h-14 min-w-0 grow items-center justify-center gap-2 rounded-2xl border px-3 py-2 text-center shadow-glow",
    "empty:hidden lg:!basis-0 lg:!shrink",
    mobileBasis,
    grow,
    face,
    className,
  ]
    .filter(Boolean)
    .join(" ");
}

export function HeaderCell({
  children,
  className = "",
  wide = false,
  compact = false,
  mobileFull = false,
  surface = true,
}: {
  children: ReactNode;
  className?: string;
  wide?: boolean;
  compact?: boolean;
  mobileFull?: boolean;
  surface?: boolean;
}) {
  return <div className={headerCellClass({ wide, compact, mobileFull, surface, className })}>{children}</div>;
}
