/* inspect.js — Click-to-inspect signal details at any point */
const Inspector = (() => {
  let panel = null;

  function init(panelEl) { panel = panelEl; }

  function show(x, y, aps, walls, settings) {
    if (!panel) return;
    const { scale, n, band } = settings;

    const results = aps.map(ap => {
      const dist = Math.sqrt((x - ap.x) ** 2 + (y - ap.y) ** 2);
      const distM = dist * scale;
      const rssi = SignalModel.computeRSSI(ap.tx, dist, scale, n, band, walls, x, y, ap.x, ap.y, ap.antennaGain, ap.mountHeight);
      const snr = SignalModel.computeSNR(rssi);
      const capacity = SignalModel.estimateCapacity(rssi, band);
      let wallCount = 0;
      for (const w of walls) {
        if (SignalModel.lineIntersects(x, y, ap.x, ap.y, w.x1, w.y1, w.x2, w.y2)) wallCount++;
      }
      return { ap, dist: distM, rssi, snr, capacity, wallCount };
    }).sort((a, b) => b.rssi - a.rssi);

    const bestRSSI = results.length ? results[0].rssi : -999;
    const bestSNR = results.length ? results[0].snr : 0;
    const bestCap = results.length ? results[0].capacity : 0;

    let html = `<div class="ip-title">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#6366f1" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/></svg>
      Point (${Math.round(x)}, ${Math.round(y)})
    </div>`;
    html += `<div class="ip-row"><span>Best RSSI</span><span style="color:${SignalModel.rssiColor(bestRSSI)};font-weight:700">${bestRSSI > -999 ? bestRSSI.toFixed(1) + ' dBm' : '—'}</span></div>`;
    html += `<div class="ip-row"><span>Quality</span><span style="color:${SignalModel.rssiColor(bestRSSI)}">${SignalModel.rssiLabel(bestRSSI)}</span></div>`;
    html += `<div class="ip-row"><span>SNR</span><span>${bestSNR > 0 ? bestSNR.toFixed(1) + ' dB' : '—'}</span></div>`;
    html += `<div class="ip-row"><span>Est. Capacity</span><span>${bestCap > 0 ? bestCap.toFixed(0) + ' Mbps' : '—'}</span></div>`;
    html += `<div style="margin-top:10px;font-size:10px;color:#475569;font-weight:700;text-transform:uppercase;letter-spacing:.06em">AP Signals (${results.length})</div>`;

    results.forEach(r => {
      const pct = Math.max(0, Math.min(100, (r.rssi + 95) / 50 * 100));
      html += `<div class="ip-row" style="flex-direction:column;align-items:stretch;padding:6px 0">
        <div style="display:flex;justify-content:space-between">
          <span><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${r.ap.color};margin-right:4px;vertical-align:middle"></span>${r.ap.model}${r.ap.channel ? ' Ch' + r.ap.channel : ''}</span>
          <span style="color:${SignalModel.rssiColor(r.rssi)};font-weight:600">${r.rssi.toFixed(1)} dBm</span>
        </div>
        <div style="display:flex;justify-content:space-between;font-size:10px;color:#475569;margin-top:2px">
          <span>${r.dist.toFixed(1)}m · ${r.wallCount} wall${r.wallCount !== 1 ? 's' : ''} · SNR ${r.snr.toFixed(0)} dB</span>
          <span>${r.capacity.toFixed(0)} Mbps</span>
        </div>
        <div class="ip-ap-bar" style="background:${SignalModel.rssiColor(r.rssi)};width:${pct}%"></div>
      </div>`;
    });

    panel.innerHTML = html;
    panel.style.display = 'block';
  }

  function hide() { if (panel) panel.style.display = 'none'; }

  return { init, show, hide };
})();
