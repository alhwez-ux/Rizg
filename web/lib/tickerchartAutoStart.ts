export const TICKERCHART_NET_URL = "https://www.tickerchart.net/app/ar";
export const TICKERCHART_AUTOSTART_EVENT = "rizg-ensure-tickerchart";
const SESSION_KEY = "rizg-tc-autostart";

/** Ask the installed bridge to open TickerChart Net. A window fallback runs only after a user gesture. */
export function requestTickerChartAutoStart(fallback = false): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(TICKERCHART_AUTOSTART_EVENT));
  if (!fallback) return;
  try {
    if (window.sessionStorage.getItem(SESSION_KEY) === "1") return;
    window.sessionStorage.setItem(SESSION_KEY, "1");
  } catch {
    /* private mode still tries the fallback once */
  }
  window.open(TICKERCHART_NET_URL, "rizg-tickerchart");
}
