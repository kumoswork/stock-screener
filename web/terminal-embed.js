// Let the terminal open a chart in its existing pane when this page is embedded.
(() => {
  if (window.parent === window || new URLSearchParams(location.search).get("embed") !== "terminal") return;
  let parentOrigin;
  try {
    const ref = new URL(document.referrer);
    const local = ["localhost", "127.0.0.1"].includes(ref.hostname) && ref.protocol === "http:";
    const live = ref.origin === "https://p01--quant-terminal--flpxz6vw2gpd.code.run";
    if (!local && !live) return;
    parentOrigin = ref.origin;
  } catch { return; }
  document.addEventListener("click", event => {
    const link = event.target.closest("a[data-chart], a.d-tv-btn");
    if (!link) return;
    let symbol;
    try {
      const url = new URL(link.href);
      if (url.origin !== "https://p01--quant-terminal--flpxz6vw2gpd.code.run") return;
      symbol = url.searchParams.get("symbol");
    } catch { return; }
    if (!/^(?:YAHOO:[0-9A-Z]{6}\.K[QS]|KRX:[0-9A-Z]{6})$/.test(symbol || "")) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    window.parent.postMessage({ type: "kumo-screener:select", symbol }, parentOrigin);
  }, true);
})();
