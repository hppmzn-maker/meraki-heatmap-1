/* project-io.js — Save/load (localStorage + file), CSV, BOM, report */
const ProjectIO = (() => {
  const LS_KEY = 'meraki_rf_projects';

  function gatherState(floors, settings) {
    return {
      version: '2.0',
      created: new Date().toISOString(),
      settings,
      measurements: Tools.getMeasurements(),
      floors: floors.map(f => ({
        id: f.id, name: f.name, height: f.height, floorAttenuation: f.floorAttenuation,
        imageData: f.imageData, aps: f.aps, walls: f.walls,
        calibration: f.calibration || null,
      })),
    };
  }

  /* ---- localStorage ---- */
  function getProjectList() {
    try { return JSON.parse(localStorage.getItem(LS_KEY) || '{}'); }
    catch { return {}; }
  }

  function saveToLocal(name, state) {
    const list = getProjectList();
    list[name] = { data: state, modified: Date.now() };
    localStorage.setItem(LS_KEY, JSON.stringify(list));
  }

  function loadFromLocal(name) {
    const list = getProjectList();
    return list[name]?.data || null;
  }

  function deleteFromLocal(name) {
    const list = getProjectList();
    delete list[name];
    localStorage.setItem(LS_KEY, JSON.stringify(list));
  }

  function listLocalProjects() {
    const list = getProjectList();
    return Object.entries(list).map(([name, v]) => ({ name, modified: v.modified })).sort((a,b) => b.modified - a.modified);
  }

  /* ---- File I/O ---- */
  function downloadJSON(state, filename) {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename || 'meraki-project.json'; a.click();
    URL.revokeObjectURL(url);
  }

  function uploadJSON() {
    return new Promise(resolve => {
      const input = document.createElement('input');
      input.type = 'file'; input.accept = '.json';
      input.onchange = e => {
        const file = e.target.files[0];
        if (!file) return resolve(null);
        const reader = new FileReader();
        reader.onload = ev => {
          try { resolve(JSON.parse(ev.target.result)); } catch { resolve(null); }
        };
        reader.readAsText(file);
      };
      input.click();
    });
  }

  /* ---- CSV Export ---- */
  function exportCSV(floors) {
    let csv = 'Floor,AP #,Model,X,Y,TX Power (dBm),MIMO,Generation,Channel,Description,Est. Price\n';
    floors.forEach(f => {
      f.aps.forEach((ap, i) => {
        const spec = APManager.AP_DB[ap.model] || {};
        csv += `"${f.name}",${i + 1},"${ap.model}",${Math.round(ap.x)},${Math.round(ap.y)},${ap.tx},"${spec.mimo || ''}","${spec.gen || ''}","${ap.channel || ''}","${spec.desc || ''}",${spec.price || 0}\n`;
      });
    });
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = 'meraki-ap-inventory.csv'; a.click();
    URL.revokeObjectURL(url);
  }

  /* ---- BOM Generator ---- */
  function generateBOM(floors) {
    const counts = {};
    let totalAPs = 0;
    floors.forEach(f => {
      f.aps.forEach(ap => {
        counts[ap.model] = (counts[ap.model] || 0) + 1;
        totalAPs++;
      });
    });

    const items = Object.entries(counts).map(([model, qty]) => {
      const spec = APManager.AP_DB[model] || {};
      return { model, qty, desc: spec.desc || '', price: spec.price || 0, lineTotal: (spec.price || 0) * qty };
    }).sort((a, b) => b.qty - a.qty);

    const grandTotal = items.reduce((s, i) => s + i.lineTotal, 0);
    const licensePer = 150; // Annual Meraki license per AP
    const licenseTotal = totalAPs * licensePer;
    const installPer = 250; // Estimated install cost per AP
    const installTotal = totalAPs * installPer;

    return { items, totalAPs, hardwareTotal: grandTotal, licenseTotal, installTotal, grandTotal: grandTotal + licenseTotal + installTotal };
  }

  /* ---- Client-side Report ---- */
  function downloadReport(projectName, floors, stats, heatmapDataURL, detailedData) {
    // Generate an HTML report that can be printed to PDF
    const bom = generateBOM(floors);
    const perApAnalysis = detailedData?.perApAnalysis || [];
    const floorCoverage = detailedData?.floorCoverage || null;
    const floorAnalysis = detailedData?.floorAnalysis || null;
    const settings = detailedData?.settings || {};

    let html = `<!DOCTYPE html><html><head><title>${projectName} - RF Report</title>
    <style>
      body{font-family:Inter,sans-serif;background:#fff;color:#333;padding:40px;max-width:900px;margin:0 auto}
      h1{color:#4338ca;margin-bottom:4px} h2{color:#6366f1;margin-top:24px;border-bottom:2px solid #e5e7eb;padding-bottom:6px}
      h3{color:#475569;margin-top:16px}
      .meta{color:#6b7280;font-size:13px;margin-bottom:20px}
      table{width:100%;border-collapse:collapse;margin:12px 0} th,td{padding:8px 12px;text-align:left;border-bottom:1px solid #e5e7eb;font-size:13px}
      th{background:#f9fafb;font-weight:600;color:#374151} .num{text-align:right}
      .stat{display:inline-block;padding:4px 12px;border-radius:6px;margin:2px;font-size:12px;font-weight:600}
      .stat-ex{background:#dcfce7;color:#166534} .stat-gd{background:#ecfccb;color:#3f6212}
      .stat-fr{background:#fef9c3;color:#854d0e} .stat-wk{background:#fee2e2;color:#991b1b}
      img{max-width:100%;border:1px solid #e5e7eb;border-radius:8px;margin:12px 0}
      .total-row td{font-weight:700;border-top:2px solid #333}
      .info-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin:12px 0}
      .info-card{background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:12px}
      .info-card .label{font-size:11px;color:#6b7280;text-transform:uppercase;letter-spacing:.05em;margin-bottom:4px}
      .info-card .value{font-size:18px;font-weight:700;color:#4338ca}
      .quality-badge{display:inline-block;padding:2px 8px;border-radius:4px;font-size:11px;font-weight:600}
      .q-excellent{background:#dcfce7;color:#166534} .q-good{background:#ecfccb;color:#3f6212}
      .q-fair{background:#fef9c3;color:#854d0e} .q-poor{background:#fee2e2;color:#991b1b}
      @media print{body{padding:20px}}
    </style></head><body>
    <h1>${projectName || 'Meraki RF Design'}</h1>
    <div class="meta">Generated: ${new Date().toLocaleString()} | Floors: ${floors.length} | Total APs: ${bom.totalAPs}</div>`;

    // Floor Plan Analysis Section (if available)
    if (floorAnalysis) {
      const d = floorAnalysis.dimensions || {};
      const b = floorAnalysis.building || {};
      const rf = floorAnalysis.rfParameters || {};
      html += `<h2>Floor Plan Analysis</h2>`;
      if (floorAnalysis.summary) html += `<p style="color:#6b7280;font-size:13px;line-height:1.6;margin-bottom:12px">${floorAnalysis.summary}</p>`;
      html += `<div class="info-grid">
        <div class="info-card"><div class="label">Building Type</div><div class="value" style="text-transform:capitalize">${b.type || 'Unknown'}</div><div style="font-size:12px;color:#6b7280;margin-top:4px">${b.description || ''}</div></div>
        <div class="info-card"><div class="label">Dimensions</div><div class="value">${d.widthM || '?'}m × ${d.heightM || '?'}m</div><div style="font-size:12px;color:#6b7280;margin-top:4px">Area: ${d.areaM2 || '?'} m² · Ceiling: ${b.ceilingHeightM || '?'}m</div></div>
        <div class="info-card"><div class="label">Scale Factor</div><div class="value">${rf.scaleMPerPx?.toFixed(3) || '?'} m/px</div></div>
        <div class="info-card"><div class="label">Path Loss Exponent</div><div class="value">n = ${rf.recommendedN || '?'}</div></div>
      </div>`;

      // Wall composition
      if (floorAnalysis.wallAnalysis?.wallTypes?.length) {
        html += `<h3>Estimated Wall Composition</h3><table><tr><th>Material</th><th>Proportion</th><th class="num">Attenuation</th></tr>`;
        floorAnalysis.wallAnalysis.wallTypes.forEach(wt => {
          const matInfo = APManager.AP_DB ? {} : {};
          html += `<tr><td style="text-transform:capitalize">${wt.material}</td><td>${wt.percentage}%</td><td class="num">${wt.attenuation || '—'} dB</td></tr>`;
        });
        html += `</table>`;
      }
    }

    // Floor-level Coverage Analysis
    if (floorCoverage) {
      html += `<h2>Coverage Analysis</h2>`;
      html += `<div class="info-grid" style="grid-template-columns:repeat(4,1fr)">
        <div class="info-card"><div class="label">Total Area</div><div class="value">${floorCoverage.totalAreaM2} m²</div></div>
        <div class="info-card"><div class="label">Coverage</div><div class="value" style="color:${parseFloat(floorCoverage.coveragePercent) > 80 ? '#16a34a' : '#ef4444'}">${floorCoverage.coveragePercent}%</div></div>
        <div class="info-card"><div class="label">Voice-Ready</div><div class="value" style="color:${parseFloat(floorCoverage.voiceReadyPercent) > 80 ? '#16a34a' : '#ef4444'}">${floorCoverage.voiceReadyPercent}%</div></div>
        <div class="info-card"><div class="label">Video-Ready</div><div class="value" style="color:${parseFloat(floorCoverage.videoReadyPercent) > 80 ? '#16a34a' : '#ef4444'}">${floorCoverage.videoReadyPercent}%</div></div>
      </div>`;
    }

    html += `<h2>Signal Quality Distribution</h2>
    <div>
      <span class="stat stat-ex">Excellent: ${stats.excellent || '—'}</span>
      <span class="stat stat-gd">Good: ${stats.good || '—'}</span>
      <span class="stat stat-fr">Fair: ${stats.fair || '—'}</span>
      <span class="stat stat-wk">Weak: ${stats.weak || '—'}</span>
    </div>`;

    if (heatmapDataURL) {
      html += `<h2>Heatmap Visualization</h2><img src="${heatmapDataURL}" alt="Heatmap">`;
    }

    // Per-AP Coverage Analysis
    if (perApAnalysis.length) {
      html += `<h2>Per-AP Coverage Analysis</h2>`;
      html += `<table><tr><th>#</th><th>Model</th><th class="num">TX Power</th><th class="num">Free-Space Radius</th><th class="num">Effective Radius</th><th class="num">Effective Area</th><th class="num">Avg Wall Loss</th><th class="num">Edge Signal</th><th>Overlaps</th></tr>`;
      perApAnalysis.forEach((a, i) => {
        const edgeSig = parseFloat(a.edgeSignal);
        const edgeColor = edgeSig > -65 ? '#16a34a' : edgeSig > -75 ? '#ca8a04' : '#dc2626';
        html += `<tr>
          <td>${i + 1}</td>
          <td>${a.model}</td>
          <td class="num">${a.tx} dBm</td>
          <td class="num">${a.freeSpaceRadiusM}m</td>
          <td class="num">${a.effectiveRadiusM}m</td>
          <td class="num">${a.effectiveAreaM2} m²</td>
          <td class="num">${a.avgWallLoss} dB</td>
          <td class="num" style="color:${edgeColor};font-weight:600">${a.edgeSignal} dBm</td>
          <td>${a.overlaps.length ? a.overlaps.map(o => `AP#${o.apId} (${o.overlapPct}%)`).join(', ') : 'None'}</td>
        </tr>`;
      });
      html += `</table>`;

      // Coverage per AP summary
      if (floorCoverage?.perApCoverage?.length) {
        html += `<h3>Coverage Distribution by AP</h3>`;
        html += `<table><tr><th>AP</th><th>Model</th><th class="num">Primary Coverage Area</th><th class="num">% of Floor</th></tr>`;
        floorCoverage.perApCoverage.forEach(pc => {
          const ap = perApAnalysis.find(a => a.apId === pc.apId);
          html += `<tr><td>AP #${pc.apId}</td><td>${ap?.model || '—'}</td><td class="num">${pc.coveredAreaM2} m²</td><td class="num">${pc.percentOfFloor}%</td></tr>`;
        });
        html += `</table>`;
      }
    }

    html += `<h2>AP Inventory</h2><table><tr><th>Floor</th><th>Model</th><th>TX Power</th><th>MIMO</th><th>Channel</th><th>Description</th></tr>`;
    floors.forEach(f => {
      f.aps.forEach(ap => {
        const s = APManager.AP_DB[ap.model] || {};
        html += `<tr><td>${f.name}</td><td>${ap.model}</td><td>${ap.tx} dBm</td><td>${s.mimo||''}</td><td>${ap.channel||'—'}</td><td>${s.desc||''}</td></tr>`;
      });
    });
    html += `</table>`;

    html += `<h2>Bill of Materials</h2><table><tr><th>Model</th><th>Description</th><th class="num">Qty</th><th class="num">Unit Price</th><th class="num">Line Total</th></tr>`;
    bom.items.forEach(i => {
      html += `<tr><td>${i.model}</td><td>${i.desc}</td><td class="num">${i.qty}</td><td class="num">$${i.price.toLocaleString()}</td><td class="num">$${i.lineTotal.toLocaleString()}</td></tr>`;
    });
    html += `<tr class="total-row"><td colspan="4">Hardware Subtotal</td><td class="num">$${bom.hardwareTotal.toLocaleString()}</td></tr>`;
    html += `<tr><td colspan="4">Meraki License (${bom.totalAPs} AP × $150/yr)</td><td class="num">$${bom.licenseTotal.toLocaleString()}</td></tr>`;
    html += `<tr><td colspan="4">Installation (${bom.totalAPs} AP × $250)</td><td class="num">$${bom.installTotal.toLocaleString()}</td></tr>`;
    html += `<tr class="total-row"><td colspan="4">Estimated Total</td><td class="num">$${bom.grandTotal.toLocaleString()}</td></tr>`;
    html += `</table>`;

    // RF Parameters
    html += `<h2>RF Parameters</h2>`;
    html += `<table><tr><th>Parameter</th><th>Value</th></tr>`;
    html += `<tr><td>Band</td><td>${settings.band || '?'} GHz</td></tr>`;
    html += `<tr><td>Scale</td><td>${settings.scale?.toFixed(3) || '?'} m/px</td></tr>`;
    html += `<tr><td>Path Loss Exponent (n)</td><td>${settings.n || '?'}</td></tr>`;
    html += `<tr><td>Heatmap Mode</td><td>${settings.heatMode || 'rssi'}</td></tr>`;
    html += `</table>`;

    html += `</body></html>`;

    const blob = new Blob([html], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    const w = window.open(url, '_blank');
    if (!w) {
      const a = document.createElement('a'); a.href = url; a.download = (projectName || 'report') + '.html'; a.click();
    }
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  return {
    gatherState, saveToLocal, loadFromLocal, deleteFromLocal, listLocalProjects,
    downloadJSON, uploadJSON, exportCSV, generateBOM, downloadReport
  };
})();
