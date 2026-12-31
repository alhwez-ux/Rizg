const STORE_PREFIX = "rizg-nav:";
const VIEW_EVENT = "rizg-nav-view";
const RESTORE_EVENT = "rizg-nav-restore";

export interface NavSnapshot {
  key: string;
  href: string;
  tab: string | null;
  section: string | null;
  shariah: string | null;
  scrollY: number;
  ticker: string | null;
  rowId: string | null;
  views: Record<string, string>;
  selects: Record<string, string>;
  pressed: string[];
}

const liveViews: Record<string, string> = {};
let pendingViews: Record<string, string> | null = null;

export function publishNavView(id: string, value: string) {
  liveViews[id] = value;
  if (typeof window !== "undefined") window.dispatchEvent(new Event(VIEW_EVENT));
}

export function readNavViews(): Record<string, string> {
  return { ...liveViews };
}

export function queueNavRestore(views: Record<string, string>) {
  pendingViews = { ...views };
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(RESTORE_EVENT, { detail: pendingViews }));
  }
}

export function consumeNavRestore(id: string): string | null {
  if (!pendingViews || !(id in pendingViews)) return null;
  return pendingViews[id] ?? null;
}

export function subscribeNavRestore(listener: (views: Record<string, string>) => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  const onRestore = (event: Event) => {
    const detail = (event as CustomEvent<Record<string, string>>).detail;
    if (detail) listener(detail);
  };
  window.addEventListener(RESTORE_EVENT, onRestore);
  if (pendingViews) listener(pendingViews);
  return () => window.removeEventListener(RESTORE_EVENT, onRestore);
}

function historyRecord(): Record<string, unknown> {
  const state = window.history.state;
  return state && typeof state === "object" ? { ...(state as Record<string, unknown>) } : {};
}

export function currentNavKey(): string {
  const state = window.history.state;
  if (state && typeof state === "object" && typeof (state as { rizgNavKey?: unknown }).rizgNavKey === "string") {
    return (state as { rizgNavKey: string }).rizgNavKey;
  }
  return `url:${window.location.pathname}${window.location.search}`;
}

export function stampNavKey(key = currentNavKey()): string {
  const next = key.startsWith("url:") ? `nav-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` : key;
  const state = historyRecord();
  if (state.rizgNavKey === next) return next;
  window.history.replaceState({ ...state, rizgNavKey: next }, "", window.location.href);
  return next;
}

function captureSelects(): Record<string, string> {
  const selects: Record<string, string> = {};
  document.querySelectorAll("select[id]").forEach((node) => {
    const select = node as HTMLSelectElement;
    if (select.id) selects[select.id] = select.value;
  });
  return selects;
}

function pressedSelector(button: HTMLButtonElement): string | null {
  if (button.dataset.reversalFrame) return `button[data-reversal-frame="${button.dataset.reversalFrame}"]`;
  if (button.dataset.candleFilter) return `button[data-candle-filter="${button.dataset.candleFilter}"]`;
  if (button.dataset.strategyMode) return `button[data-strategy-mode="${button.dataset.strategyMode}"]`;
  if (button.dataset.fastReboundFilter) return `button[data-fast-rebound-filter="${button.dataset.fastReboundFilter}"]`;
  const label = button.getAttribute("aria-label");
  if (label) return `button[aria-label="${CSS.escape(label)}"]`;
  return null;
}

function capturePressed(): string[] {
  const pressed: string[] = [];
  document.querySelectorAll('button[aria-pressed="true"]').forEach((node) => {
    const selector = pressedSelector(node as HTMLButtonElement);
    if (selector) pressed.push(selector);
  });
  return pressed;
}

export function captureNavSnapshot(input: { ticker?: string | null; rowId?: string | null } = {}): NavSnapshot {
  const params = new URLSearchParams(window.location.search);
  const key = stampNavKey();
  const ticker = input.ticker?.trim().toUpperCase() || null;
  return {
    key,
    href: `${window.location.pathname}${window.location.search}`,
    tab: params.get("tab"),
    section: params.get("section"),
    shariah: params.get("shariah"),
    scrollY: window.scrollY,
    ticker,
    rowId: input.rowId || ticker,
    views: readNavViews(),
    selects: captureSelects(),
    pressed: capturePressed(),
  };
}

function urlStoreKey(href = `${window.location.pathname}${window.location.search}`): string {
  return `url:${href}`;
}

export function saveNavSnapshot(snapshot: NavSnapshot) {
  try {
    const payload = JSON.stringify(snapshot);
    window.sessionStorage.setItem(`${STORE_PREFIX}${snapshot.key}`, payload);
    window.sessionStorage.setItem(`${STORE_PREFIX}${urlStoreKey(snapshot.href)}`, payload);
  } catch {
    /* private mode still keeps the URL history entry */
  }
}

export function readNavSnapshot(key = currentNavKey()): NavSnapshot | null {
  try {
    const raw =
      window.sessionStorage.getItem(`${STORE_PREFIX}${key}`) ||
      window.sessionStorage.getItem(`${STORE_PREFIX}${urlStoreKey()}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as NavSnapshot;
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

export function pushNavHref(href: string) {
  window.history.pushState(window.history.state, "", href);
  stampNavKey(`nav-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
}

export function replaceNavHref(href: string) {
  const key = currentNavKey().startsWith("url:") ? `nav-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` : currentNavKey();
  window.history.replaceState({ ...historyRecord(), rizgNavKey: key }, "", href);
}

export function findNavRow(ticker: string | null, rowId: string | null): HTMLElement | null {
  const id = (rowId || ticker || "").trim();
  if (!id) return null;
  const safe = CSS.escape(id);
  const selectors = [
    `[data-nav-row="${safe}"]`,
    `[data-hunt-row="${safe}"]`,
    `[data-scalp-row="${safe}"]`,
    `[data-fast-rebound-row="${safe}"]`,
    `[data-pullback-row="${safe}"]`,
    `[data-reversal-row="${safe}"]`,
    `[data-candle-row="${safe}"]`,
    `[data-kell-row="${safe}"]`,
    `[data-followed-row="${safe}"]`,
    `#radar-card-${safe}`,
  ];
  for (const selector of selectors) {
    const node = document.querySelector(selector);
    if (node instanceof HTMLElement) return node;
  }
  const symbol = (ticker || id).toUpperCase();
  const rows = document.querySelectorAll("tr, article, [data-scalp-row]");
  for (const node of rows) {
    if (!(node instanceof HTMLElement)) continue;
    if (node.textContent?.includes(symbol)) return node;
  }
  return null;
}

export function restoreNavControls(snapshot: NavSnapshot) {
  for (const [id, value] of Object.entries(snapshot.selects || {})) {
    const select = document.getElementById(id);
    if (!(select instanceof HTMLSelectElement) || select.value === value) continue;
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  }
  for (const selector of snapshot.pressed || []) {
    const button = document.querySelector(selector);
    if (button instanceof HTMLButtonElement && button.getAttribute("aria-pressed") !== "true") button.click();
  }
}

export function pulseNavRow(node: HTMLElement) {
  const previous = node.style.boxShadow;
  const previousTransition = node.style.transition;
  node.style.transition = "box-shadow 180ms ease";
  node.style.boxShadow = "0 0 0 2px rgba(125, 211, 252, 0.9)";
  window.setTimeout(() => {
    node.style.boxShadow = previous;
    node.style.transition = previousTransition;
  }, 1200);
}
