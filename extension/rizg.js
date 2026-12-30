/** Ask the bridge to keep TickerChart Net open whenever Rizg is entered. */
function requestTickerChart() {
  try {
    chrome.runtime.sendMessage({ type: "rizg-ensure-tickerchart" });
  } catch {
    /* extension reloading */
  }
}

requestTickerChart();
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") requestTickerChart();
});
window.addEventListener("rizg-ensure-tickerchart", requestTickerChart);
