export const TICKERCHART_NET_URL = "https://www.tickerchart.net/app/ar";
export const TICKERCHART_AUTOSTART_EVENT = "rizg-ensure-tickerchart";
const SESSION_KEY = "rizg-tc-autostart";

/** Ask the installed bridge to open TickerChart Net, and open it from the page when the bridge is absent. */
export function requestTickerChartAutoStart(fallback = false): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(TICKERCHART_AUTOSTART_EVENT));
  if (!fallback) return;
  try {
    if (window.sessionStorage.getItem(SESSION_KEY) === "1") return;
  } catch {
    /* private mode still tries the fallback */
  }
  const opened = window.open(TICKERCHART_NET_URL, "rizg-tickerchart");
  if (!opened) return;
  try {
    window.sessionStorage.setItem(SESSION_KEY, "1");
  } catch {
    /* the named window still reused on the next call */
  }
}
