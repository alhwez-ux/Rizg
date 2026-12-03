import type { ReactNode } from "react";

export function headerCellClass({
  surface = true,
  className = "",
}: {
  wide?: boolean;
  compact?: boolean;
  mobileFull?: boolean;
  surface?: boolean;
  className?: string;
} = {}) {
  const face = surface ? "border-zinc-800/80 bg-tape-panel/90" : "";
  return [
    "flex h-auto min-h-14 w-full min-w-0 self-stretch items-center justify-center gap-2 overflow-visible rounded-2xl border px-3 py-2 text-center shadow-glow",
    "lg:min-h-[4.75rem] lg:px-3 lg:py-2.5",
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
