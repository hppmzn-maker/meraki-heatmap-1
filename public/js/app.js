/* app.js — Main orchestrator V2: ties all modules together */
const App = (() => {
  let mode = 'add';
  let ctxApId = null;
  let chatHistory = [];
  let projectName = 'Untitled';
  let measureOverlay = null;
  let floorAnalysis = null; // AI-detected floor plan analysis

  const $ = id => document.getElementById(id);
  const mainEl = $('main');
  const canvas = $('heatmap-canvas');
  const wallCanvas = $('wall-canvas');
  const tooltip = $('tooltip');

  /* ---- PDF helpers ---- */
  function isPDF(file) {
    return file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
  }

  async function pdfToImageDataURL(file) {
    if (!window.pdfjsLib) throw new Error('PDF.js not loaded yet. Please try again.');
    const buf = await file.arrayBuffer();
    const pdf = await window.pdfjsLib.getDocument({ data: buf }).promise;
    const page = await pdf.getPage(1);
    const scale = 2;
    const vp = page.getViewport({ scale });
    const c = document.createElement('canvas');
    c.width = vp.width; c.height = vp.height;
    await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
    return c.toDataURL('image/png');
  }

  async function fileToImageDataURL(file) {
    if (isPDF(file)) return pdfToImageDataURL(file);
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = ev => resolve(ev.target.result);
      r.onerror = reject;
      r.readAsDataURL(file);
    });
  }

  function applyFloorImage(dataURL, fileName) {
    const floor = currentFloor();
    floor.imageData = dataURL;
    floor.imageFileName = fileName || 'floor-plan';
    $('floor-img').src = dataURL;
    $('floor-img').style.display = 'block';
    $('drop-hint').style.display = 'none';
    $('grid-bg').style.opacity = '0.03';
    // Show floating action bar
    const cab = $('canvas-action-bar');
    if (cab) cab.classList.add('visible');

    // Get image natural dimensions for AI analysis
    const img = new Image();
    img.onload = () => {
      floor.imageNaturalWidth = img.naturalWidth;
      floor.imageNaturalHeight = img.naturalHeight;
      // Auto-trigger AI floor plan analysis
      triggerFloorPlanAnalysis(img.naturalWidth, img.naturalHeight, fileName);
    };
    img.src = dataURL;
  }

  /* ---- Settings ---- */
  function gModel()   { return $('sel-model').value; }
  function gBand()    { return parseFloat($('sel-band').value); }
  function gN()       { return parseFloat($('sel-env').value); }
  function gScale()   { return parseInt($('rng-scale').value) / 100; }
  function gOpacity() { return parseInt($('rng-opacity').value) / 100; }
  function gHeatMode(){ return $('sel-heatmode').value; }
  function gPower()   {
    const el = $('rng-power');
    return el.dataset.auto === 'true' ? null : parseInt(el.value);
  }
  function gSnap() {
    return $('chk-snap')?.checked ? 40 : 0;
  }
  function setScale(mPerPx) {
    const val = Math.round(mPerPx * 100);
    const slider = $('rng-scale');
    const maxVal = parseInt(slider.max) || 50;
    slider.value = Math.max(1, Math.min(maxVal, val));
    $('out-scale').textContent = mPerPx.toFixed(2) + ' m/px';
    updateStatusBar();
    schedRedraw();
  }
  function setEnvironment(n) {
    const select = $('sel-env');
    // find closest option
    let best = select.options[0].value;
    let bestDiff = Infinity;
    for (const opt of select.options) {
      const diff = Math.abs(parseFloat(opt.value) - n);
      if (diff < bestDiff) { bestDiff = diff; best = opt.value; }
    }
    select.value = best;
    updateStatusBar();
    schedRedraw();
  }
  function getSettings() {
    return { scale: gScale(), n: gN(), band: gBand(), opacity: gOpacity(), model: gModel(), heatMode: gHeatMode() };
  }

  /* ---- Floor helpers ---- */
  function currentFloor() { return FloorManager.getActiveFloor(); }
  function currentAPs()   { return currentFloor()?.aps || []; }
  function currentWalls() { return currentFloor()?.walls || []; }

  /* ---- Init ---- */
  function init() {
    Heatmap.init(canvas);
    WallEditor.init(wallCanvas, () => {
      currentFloor().walls = WallEditor.getWalls();
      refreshWallList();
      schedRedraw();
      saveUndoState();
    });
    Inspector.init($('inspect-panel'));
    FloorManager.init(onFloorChange);

    bindEvents();
    resizeCanvas();
    renderFloorTabs();
    refreshList();
    updateStatusBar();
    new ResizeObserver(resizeCanvas).observe(mainEl);

    // Initial undo state
    saveUndoState();
  }

  /* ---- Floor change ---- */
  function onFloorChange() {
    const floor = currentFloor();
    if (!floor) return;
    WallEditor.setWalls(floor.walls);
    $('ap-layer').innerHTML = '';
    floor.aps.forEach(ap => {
      APManager.renderMarker(ap, mainEl, canvas, markerOpts());
    });
    const img = $('floor-img');
    if (floor.imageData) {
      img.src = floor.imageData;
      img.style.display = 'block';
      $('drop-hint').style.display = 'none';
      $('grid-bg').style.opacity = '0.03';
      const cab = $('canvas-action-bar');
      if (cab) cab.classList.add('visible');
    } else {
      img.style.display = 'none';
      $('drop-hint').style.display = '';
      $('grid-bg').style.opacity = '1';
      const cab = $('canvas-action-bar');
      if (cab) cab.classList.remove('visible');
    }
    renderFloorTabs();
    refreshList();
    refreshWallList();
    updateStatusBar();
    schedRedraw();
  }

  function markerOpts() {
    return {
      getMode: () => mode,
      getSnap: () => gSnap(),
      onRemove: removeAP,
      onRedraw: schedRedraw,
      onContext: showContext,
    };
  }

  /* ---- Heatmap ---- */
  function schedRedraw() {
    Heatmap.schedRedraw(() => {
      const result = Heatmap.draw(currentAPs(), currentWalls(), getSettings());
      updateStats(result.counts);
      updateKPIs();
      // Draw coverage radius circles if checkbox enabled
      if ($('chk-radius')?.checked) drawCoverageRadii();
      // Draw persistent measurements and calibration overlay
      drawOverlays();
    });
  }

  function drawOverlays() {
    const ctx2 = canvas.getContext('2d');
    const s = getSettings();
    // Persistent measurements
    Tools.drawMeasurements(ctx2, s.scale);
    // Calibration line
    const floor = currentFloor();
    if (floor.calibration) {
      Tools.drawCalibration(ctx2, floor.calibration);
    }
    // Floor dimensions (if calibrated)
    if (floor.calibration && canvas.width > 100 && canvas.height > 100) {
      const sc = floor.calibration.scaleMPerPx;
      const wm = (canvas.width * sc).toFixed(1);
      const hm = (canvas.height * sc).toFixed(1);
      ctx2.font = 'bold 10px Inter, sans-serif';
      ctx2.fillStyle = 'rgba(34,197,94,0.8)';
      ctx2.fillText(`${wm} m`, canvas.width / 2 - 20, 14);
      ctx2.save();
      ctx2.translate(10, canvas.height / 2);
      ctx2.rotate(-Math.PI / 2);
      ctx2.fillText(`${hm} m`, -15, 0);
      ctx2.restore();
    }
  }

  function showAnimatedMeasurements(analysis) {
    const existing = document.getElementById('animated-measures');
    if (existing) existing.remove();

    const d = analysis.dimensions || {};
    const b = analysis.building || {};
    const ap = analysis.apRecommendation || {};
    const wm = d.widthM || '?';
    const hm = d.heightM || '?';
    const area = d.areaM2 || '?';

    const el = document.createElement('div');
    el.id = 'animated-measures';
    el.innerHTML = `
      <div class="am-top">
        <div class="am-line am-h-line"></div>
        <div class="am-label am-h-label">${wm} m</div>
      </div>
      <div class="am-left">
        <div class="am-line am-v-line"></div>
        <div class="am-label am-v-label">${hm} m</div>
      </div>
      <div class="am-corner am-corner-tl"></div>
      <div class="am-corner am-corner-tr"></div>
      <div class="am-corner am-corner-bl"></div>
      <div class="am-corner am-corner-br"></div>
      <div class="am-info-card">
        <div class="am-info-title">📐 Floor Plan Measurements</div>
        <div class="am-info-row"><span>Dimensions</span><span>${wm} × ${hm} m</span></div>
        <div class="am-info-row"><span>Floor Area</span><span>${area} m²</span></div>
        ${b.type ? `<div class="am-info-row"><span>Building Type</span><span>${b.type}</span></div>` : ''}
        ${ap.totalNeeded ? `<div class="am-info-row"><span>Recommended</span><span>${ap.totalNeeded} × ${ap.primaryModel || 'AP'}</span></div>` : ''}
        <div class="am-info-hint">Click to dismiss</div>
      </div>
    `;
    mainEl.appendChild(el);

    setTimeout(() => {
      el.classList.add('am-fade-out');
      setTimeout(() => el.remove(), 600);
    }, 8000);
    el.addEventListener('click', () => {
      el.classList.add('am-fade-out');
      setTimeout(() => el.remove(), 600);
    });
  }

  function drawCoverageRadii() {
    const s = getSettings();
    const ctx2 = canvas.getContext('2d');
    for (const ap of currentAPs()) {
      const radiusPx = SignalModel.coverageRadiusPx(ap.tx, -65, s.n, s.band, s.scale, ap.antennaGain);
      ctx2.beginPath();
      ctx2.arc(ap.x, ap.y, radiusPx, 0, Math.PI * 2);
      ctx2.strokeStyle = 'rgba(99,102,241,0.5)';
      ctx2.lineWidth = 1.5;
      ctx2.setLineDash([6, 4]);
      ctx2.stroke();
      ctx2.setLineDash([]);
      // Label
      ctx2.fillStyle = 'rgba(99,102,241,0.7)';
      ctx2.font = '9px Inter, sans-serif';
      const rm = SignalModel.coverageRadiusM(ap.tx, -65, s.n, s.band, ap.antennaGain);
      ctx2.fillText(`${rm.toFixed(1)}m`, ap.x + radiusPx + 4, ap.y - 4);
    }
  }

  function updateStats(cnt) {
    const tot = cnt.reduce((a, b) => a + b, 1);
    ['st-ex','st-gd','st-fr','st-wk','st-no'].forEach((id, i) => {
      $(id).textContent = Math.round(cnt[i] / tot * 100) + '%';
    });
  }

  function updateKPIs() {
    const aps = currentAPs();
    $('kpi-aps').textContent = aps.length;
    $('kpi-walls').textContent = currentWalls().length;

    // Coverage quality
    const ex = $('st-ex').textContent;
    const gd = $('st-gd').textContent;
    const exN = parseInt(ex) || 0;
    const gdN = parseInt(gd) || 0;
    if (aps.length) {
      $('kpi-coverage').textContent = (exN + gdN) + '%';
      $('kpi-coverage').style.color = (exN + gdN) > 70 ? '#22c55e' : (exN + gdN) > 40 ? '#f59e0b' : '#ef4444';
    } else {
      $('kpi-coverage').textContent = '—';
      $('kpi-coverage').style.color = '';
    }

    // Channel conflicts
    const assignment = {};
    aps.forEach(ap => { if (ap.channel) assignment[ap.id] = ap.channel; });
    if (Object.keys(assignment).length) {
      const conflicts = ChannelPlanner.getConflicts(aps, assignment, currentWalls(), gScale(), gN(), gBand());
      $('kpi-channels').textContent = conflicts.length;
      $('kpi-channels').style.color = conflicts.length === 0 ? '#22c55e' : '#ef4444';
    } else {
      $('kpi-channels').textContent = '—';
      $('kpi-channels').style.color = '';
    }

    // Client density estimation
    updateClientSummary();
  }

  function updateClientSummary() {
    const density = parseFloat($('sel-density')?.value || 0);
    const el = $('client-summary');
    if (!el || !density || !currentAPs().length) {
      if (el) el.innerHTML = '';
      return;
    }
    const s = getSettings();
    const floorAreaM2 = canvas.width * s.scale * canvas.height * s.scale;
    const totalClients = Math.round(floorAreaM2 * density);
    const aps = currentAPs();
    const clientsPerAP = Math.ceil(totalClients / aps.length);
    let warnings = [];
    aps.forEach(ap => {
      const spec = APManager.AP_DB[ap.model];
      if (spec && spec.maxClients && clientsPerAP > spec.maxClients) {
        warnings.push(`${ap.model} (max ${spec.maxClients})`);
      }
    });
    let html = `Est. ${totalClients} clients · ${clientsPerAP}/AP`;
    if (warnings.length) {
      html += `<br><span style="color:#ef4444">⚠ Overloaded: ${[...new Set(warnings)].join(', ')}</span>`;
    }
    el.innerHTML = html;
  }

  function resizeCanvas() {
    canvas.width = mainEl.clientWidth;
    canvas.height = mainEl.clientHeight;
    WallEditor.resize(mainEl.clientWidth, mainEl.clientHeight);
    schedRedraw();
  }

  /* ---- Mode ---- */
  function setMode(m) {
    mode = m;
    document.querySelectorAll('.mbtn').forEach(b => b.classList.remove('active'));
    const btn = $('mbtn-' + m);
    if (btn) btn.classList.add('active');
    const cursorMap = { add: 'crosshair', move: 'grab', del: 'not-allowed', wall: 'crosshair', inspect: 'help', measure: 'crosshair', calibrate: 'crosshair' };
    mainEl.style.cursor = cursorMap[m] || 'crosshair';
    const labels = { add: 'Place AP', move: 'Move AP', del: 'Remove', wall: 'Draw Walls', inspect: 'Inspect', measure: 'Measure', calibrate: 'Calibrate' };
    $('mode-badge').textContent = labels[m] || m;
    wallCanvas.style.pointerEvents = m === 'wall' ? 'auto' : 'none';
    if (m !== 'inspect') Inspector.hide();
    if (m !== 'measure') { $('measure-panel').style.display = 'none'; Tools.endMeasure(); }
    if (m !== 'calibrate') { Tools.cancelCalibration(); }
  }

  /* ---- AP operations ---- */
  function placeAP(x, y) {
    const snap = gSnap();
    if (snap) { x = Math.round(x / snap) * snap; y = Math.round(y / snap) * snap; }
    const power = gPower();
    const ap = APManager.createAP(x, y, gModel(), power);
    if (!ap) return;
    currentFloor().aps.push(ap);
    APManager.renderMarker(ap, mainEl, canvas, markerOpts());
    refreshList();
    schedRedraw();
    saveUndoState();
  }

  function removeAP(id) {
    const floor = currentFloor();
    floor.aps = floor.aps.filter(a => a.id !== id);
    APManager.removeMarker(id);
    refreshList();
    schedRedraw();
    saveUndoState();
  }

  function clearAll() {
    const floor = currentFloor();
    if (floor.aps.length && !confirm('Remove all ' + floor.aps.length + ' APs and ' + floor.walls.length + ' walls?')) return;
    floor.aps = [];
    floor.walls = [];
    $('ap-layer').innerHTML = '';
    WallEditor.clearWalls();
    refreshList();
    refreshWallList();
    Heatmap.clear();
    updateKPIs();
    ['st-ex','st-gd','st-fr','st-wk','st-no'].forEach(id => $(id).textContent = '—');
    saveUndoState();
  }

  /* ---- Context menu ---- */
  function showContext(ap, e) {
    ctxApId = ap.id;
    const menu = $('ctx-menu');
    const spec = APManager.AP_DB[ap.model];
    $('ctx-title').textContent = ap.model + ' — ' + (spec?.desc || '');
    $('ctx-info-row').textContent = `TX: ${ap.tx} dBm · ${spec?.mimo || ''} MIMO · ${spec?.gen || ''}`;
    const rect = mainEl.getBoundingClientRect();
    menu.style.left = Math.min(e.clientX - rect.left, mainEl.clientWidth - 190) + 'px';
    menu.style.top = Math.min(e.clientY - rect.top, mainEl.clientHeight - 120) + 'px';
    menu.style.display = 'block';
  }

  /* ---- Sidebar lists ---- */
  function refreshList() {
    const aps = currentAPs();
    $('ap-count').textContent = aps.length;
    $('ap-badge').textContent = aps.length + ' AP' + (aps.length !== 1 ? 's' : '');
    const list = $('ap-list');
    list.innerHTML = '';
    if (!aps.length) {
      list.innerHTML = '<div style="font-size:11px;color:#475569;padding:6px 0">No APs placed yet</div>';
      return;
    }
    aps.forEach(ap => {
      const spec = APManager.AP_DB[ap.model] || {};
      const item = document.createElement('div');
      item.className = 'ap-item';
      item.innerHTML = `
        <div class="apdot" style="background:${ap.color}"></div>
        <div style="flex:1">
          <div class="ap-info">${ap.model}${ap.channel ? ' · Ch' + ap.channel : ''}</div>
          <div class="ap-sub">${ap.tx} dBm · ${spec.mimo || ''} · ${spec.gen || ''}</div>
        </div>
        <span class="rm-btn" title="Remove">&times;</span>`;
      item.querySelector('.rm-btn').onclick = () => removeAP(ap.id);
      list.appendChild(item);
    });
  }

  function refreshWallList() {
    const walls = currentWalls();
    $('wall-count').textContent = walls.length;
    const list = $('wall-list');
    if (!list) return;
    list.innerHTML = '';
    if (!walls.length) {
      list.innerHTML = '<div style="font-size:11px;color:#475569;padding:6px 0">No walls drawn</div>';
      return;
    }
    walls.forEach(w => {
      const item = document.createElement('div');
      item.className = 'wall-item';
      item.innerHTML = `
        <div class="wall-color" style="background:${w.color}"></div>
        <div class="wall-info">${SignalModel.WALL_MATERIALS[w.material]?.label || w.material} (${w.attenuation} dB)</div>
        <span class="rm-btn" title="Remove">&times;</span>`;
      item.querySelector('.rm-btn').onclick = () => {
        WallEditor.removeWall(w.id);
        currentFloor().walls = WallEditor.getWalls();
        refreshWallList();
        schedRedraw();
        saveUndoState();
      };
      list.appendChild(item);
    });
  }

  /* ---- Floor tabs ---- */
  function renderFloorTabs() {
    const tabs = $('floor-tabs');
    tabs.innerHTML = '';
    FloorManager.getFloors().forEach(f => {
      const tab = document.createElement('div');
      tab.className = 'floor-tab' + (f.id === currentFloor().id ? ' active' : '');
      tab.innerHTML = `${f.name}${FloorManager.getFloors().length > 1 ? '<span class="ft-close">&times;</span>' : ''}`;
      tab.onclick = e => {
        if (e.target.classList.contains('ft-close')) {
          if (confirm('Delete floor "' + f.name + '"?')) FloorManager.removeFloor(f.id);
        } else {
          currentFloor().walls = WallEditor.getWalls();
          FloorManager.setActiveFloor(f.id);
        }
      };
      tab.ondblclick = () => {
        const name = prompt('Rename floor:', f.name);
        if (name) FloorManager.renameFloor(f.id, name);
      };
      tabs.appendChild(tab);
    });
    $('sb-floor').textContent = currentFloor()?.name || 'Floor 1';
  }

  /* ---- Status bar ---- */
  function updateStatusBar() {
    $('sb-scale').textContent = 'Scale: ' + gScale().toFixed(2) + ' m/px';
    $('sb-band').textContent = 'Band: ' + gBand() + ' GHz';
    $('sb-env').textContent = 'Env: n=' + gN();
    const w = (canvas.width * gScale()).toFixed(1);
    const h = (canvas.height * gScale()).toFixed(1);
    $('sb-dimensions').textContent = w + 'm × ' + h + 'm';
  }

  /* ---- Toast ---- */
  function toast(msg, type = 'info') {
    const el = document.createElement('div');
    el.className = 'toast ' + type;
    el.textContent = msg;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 3500);
  }

  /* ---- Undo/Redo ---- */
  function saveUndoState() {
    const floor = currentFloor();
    if (!floor) return;
    Tools.pushState({
      aps: JSON.parse(JSON.stringify(floor.aps)),
      walls: JSON.parse(JSON.stringify(floor.walls)),
    });
  }

  function undo() {
    const state = Tools.undo();
    if (!state) { toast('Nothing to undo', 'info'); return; }
    const floor = currentFloor();
    floor.aps = state.aps;
    floor.walls = state.walls;
    WallEditor.setWalls(floor.walls);
    $('ap-layer').innerHTML = '';
    floor.aps.forEach(ap => APManager.renderMarker(ap, mainEl, canvas, markerOpts()));
    APManager.setIdCounter(floor.aps.reduce((max, a) => Math.max(max, a.id), 0));
    refreshList();
    refreshWallList();
    schedRedraw();
    toast('Undone', 'info');
  }

  function redo() {
    const state = Tools.redo();
    if (!state) { toast('Nothing to redo', 'info'); return; }
    const floor = currentFloor();
    floor.aps = state.aps;
    floor.walls = state.walls;
    WallEditor.setWalls(floor.walls);
    $('ap-layer').innerHTML = '';
    floor.aps.forEach(ap => APManager.renderMarker(ap, mainEl, canvas, markerOpts()));
    APManager.setIdCounter(floor.aps.reduce((max, a) => Math.max(max, a.id), 0));
    refreshList();
    refreshWallList();
    schedRedraw();
    toast('Redone', 'info');
  }

  /* ---- AI Floor Plan Analysis ---- */
  async function triggerFloorPlanAnalysis(imgW, imgH, fileName) {
    toast('AI analyzing floor plan dimensions...', 'info');
    updateFloorInfoPanel(null, true); // show loading
    try {
      const result = await AIClient.analyzeFloorplan({
        imageWidth: imgW, imageHeight: imgH,
        canvasWidth: canvas.width, canvasHeight: canvas.height,
        fileName: fileName || '',
      });
      if (result.error) { toast('Floor plan analysis: ' + result.error, 'error'); updateFloorInfoPanel(null, false); return; }
      floorAnalysis = result;
      currentFloor().floorAnalysis = result;

      // Auto-apply detected settings with validation
      if (result.rfParameters?.scaleMPerPx) {
        const s = result.rfParameters.scaleMPerPx;
        // Validate scale: must produce a reasonable floor dimension
        const estWidth = canvas.width * s;
        const estHeight = canvas.height * s;
        if (s >= 0.01 && s <= 0.5 && estWidth >= 5 && estWidth <= 200 && estHeight >= 5 && estHeight <= 200) {
          setScale(s);
        } else {
          // Fallback: assume 30m wide floor as default
          const fallback = 30 / canvas.width;
          setScale(fallback);
          toast('AI scale estimate was unrealistic, using default 30m width', 'info');
        }
      }
      if (result.rfParameters?.recommendedN) {
        const n = result.rfParameters.recommendedN;
        if (n >= 2 && n <= 5) {
          setEnvironment(n);
        }
      }

      updateFloorInfoPanel(result, false);
      showFloorAnalysisModal(result);
      showAnimatedMeasurements(result);
      toast('Floor plan analyzed! Scale & environment auto-calibrated.', 'success');
    } catch (e) {
      toast('Floor plan analysis failed: ' + e.message, 'error');
      updateFloorInfoPanel(null, false);
    }
  }

  function updateFloorInfoPanel(analysis, loading) {
    const panel = $('floor-info-panel');
    if (!panel) return;
    if (loading) {
      panel.style.display = 'block';
      panel.innerHTML = '<div class="fi-loading"><div class="spinner"></div> AI analyzing floor plan...</div>';
      return;
    }
    if (!analysis) { panel.style.display = 'none'; return; }
    panel.style.display = 'block';
    const d = analysis.dimensions || {};
    const b = analysis.building || {};
    const ap = analysis.apRecommendation || {};
    panel.innerHTML = `
      <div class="fi-row"><span class="fi-label">Building</span><span class="fi-val">${b.type || '—'}</span></div>
      <div class="fi-row"><span class="fi-label">Size</span><span class="fi-val">${d.widthM || '?'}m × ${d.heightM || '?'}m</span></div>
      <div class="fi-row"><span class="fi-label">Area</span><span class="fi-val">${d.areaM2 || '?'} m²</span></div>
      <div class="fi-row"><span class="fi-label">Ceiling</span><span class="fi-val">${b.ceilingHeightM || '?'}m</span></div>
      <div class="fi-row"><span class="fi-label">Rec. APs</span><span class="fi-val">${ap.totalNeeded || '?'} × ${ap.primaryModel || '—'}</span></div>
      <div class="fi-row"><span class="fi-label">Spacing</span><span class="fi-val">${ap.spacingM || '?'}m</span></div>
      <button class="btn btn-ai btn-sm" onclick="App.showFloorAnalysis()" style="width:100%;margin-top:6px;font-size:10px;padding:4px 8px">View Full Analysis</button>
      <button class="btn btn-ai btn-sm" onclick="App.aiSmartAutoPlan()" style="width:100%;margin-top:4px;font-size:10px;padding:4px 8px;background:#22c55e;border-color:#22c55e">⚡ Auto-Place APs (AI Guided)</button>`;
  }

  function showFloorAnalysisModal(analysis) {
    if (!analysis) { analysis = floorAnalysis; }
    if (!analysis) { toast('No floor plan analysis available. Upload a floor plan first.', 'info'); return; }

    const d = analysis.dimensions || {};
    const b = analysis.building || {};
    const rf = analysis.rfParameters || {};
    const wa = analysis.wallAnalysis || {};
    const ap = analysis.apRecommendation || {};
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';

    let html = `<div class="modal modal-lg"><h3>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#6366f1" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="9" y1="3" x2="9" y2="21"/></svg>
      AI Floor Plan Analysis</h3>`;

    // Summary
    if (analysis.summary) {
      html += `<div style="padding:10px 14px;background:rgba(99,102,241,.08);border-radius:8px;border-left:3px solid #6366f1;margin-bottom:16px;font-size:12px;color:#94a3b8;line-height:1.6">${analysis.summary}</div>`;
    }

    // Dimensions & Building Info
    html += `<div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:16px">`;
    html += `<div class="analysis-card">
      <div class="ac-title">📐 Dimensions</div>
      <div class="ac-big">${d.widthM || '?'} × ${d.heightM || '?'} m</div>
      <div class="ac-sub">Area: ${d.areaM2 || '?'} m² · Ceiling: ${b.ceilingHeightM || '?'}m</div>
    </div>`;
    html += `<div class="analysis-card">
      <div class="ac-title">🏢 Building Type</div>
      <div class="ac-big" style="font-size:18px;text-transform:capitalize">${b.type || 'Unknown'}</div>
      <div class="ac-sub">${b.description || ''}</div>
    </div>`;
    html += `</div>`;

    // RF Parameters
    html += `<div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;margin-bottom:16px">`;
    html += `<div class="analysis-card compact"><div class="ac-title">Scale</div><div class="ac-val">${rf.scaleMPerPx?.toFixed(3) || '?'} m/px</div></div>`;
    html += `<div class="analysis-card compact"><div class="ac-title">Path Loss (n)</div><div class="ac-val">${rf.recommendedN || '?'}</div></div>`;
    html += `<div class="analysis-card compact"><div class="ac-title">Band</div><div class="ac-val">${rf.recommendedBand || '5'} GHz</div></div>`;
    html += `</div>`;

    // Wall Analysis
    if (wa.wallTypes?.length) {
      html += `<div class="ac-section-title">🧱 Estimated Wall Composition</div>`;
      html += `<div style="display:flex;gap:6px;margin-bottom:16px;flex-wrap:wrap">`;
      wa.wallTypes.forEach(wt => {
        const matInfo = SignalModel.WALL_MATERIALS[wt.material] || {};
        html += `<div style="padding:6px 12px;background:#0a0e1a;border-radius:6px;font-size:11px;border-left:3px solid ${matInfo.color || '#475569'}">
          <b>${matInfo.label || wt.material}</b>: ${wt.percentage}% · ${matInfo.attenuation || '?'} dB loss</div>`;
      });
      html += `</div>`;
    }

    // AP Recommendation
    html += `<div class="ac-section-title">📡 AP Recommendation</div>`;
    html += `<div style="display:grid;grid-template-columns:1fr 1fr 1fr 1fr;gap:8px;margin-bottom:12px">`;
    html += `<div class="analysis-card compact"><div class="ac-title">Model</div><div class="ac-val">${ap.primaryModel || '?'}</div></div>`;
    html += `<div class="analysis-card compact"><div class="ac-title">Alt. Model</div><div class="ac-val">${ap.alternativeModel || '—'}</div></div>`;
    html += `<div class="analysis-card compact"><div class="ac-title">APs Needed</div><div class="ac-val" style="color:#22c55e;font-size:20px">${ap.totalNeeded || '?'}</div></div>`;
    html += `<div class="analysis-card compact"><div class="ac-title">Spacing</div><div class="ac-val">${ap.spacingM || '?'}m</div></div>`;
    html += `</div>`;
    if (ap.reasoning) {
      html += `<div style="font-size:11px;color:#94a3b8;padding:8px 12px;background:#0a0e1a;border-radius:6px;margin-bottom:12px;line-height:1.5">${ap.reasoning}</div>`;
    }

    // Placement Details
    if (ap.placements?.length) {
      html += `<div class="ac-section-title">📍 Suggested Placements (${ap.placements.length} APs)</div>`;
      html += `<div style="max-height:180px;overflow-y:auto;margin-bottom:16px">`;
      ap.placements.forEach((p, i) => {
        html += `<div style="padding:6px 10px;margin-bottom:3px;border-radius:6px;background:#0a0e1a;font-size:11px;display:flex;align-items:center;gap:8px">
          <span style="color:#6366f1;font-weight:700;min-width:24px">#${i + 1}</span>
          <span style="color:#94a3b8;flex:1">${p.model || ap.primaryModel} · ${p.zone || 'Zone ' + (i + 1)}</span>
          <span style="color:#475569;font-size:10px">r≈${p.coverageRadiusM || '?'}m</span>
        </div>`;
      });
      html += `</div>`;
    }

    html += `<div class="modal-btns">
      <button class="btn" style="width:auto;padding:8px 20px;background:#22c55e;color:#fff;border-color:#22c55e" onclick="App.aiSmartAutoPlan(); this.closest('.modal-overlay').remove()">⚡ Auto-Place APs</button>
      <button class="btn" style="width:auto;padding:8px 20px;background:#6366f1;color:#fff;border-color:#6366f1" onclick="this.closest('.modal-overlay').remove()">Close</button>
    </div></div>`;

    overlay.innerHTML = html;
    overlay.addEventListener('click', e => { if (e.target === overlay) overlay.remove(); });
    document.body.appendChild(overlay);
  }

  /* ---- AI Actions ---- */
  async function aiAutoPlan() {
    const s = getSettings();
    toast('AI Auto-Planner analyzing floor...', 'info');
    try {
      const result = await AIClient.autoPlan({
        floorWidth: canvas.width, floorHeight: canvas.height,
        scale: s.scale, environment: s.n, band: s.band,
        targetCoverage: -65, preferredModel: s.model,
        walls: currentWalls(), existingAPs: currentAPs(),
        floorAnalysis: floorAnalysis || currentFloor().floorAnalysis || null,
      });
      if (result.error) { toast(result.error, 'error'); return; }
      if (result.aps?.length) {
        for (let i = 0; i < result.aps.length; i++) {
          await new Promise(r => setTimeout(r, 250));
          const a = result.aps[i];
          const ap = APManager.createAP(
            Math.min(Math.max(a.x, 20), canvas.width - 20),
            Math.min(Math.max(a.y, 20), canvas.height - 20),
            a.model || s.model
          );
          if (ap) {
            if (a.zone) ap.zone = a.zone;
            if (a.coverageRadiusM) ap.coverageRadiusM = parseFloat(a.coverageRadiusM);
            currentFloor().aps.push(ap);
            APManager.renderMarker(ap, mainEl, canvas, markerOpts());
            schedRedraw();
          }
        }
        refreshList();
        saveUndoState();
        // Show coverage analysis if available
        if (result.coverageAnalysis) {
          toast(`AI placed ${result.aps.length} APs. Est. coverage: ${result.coverageAnalysis.estimatedCoveragePercent || '?'}%`, 'success');
        } else {
          toast(`AI placed ${result.aps.length} APs. ${result.summary || ''}`, 'success');
        }
      } else {
        toast(result.raw || result.summary || 'AI returned no placements', 'info');
      }
    } catch (e) { toast('AI Auto-Plan failed: ' + e.message, 'error'); }
  }

  async function aiSmartAutoPlan() {
    // Use floorAnalysis placements directly if available, with enhanced accuracy
    const analysis = floorAnalysis || currentFloor().floorAnalysis;
    if (!analysis?.apRecommendation?.placements?.length) {
      // Fall back to regular auto-plan
      return aiAutoPlan();
    }

    const placements = analysis.apRecommendation.placements;
    const model = analysis.apRecommendation.primaryModel || gModel();
    toast(`AI placing ${placements.length} APs based on floor plan analysis...`, 'info');

    for (let i = 0; i < placements.length; i++) {
      await new Promise(r => setTimeout(r, 300));
      const p = placements[i];
      const x = Math.min(Math.max(p.x, 20), canvas.width - 20);
      const y = Math.min(Math.max(p.y, 20), canvas.height - 20);
      const ap = APManager.createAP(x, y, p.model || model);
      if (ap) {
        ap.zone = p.zone || '';
        ap.coverageRadiusM = p.coverageRadiusM ? parseFloat(p.coverageRadiusM) : null;
        currentFloor().aps.push(ap);
        APManager.renderMarker(ap, mainEl, canvas, markerOpts());
        schedRedraw();
      }
    }
    refreshList();
    saveUndoState();

    // Compute actual coverage analysis
    const s = getSettings();
    const coverageData = SignalModel.analyzeFloorCoverage(
      currentAPs(), currentWalls(), canvas.width, canvas.height, s.scale, s.n, s.band
    );
    toast(`AI placed ${placements.length} APs. Coverage: ${coverageData.coveragePercent}% · Voice-ready: ${coverageData.voiceReadyPercent}%`, 'success');
  }

  async function aiOptimize() {
    const s = getSettings();
    const stats = {};
    ['st-ex','st-gd','st-fr','st-wk','st-no'].forEach((id, i) => {
      stats[['excellent','good','fair','weak','none'][i]] = $(id).textContent;
    });
    toast('AI analyzing design...', 'info');
    try {
      const result = await AIClient.optimize({
        aps: currentAPs(), walls: currentWalls(),
        floorWidth: canvas.width, floorHeight: canvas.height,
        scale: s.scale, environment: s.n, band: s.band, coverageStats: stats,
      });
      if (result.error) { toast(result.error, 'error'); return; }
      showOptimizationResults(result);
    } catch (e) { toast('AI Optimize failed: ' + e.message, 'error'); }
  }

  function showOptimizationResults(result) {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    let html = `<div class="modal"><h3>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#8b5cf6" stroke-width="2"><path d="M12 2a4 4 0 014 4v1a2 2 0 012 2v1a3 3 0 01-3 3H9a3 3 0 01-3-3V9a2 2 0 012-2V6a4 4 0 014-4z"/></svg>
      AI Optimization Report</h3>`;
    if (result.score !== undefined) {
      const color = result.score > 70 ? '#22c55e' : result.score > 40 ? '#f59e0b' : '#ef4444';
      html += `<div style="font-size:36px;font-weight:800;color:${color};margin:8px 0">${result.score}<span style="font-size:16px;color:#475569">/100</span></div>`;
    }
    if (result.summary) html += `<p style="font-size:12px;color:#94a3b8;margin-bottom:16px;line-height:1.6">${result.summary}</p>`;
    if (result.issues?.length) {
      html += `<div style="font-size:10px;font-weight:700;color:#475569;text-transform:uppercase;letter-spacing:.06em;margin-bottom:6px">Issues</div>`;
      result.issues.forEach(i => {
        const colors = { high: '#ef4444', medium: '#f59e0b', low: '#6366f1' };
        html += `<div style="padding:6px 10px;margin-bottom:4px;border-radius:6px;background:#0a0e1a;font-size:11px;border-left:3px solid ${colors[i.severity] || '#475569'}">
          <b style="color:${colors[i.severity]||'#94a3b8'}">${i.type}</b>: ${i.description}</div>`;
      });
    }
    if (result.suggestions?.length) {
      html += `<div style="font-size:10px;font-weight:700;color:#475569;text-transform:uppercase;letter-spacing:.06em;margin:12px 0 6px">Suggestions</div>`;
      result.suggestions.forEach(s => {
        html += `<div style="padding:6px 10px;margin-bottom:4px;border-radius:6px;background:#0a0e1a;font-size:11px">
          <b style="color:#22c55e">${s.action}</b>: ${s.detail}</div>`;
      });
    }
    if (result.raw) html += `<pre style="font-size:11px;white-space:pre-wrap;color:#94a3b8;max-height:200px;overflow-y:auto;margin-top:12px;background:#0a0e1a;padding:10px;border-radius:6px">${result.raw}</pre>`;
    html += `<div class="modal-btns"><button class="btn" style="width:auto;padding:8px 24px;background:#6366f1;color:#fff;border-color:#6366f1" onclick="this.closest('.modal-overlay').remove()">Close</button></div></div>`;
    overlay.innerHTML = html;
    overlay.addEventListener('click', e => { if (e.target === overlay) overlay.remove(); });
    document.body.appendChild(overlay);
  }

  async function aiDetectWalls() {
    toast('AI analyzing floor plan for walls...', 'info');
    try {
      const s = getSettings();
      const result = await AIClient.detectWalls({
        floorWidth: canvas.width, floorHeight: canvas.height,
        scale: s.scale,
        floorAnalysis: floorAnalysis || currentFloor().floorAnalysis || null,
      });
      if (result.error) { toast(result.error, 'error'); return; }
      if (result.walls?.length) {
        if (result.pixelCoords) {
          // Walls are already in pixel coordinates
          result.walls.forEach(w => {
            const material = w.material || 'drywall';
            const matInfo = SignalModel.WALL_MATERIALS[material] || SignalModel.WALL_MATERIALS.drywall;
            WallEditor.addWallPixel(w.x1, w.y1, w.x2, w.y2, material, matInfo.attenuation);
          });
        } else {
          // Legacy: normalized 0-100 percentage coordinates
          WallEditor.addWallsFromAI(result.walls, canvas.width, canvas.height);
        }
        currentFloor().walls = WallEditor.getWalls();
        refreshWallList();
        schedRedraw();
        saveUndoState();
        toast(`AI detected ${result.walls.length} walls. ${result.description || ''}`, 'success');
      } else {
        toast(result.raw || 'Could not detect walls', 'info');
      }
    } catch (e) { toast('Wall detection failed: ' + e.message, 'error'); }
  }

  async function aiCoverageGap() {
    const s = getSettings();
    const stats = {};
    ['st-ex','st-gd','st-fr','st-wk','st-no'].forEach((id, i) => {
      stats[['excellent','good','fair','weak','none'][i]] = $(id).textContent;
    });
    if (!currentAPs().length) { toast('Place some APs first', 'info'); return; }
    toast('AI analyzing coverage gaps...', 'info');
    try {
      const result = await AIClient.coverageGap({
        aps: currentAPs(), walls: currentWalls(),
        floorWidth: canvas.width, floorHeight: canvas.height,
        scale: s.scale, environment: s.n, band: s.band, coverageStats: stats,
      });
      if (result.error) { toast(result.error, 'error'); return; }
      showOptimizationResults({ ...result, summary: result.summary || result.analysis });
    } catch (e) { toast('Coverage gap analysis failed: ' + e.message, 'error'); }
  }

  /* ---- Channel Planning ---- */
  function runChannelPlanner() {
    const aps = currentAPs();
    if (!aps.length) { toast('No APs to assign channels', 'info'); return; }
    const s = getSettings();
    const assignment = ChannelPlanner.assignChannels(aps, currentWalls(), s.scale, s.n, s.band);
    aps.forEach(ap => {
      ap.channel = assignment[ap.id] || null;
      APManager.updateMarkerChannel(ap.id, ap.channel);
    });
    const conflicts = ChannelPlanner.getConflicts(aps, assignment, currentWalls(), s.scale, s.n, s.band);
    refreshList();
    updateKPIs();
    saveUndoState();
    toast(`Channels assigned. ${conflicts.length ? conflicts.length + ' conflicts.' : 'No conflicts!'}`, conflicts.length ? 'info' : 'success');
  }

  /* ---- Chat ---- */
  let pendingCommand = null;

  function toggleChat() {
    $('chat-panel').classList.toggle('open');
  }

  function simpleMarkdown(text) {
    if (!text) return '';
    return text
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
      .replace(/\*(.+?)\*/g, '<i>$1</i>')
      .replace(/`(.+?)`/g, '<code>$1</code>')
      .replace(/^- (.+)$/gm, '• $1')
      .replace(/\n/g, '<br>');
  }

  function executeChatCommand(cmd) {
    if (!cmd || !cmd.action) return;
    if (cmd.action === 'place_aps' && cmd.params?.aps?.length) {
      cmd.params.aps.forEach(a => {
        const model = a.model || gModel();
        if (APManager.AP_DB[model]) {
          placeAP(a.x, a.y);
          // Override model on the last placed AP
          const lastAp = currentAPs()[currentAPs().length - 1];
          if (lastAp && lastAp.model !== model) {
            const spec = APManager.AP_DB[model];
            lastAp.model = model;
            lastAp.tx = spec.tx;
            lastAp.antennaGain = spec.antennaGain || 0;
            lastAp.color = spec.color;
            APManager.removeMarker(lastAp.id);
            APManager.renderMarker(lastAp, mainEl, canvas, markerOpts());
          }
        }
      });
      refreshList();
      schedRedraw();
      saveUndoState();
      toast(`Placed ${cmd.params.aps.length} AP(s) via AI`, 'success');
    } else if (cmd.action === 'remove_all') {
      clearAll();
      toast('All APs removed via AI', 'info');
    } else if (cmd.action === 'replace_model' && cmd.params?.from && cmd.params?.to) {
      const spec = APManager.AP_DB[cmd.params.to];
      if (!spec) { toast('Unknown model: ' + cmd.params.to, 'error'); return; }
      currentAPs().forEach(ap => {
        if (ap.model === cmd.params.from) {
          ap.model = cmd.params.to;
          ap.tx = spec.tx;
          ap.antennaGain = spec.antennaGain || 0;
          ap.color = spec.color;
          APManager.removeMarker(ap.id);
          APManager.renderMarker(ap, mainEl, canvas, markerOpts());
        }
      });
      refreshList();
      schedRedraw();
      saveUndoState();
      toast(`Replaced ${cmd.params.from} → ${cmd.params.to}`, 'success');
    } else if (cmd.action === 'optimize') {
      aiOptimize();
    }
  }

  async function sendChat() {
    const input = $('chat-input');
    const msg = input.value.trim();
    if (!msg) return;
    input.value = '';
    chatHistory.push({ role: 'user', content: msg });
    renderChatMessages();

    const msgArea = $('chat-messages');
    const loading = document.createElement('div');
    loading.className = 'ai-loading';
    loading.innerHTML = 'Thinking<div class="dots"><span>.</span><span>.</span><span>.</span></div>';
    msgArea.appendChild(loading);
    msgArea.scrollTop = msgArea.scrollHeight;

    try {
      const ctx = {
        apCount: currentAPs().length,
        aps: currentAPs().map(a => ({ model: a.model, tx: a.tx, antennaGain: a.antennaGain, channel: a.channel })),
        wallCount: currentWalls().length,
        floorCount: FloorManager.getFloors().length,
        canvasSize: `${canvas.width}x${canvas.height}`,
        scale: gScale(), band: gBand(), environment: gN(),
      };
      const result = await AIClient.chat(chatHistory, ctx);
      loading.remove();

      if (result.command && result.command.type === 'command') {
        pendingCommand = result.command;
        const summary = result.reply || result.command.summary || 'AI action ready';
        chatHistory.push({ role: 'assistant', content: summary, command: result.command });
      } else {
        chatHistory.push({ role: 'assistant', content: result.error ? 'Error: ' + result.error : result.reply });
      }
    } catch (e) {
      loading.remove();
      chatHistory.push({ role: 'assistant', content: 'Error: ' + e.message });
    }
    renderChatMessages();
  }

  function renderChatMessages() {
    const msgArea = $('chat-messages');
    msgArea.innerHTML = '';
    chatHistory.forEach((m, i) => {
      const div = document.createElement('div');
      div.className = 'chat-msg ' + (m.role === 'user' ? 'user' : 'ai');
      if (m.role === 'user') {
        div.textContent = m.content;
      } else {
        div.innerHTML = simpleMarkdown(m.content);
      }
      msgArea.appendChild(div);

      // Command confirmation card
      if (m.command && m.command.action && i === chatHistory.length - 1) {
        const card = document.createElement('div');
        card.className = 'chat-cmd-card';
        const action = m.command.action;
        const label = action === 'place_aps' ? `Place ${m.command.params?.aps?.length || '?'} AP(s)`
          : action === 'replace_model' ? `Replace ${m.command.params?.from} → ${m.command.params?.to}`
          : action === 'remove_all' ? 'Remove All APs'
          : action === 'optimize' ? 'Run Optimization'
          : action;
        card.innerHTML = `<span style="font-size:11px;color:#94a3b8">AI Action:</span>
          <b style="color:#22c55e;font-size:12px">${label}</b>
          <div style="display:flex;gap:6px;margin-top:6px">
            <button class="chat-cmd-apply" style="flex:1;padding:5px 10px;border:none;border-radius:4px;background:#22c55e;color:#fff;font-weight:600;cursor:pointer;font-size:11px">✓ Apply</button>
            <button class="chat-cmd-dismiss" style="flex:1;padding:5px 10px;border:none;border-radius:4px;background:#334155;color:#94a3b8;cursor:pointer;font-size:11px">✗ Dismiss</button>
          </div>`;
        card.querySelector('.chat-cmd-apply').onclick = () => {
          executeChatCommand(m.command);
          card.innerHTML = '<span style="color:#22c55e;font-size:11px">✓ Applied</span>';
          pendingCommand = null;
        };
        card.querySelector('.chat-cmd-dismiss').onclick = () => {
          card.innerHTML = '<span style="color:#94a3b8;font-size:11px">Dismissed</span>';
          pendingCommand = null;
        };
        msgArea.appendChild(card);
      }
    });
    msgArea.scrollTop = msgArea.scrollHeight;
  }

  /* ---- Project I/O ---- */
  function saveProject() {
    const name = prompt('Project name:', projectName);
    if (!name) return;
    projectName = name;
    currentFloor().walls = WallEditor.getWalls();
    const state = ProjectIO.gatherState(FloorManager.getFloors(), getSettings());
    state.projectName = name;
    ProjectIO.saveToLocal(name, state);
    toast('Project saved: ' + name, 'success');
  }

  function loadProject() {
    const projects = ProjectIO.listLocalProjects();
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    let html = `<div class="modal"><h3>Load Project</h3>`;
    if (projects.length) {
      projects.forEach(p => {
        html += `<div class="ap-item" style="cursor:pointer;margin-bottom:4px" data-name="${p.name}">
          <div style="flex:1"><div class="ap-info">${p.name}</div><div class="ap-sub">${new Date(p.modified).toLocaleString()}</div></div>
          <span class="rm-btn" data-del="${p.name}" title="Delete">&times;</span></div>`;
      });
    } else {
      html += `<div style="font-size:12px;color:#475569;padding:16px 0;text-align:center">No saved projects</div>`;
    }
    html += `<div class="modal-btns">
      <button class="btn" id="load-file-btn" style="width:auto;padding:8px 16px">Load from File</button>
      <button class="btn" style="width:auto;padding:8px 16px" onclick="this.closest('.modal-overlay').remove()">Cancel</button>
    </div></div>`;
    overlay.innerHTML = html;
    overlay.addEventListener('click', e => {
      const del = e.target.dataset.del;
      if (del) {
        e.stopPropagation();
        if (confirm('Delete project "' + del + '"?')) {
          ProjectIO.deleteFromLocal(del);
          overlay.remove();
          loadProject();
        }
        return;
      }
      const item = e.target.closest('[data-name]');
      if (item && !e.target.dataset.del) {
        overlay.remove();
        const state = ProjectIO.loadFromLocal(item.dataset.name);
        if (state) applyLoadedState(state);
      }
      if (e.target === overlay) overlay.remove();
    });
    overlay.querySelector('#load-file-btn').onclick = async () => {
      overlay.remove();
      const state = await ProjectIO.uploadJSON();
      if (state) applyLoadedState(state);
    };
    document.body.appendChild(overlay);
  }

  function applyLoadedState(state) {
    if (!state) return;
    if (state.projectName) projectName = state.projectName;
    if (state.settings) {
      if (state.settings.model) $('sel-model').value = state.settings.model;
      if (state.settings.band) $('sel-band').value = state.settings.band;
      if (state.settings.n) $('sel-env').value = state.settings.n;
      if (state.settings.scale) $('rng-scale').value = Math.round(state.settings.scale * 100);
      if (state.settings.opacity) $('rng-opacity').value = Math.round(state.settings.opacity * 100);
      $('out-scale').textContent = (state.settings.scale || 0.1).toFixed(2) + ' m/px';
      $('out-opacity').textContent = Math.round((state.settings.opacity || 0.65) * 100) + '%';
    }
    if (state.floors?.length) {
      FloorManager.setFloors(state.floors);
      const maxApId = state.floors.reduce((max, f) => Math.max(max, ...f.aps.map(a => a.id || 0)), 0);
      APManager.setIdCounter(maxApId);
      // Restore antenna gain for existing APs
      state.floors.forEach(f => {
        f.aps.forEach(ap => {
          if (ap.antennaGain === undefined) {
            const spec = APManager.AP_DB[ap.model];
            ap.antennaGain = spec ? spec.antennaGain : 0;
          }
        });
      });
    }
    // Restore measurements
    if (state.measurements) Tools.setMeasurements(state.measurements);
    onFloorChange();
    updateStatusBar();
    saveUndoState();
    toast('Project loaded: ' + (state.projectName || 'Untitled'), 'success');
  }

  function generateBOM() {
    const floors = FloorManager.getFloors();
    const totalAPs = floors.reduce((s, f) => s + f.aps.length, 0);
    if (!totalAPs) { toast('No APs to generate BOM', 'info'); return; }
    const bom = ProjectIO.generateBOM(floors);

    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    let html = `<div class="modal"><h3>Bill of Materials</h3>`;
    html += `<table style="width:100%;font-size:12px;border-collapse:collapse">
      <tr style="border-bottom:1px solid #1a2438"><th style="text-align:left;padding:6px;color:#475569">Model</th><th style="text-align:left;padding:6px;color:#475569">Description</th><th style="text-align:right;padding:6px;color:#475569">Qty</th><th style="text-align:right;padding:6px;color:#475569">Unit</th><th style="text-align:right;padding:6px;color:#475569">Total</th></tr>`;
    bom.items.forEach(i => {
      html += `<tr style="border-bottom:1px solid #1a2438"><td style="padding:6px">${i.model}</td><td style="padding:6px;color:#94a3b8">${i.desc}</td><td style="text-align:right;padding:6px">${i.qty}</td><td style="text-align:right;padding:6px">$${i.price.toLocaleString()}</td><td style="text-align:right;padding:6px;font-weight:600">$${i.lineTotal.toLocaleString()}</td></tr>`;
    });
    html += `<tr style="border-top:2px solid #475569"><td colspan="4" style="padding:6px;font-weight:700">Hardware</td><td style="text-align:right;padding:6px;font-weight:700">$${bom.hardwareTotal.toLocaleString()}</td></tr>`;
    html += `<tr><td colspan="4" style="padding:6px;color:#94a3b8">Meraki License (${bom.totalAPs} × $150/yr)</td><td style="text-align:right;padding:6px">$${bom.licenseTotal.toLocaleString()}</td></tr>`;
    html += `<tr><td colspan="4" style="padding:6px;color:#94a3b8">Installation (${bom.totalAPs} × $250)</td><td style="text-align:right;padding:6px">$${bom.installTotal.toLocaleString()}</td></tr>`;
    html += `<tr style="border-top:2px solid #6366f1"><td colspan="4" style="padding:6px;font-weight:800;color:#6366f1">Estimated Total</td><td style="text-align:right;padding:6px;font-weight:800;color:#6366f1;font-size:14px">$${bom.grandTotal.toLocaleString()}</td></tr>`;
    html += `</table>`;
    html += `<div class="modal-btns"><button class="btn" style="width:auto;padding:8px 16px" onclick="this.closest('.modal-overlay').remove()">Close</button></div></div>`;
    overlay.innerHTML = html;
    overlay.addEventListener('click', e => { if (e.target === overlay) overlay.remove(); });
    document.body.appendChild(overlay);
  }

  function exportCSV() {
    const floors = FloorManager.getFloors();
    if (!floors.some(f => f.aps.length)) { toast('No APs to export', 'info'); return; }
    ProjectIO.exportCSV(floors);
    toast('CSV downloaded', 'success');
  }

  async function exportPDF() {
    const floors = FloorManager.getFloors();
    if (!floors.some(f => f.aps.length)) { toast('Place APs before generating PDF', 'info'); return; }
    if (!window.jspdf) { toast('jsPDF library not loaded yet. Try again.', 'error'); return; }

    // Show customization modal
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = `<div class="modal" style="max-width:440px">
      <h3>📄 Export Customer-Ready PDF Report</h3>
      <div style="display:grid;gap:8px;margin:12px 0">
        <label style="font-size:11px;color:#94a3b8">Company Name</label>
        <input id="pdf-company" class="inp" value="VGC Technology Pte Ltd" placeholder="Your Company">
        <label style="font-size:11px;color:#94a3b8">Customer / Client Name</label>
        <input id="pdf-customer" class="inp" value="" placeholder="Client Organization">
        <label style="font-size:11px;color:#94a3b8">Project Name</label>
        <input id="pdf-project" class="inp" value="${projectName || ''}">
        <label style="font-size:11px;color:#94a3b8">Project Reference / Number</label>
        <input id="pdf-ref" class="inp" value="" placeholder="PRJ-001">
        <label style="font-size:11px;color:#94a3b8">Site Address</label>
        <input id="pdf-site" class="inp" value="" placeholder="Building address">
        <label style="font-size:11px;color:#94a3b8">Surveyor / Engineer</label>
        <input id="pdf-engineer" class="inp" value="" placeholder="Your Name">
        <label style="font-size:11px;color:#94a3b8">Notes / Special Requirements</label>
        <textarea id="pdf-notes" class="inp" rows="2" placeholder="e.g. Coverage for 200 users, VoIP priority..." style="resize:vertical;font-family:var(--font)"></textarea>
      </div>
      <div class="modal-btns">
        <button class="btn" id="pdf-go" style="width:auto;padding:8px 24px;background:linear-gradient(135deg,#dc2626,#b91c1c);color:#fff;font-weight:700">📄 Generate PDF</button>
        <button class="btn" style="width:auto;padding:8px 16px" onclick="this.closest('.modal-overlay').remove()">Cancel</button>
      </div>
    </div>`;
    document.body.appendChild(overlay);

    overlay.querySelector('#pdf-go').onclick = async () => {
      const companyName = overlay.querySelector('#pdf-company').value;
      const customerName = overlay.querySelector('#pdf-customer').value;
      const pName = overlay.querySelector('#pdf-project').value || projectName;
      const projectNumber = overlay.querySelector('#pdf-ref').value;
      const siteAddress = overlay.querySelector('#pdf-site').value;
      const engineerName = overlay.querySelector('#pdf-engineer').value;
      const notes = overlay.querySelector('#pdf-notes').value;
      overlay.remove();

      toast('Generating comprehensive PDF report...', 'info');
      try {
        const s = getSettings();
        const density = parseFloat($('sel-density')?.value || 0);
        const floorAreaM2 = canvas.width * s.scale * canvas.height * s.scale;
        const totalClients = density ? Math.round(floorAreaM2 * density) : 0;

        const filename = await PDFReport.generateAndDownload({
          projectName: pName, companyName, customerName, projectNumber,
          siteAddress, engineerName, notes,
          floors, settings: s,
          heatmapCanvas: canvas, floorImg: $('floor-img'),
          floorAnalysis,
          clientDensity: density,
          totalClients,
        });
        toast('PDF downloaded: ' + filename, 'success');
      } catch (err) {
        console.error('PDF generation error:', err);
        toast('PDF error: ' + err.message, 'error');
      }
    };
    overlay.addEventListener('click', e => { if (e.target === overlay) overlay.remove(); });
  }

  function generateReport() {
    const stats = {};
    ['st-ex','st-gd','st-fr','st-wk','st-no'].forEach((id, i) => {
      stats[['excellent','good','fair','weak','none'][i]] = $(id).textContent;
    });
    const heatmapImg = Heatmap.toDataURL();
    const s = getSettings();
    // Compute per-AP coverage analysis
    const aps = currentAPs();
    const walls = currentWalls();
    const perApAnalysis = aps.map(ap => SignalModel.analyzeAPCoverage(ap, aps, walls, s.scale, s.n, s.band));
    const floorCoverage = aps.length ? SignalModel.analyzeFloorCoverage(aps, walls, canvas.width, canvas.height, s.scale, s.n, s.band) : null;
    ProjectIO.downloadReport(projectName, FloorManager.getFloors(), stats, heatmapImg, {
      perApAnalysis,
      floorCoverage,
      floorAnalysis: floorAnalysis || currentFloor().floorAnalysis || null,
      settings: s,
    });
    toast('Report opened in new tab', 'success');
  }

  async function generateDetailedReport() {
    const aps = currentAPs();
    if (!aps.length) { toast('Place APs first', 'info'); return; }
    const s = getSettings();
    const stats = {};
    ['st-ex','st-gd','st-fr','st-wk','st-no'].forEach((id, i) => {
      stats[['excellent','good','fair','weak','none'][i]] = $(id).textContent;
    });
    toast('Generating AI detailed coverage report...', 'info');
    try {
      const report = await AIClient.coverageReport({
        aps: aps, walls: currentWalls(),
        floorWidth: canvas.width, floorHeight: canvas.height,
        scale: s.scale, environment: s.n, band: s.band,
        coverageStats: stats,
        floorAnalysis: floorAnalysis || currentFloor().floorAnalysis || null,
      });
      if (report.error) { toast(report.error, 'error'); return; }
      showDetailedReportModal(report);
    } catch (e) { toast('Report generation failed: ' + e.message, 'error'); }
  }

  function showDetailedReportModal(report) {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    let html = `<div class="modal modal-lg"><h3>📋 Detailed Coverage Report</h3>`;

    // Grade & Score
    const scoreColor = (report.overallScore || 0) > 70 ? '#22c55e' : (report.overallScore || 0) > 40 ? '#f59e0b' : '#ef4444';
    html += `<div style="display:flex;align-items:center;gap:16px;margin-bottom:16px">
      <div style="font-size:48px;font-weight:800;color:${scoreColor}">${report.overallScore || '?'}<span style="font-size:16px;color:#475569">/100</span></div>
      <div style="font-size:24px;font-weight:700;color:${scoreColor}">${report.gradeLabel || ''}</div>
    </div>`;

    // Executive Summary
    if (report.executiveSummary) {
      html += `<div style="padding:12px 14px;background:rgba(99,102,241,.08);border-radius:8px;border-left:3px solid #6366f1;margin-bottom:16px;font-size:12px;color:#94a3b8;line-height:1.6">${report.executiveSummary}</div>`;
    }

    // Compliance
    if (report.compliance) {
      html += `<div class="ac-section-title">✅ Compliance Check</div>`;
      html += `<div style="display:flex;gap:8px;margin-bottom:16px">`;
      ['voice','video','data'].forEach(type => {
        const pass = report.compliance[type];
        html += `<div style="padding:6px 14px;border-radius:6px;background:${pass ? 'rgba(34,197,94,.1)' : 'rgba(239,68,68,.1)'};border:1px solid ${pass ? '#22c55e' : '#ef4444'};font-size:12px;font-weight:600;color:${pass ? '#22c55e' : '#ef4444'}">${type.charAt(0).toUpperCase() + type.slice(1)}: ${pass ? 'PASS' : 'FAIL'}</div>`;
      });
      html += `</div>`;
      if (report.compliance.details) html += `<div style="font-size:11px;color:#94a3b8;margin-bottom:16px;line-height:1.5">${report.compliance.details}</div>`;
    }

    // Per-AP Analysis
    if (report.perApAnalysis?.length) {
      html += `<div class="ac-section-title">📡 Per-AP Analysis</div>`;
      html += `<div style="max-height:200px;overflow-y:auto;margin-bottom:16px">`;
      report.perApAnalysis.forEach(a => {
        const qColor = { excellent: '#22c55e', good: '#90d830', fair: '#f59e0b', poor: '#ef4444' }[a.quality] || '#475569';
        html += `<div style="padding:8px 10px;margin-bottom:3px;border-radius:6px;background:#0a0e1a;font-size:11px;border-left:3px solid ${qColor}">
          <div style="display:flex;justify-content:space-between;margin-bottom:4px">
            <b>${a.model}</b><span style="color:${qColor};font-weight:600">${a.quality || '?'}</span>
          </div>
          <div style="color:#94a3b8">Radius: ${a.coverageRadiusM || '?'}m · Area: ${a.effectiveAreaM2 || '?'}m² · Edge: ${a.signalAtEdge || '?'} dBm · Obstructions: ${a.obstructions || 0}</div>
          ${a.notes ? `<div style="color:#64748b;margin-top:2px">${a.notes}</div>` : ''}
        </div>`;
      });
      html += `</div>`;
    }

    // Dead Zones
    if (report.deadZones?.length) {
      html += `<div class="ac-section-title">⚠️ Dead Zones (${report.deadZones.length})</div>`;
      report.deadZones.forEach(dz => {
        const sColor = { critical: '#ef4444', moderate: '#f59e0b', minor: '#6366f1' }[dz.severity] || '#475569';
        html += `<div style="padding:6px 10px;margin-bottom:3px;border-radius:6px;background:#0a0e1a;font-size:11px;border-left:3px solid ${sColor}">
          <b style="color:${sColor}">${dz.severity}</b>: ${dz.location} · ~${dz.estimatedSignal || '?'} dBm · Nearest: ${dz.nearestAp || '?'}</div>`;
      });
    }

    // Capacity
    if (report.capacityPlanning) {
      html += `<div class="ac-section-title" style="margin-top:12px">👥 Capacity Planning</div>`;
      html += `<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:16px">
        <div class="analysis-card compact"><div class="ac-title">Est. Total Users</div><div class="ac-val">${report.capacityPlanning.totalUsers || '?'}</div></div>
        <div class="analysis-card compact"><div class="ac-title">Per AP</div><div class="ac-val">${report.capacityPlanning.usersPerAp || '?'}</div></div>
      </div>`;
      if (report.capacityPlanning.bottleneck) html += `<div style="font-size:11px;color:#f59e0b;margin-bottom:12px">⚡ Bottleneck: ${report.capacityPlanning.bottleneck}</div>`;
    }

    // Recommendations
    if (report.recommendations?.length) {
      html += `<div class="ac-section-title">💡 Recommendations</div>`;
      report.recommendations.forEach(rec => {
        const pColor = { critical: '#ef4444', high: '#f59e0b', medium: '#6366f1', low: '#475569' }[rec.priority] || '#475569';
        html += `<div style="padding:6px 10px;margin-bottom:3px;border-radius:6px;background:#0a0e1a;font-size:11px;border-left:3px solid ${pColor}">
          <div style="display:flex;justify-content:space-between"><b style="color:${pColor}">[${rec.priority}]</b><span style="color:#475569;font-size:10px">${rec.estimatedCost || ''}</span></div>
          <div style="margin-top:2px">${rec.action}</div>
          <div style="color:#64748b;margin-top:2px">${rec.impact || ''}</div>
        </div>`;
      });
    }

    // Risks
    if (report.riskAssessment?.length) {
      html += `<div class="ac-section-title" style="margin-top:12px">⚠️ Risk Assessment</div>`;
      report.riskAssessment.forEach(r => {
        html += `<div style="padding:6px 10px;margin-bottom:3px;border-radius:6px;background:#0a0e1a;font-size:11px">
          <b style="color:#f59e0b">${r.risk}</b> (${r.likelihood} likelihood)<br>
          <span style="color:#94a3b8">Mitigation: ${r.mitigation}</span></div>`;
      });
    }

    // Raw fallback
    if (report.raw) html += `<pre style="font-size:11px;white-space:pre-wrap;color:#94a3b8;max-height:200px;overflow-y:auto;margin-top:12px;background:#0a0e1a;padding:10px;border-radius:6px">${report.raw}</pre>`;

    html += `<div class="modal-btns"><button class="btn" style="width:auto;padding:8px 24px;background:#6366f1;color:#fff;border-color:#6366f1" onclick="this.closest('.modal-overlay').remove()">Close</button></div></div>`;
    overlay.innerHTML = html;
    overlay.addEventListener('click', e => { if (e.target === overlay) overlay.remove(); });
    document.body.appendChild(overlay);
  }

  function exportHeatmapImage() {
    const dataURL = Heatmap.toDataURL();
    if (!dataURL) { toast('No heatmap to export', 'info'); return; }
    const a = document.createElement('a');
    a.href = dataURL;
    a.download = 'meraki-heatmap.png';
    a.click();
    toast('Heatmap image downloaded', 'success');
  }

  function toggleFullscreen() {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen();
    } else {
      document.exitFullscreen();
    }
  }

  function showShortcuts() {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    const shortcuts = [
      ['A', 'Add AP mode'], ['M', 'Move AP mode'], ['D', 'Delete AP mode'],
      ['W', 'Wall drawing mode'], ['R', 'Measure distance'], ['I', 'Inspect signal'],
      ['Ctrl+Z', 'Undo'], ['Ctrl+Y', 'Redo'], ['Esc', 'Close dialog/menu'],
    ];
    let html = `<div class="modal"><h3>Keyboard Shortcuts</h3>`;
    shortcuts.forEach(([key, desc]) => {
      html += `<div style="display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid #1a2438;font-size:12px">
        <span class="key" style="min-width:60px;text-align:center">${key}</span>
        <span style="color:#94a3b8;flex:1;margin-left:12px">${desc}</span></div>`;
    });
    html += `<div class="modal-btns"><button class="btn" style="width:auto;padding:8px 24px;background:#6366f1;color:#fff;border-color:#6366f1" onclick="this.closest('.modal-overlay').remove()">Close</button></div></div>`;
    overlay.innerHTML = html;
    overlay.addEventListener('click', e => { if (e.target === overlay) overlay.remove(); });
    document.body.appendChild(overlay);
  }

  /* ---- Event binding ---- */
  function bindEvents() {
    // Sidebar toggle
    $('sidebar-toggle').addEventListener('click', () => {
      $('sidebar').classList.toggle('collapsed');
    });

    // Header tabs
    document.querySelectorAll('.htab').forEach(tab => {
      tab.addEventListener('click', () => {
        document.querySelectorAll('.htab').forEach(t => t.classList.remove('active'));
        tab.classList.add('active');
        const view = tab.dataset.view;
        if (view === 'report') generateReport();
      });
    });

    // Mode buttons
    document.querySelectorAll('.mbtn[data-mode]').forEach(btn => {
      btn.addEventListener('click', () => setMode(btn.dataset.mode));
    });

    // Main canvas click
    mainEl.addEventListener('click', e => {
      if (e.target.closest('.ap-marker') || e.target.closest('#ctx-menu')) return;
      const rect = mainEl.getBoundingClientRect();
      const x = e.clientX - rect.left, y = e.clientY - rect.top;

      if (mode === 'add') placeAP(x, y);
      if (mode === 'inspect') Inspector.show(x, y, currentAPs(), currentWalls(), getSettings());
      if (mode === 'measure') {
        if (Tools.isMeasuring()) {
          const r = Tools.getMeasureResult(x, y, gScale());
          if (r) {
            Tools.addMeasurement({ x1: r.x1, y1: r.y1, x2: r.x2, y2: r.y2 });
            schedRedraw();
          }
          Tools.endMeasure();
          $('measure-panel').style.display = 'none';
        } else {
          Tools.startMeasure(x, y);
          $('measure-panel').style.display = 'flex';
          $('measure-panel').innerHTML = 'Click another point to measure distance...';
        }
      }
      if (mode === 'calibrate') {
        if (Tools.isCalibrating()) {
          const line = Tools.getCalibrationLine(x, y);
          if (line && line.distPx > 5) {
            const dist = prompt('Enter the real distance between these two points (in meters):');
            if (dist && !isNaN(parseFloat(dist)) && parseFloat(dist) > 0) {
              const distM = parseFloat(dist);
              const result = Tools.endCalibration(x, y, distM);
              if (result) {
                const floor = currentFloor();
                floor.calibration = result;
                // Apply scale
                const newScale = result.scaleMPerPx;
                const slider = $('rng-scale');
                const val = Math.round(newScale * 100);
                slider.value = Math.min(val, parseInt(slider.max) || 50);
                $('out-scale').textContent = newScale.toFixed(3);
                toast(`Scale calibrated: ${newScale.toFixed(4)} m/px (${distM}m across ${result.distPx.toFixed(0)}px)`, 'success');
                schedRedraw();
                saveUndoState();
              }
            } else {
              Tools.cancelCalibration();
              toast('Calibration cancelled', 'info');
            }
          } else {
            Tools.cancelCalibration();
          }
          $('measure-panel').style.display = 'none';
        } else {
          Tools.startCalibration(x, y);
          $('measure-panel').style.display = 'flex';
          $('measure-panel').innerHTML = '📐 Click second point to set calibration distance...';
        }
      }
    });

    mainEl.addEventListener('contextmenu', e => e.preventDefault());
    document.addEventListener('click', e => {
      if (!$('ctx-menu').contains(e.target)) $('ctx-menu').style.display = 'none';
    });

    // Wall drawing
    wallCanvas.addEventListener('mousedown', e => {
      if (mode !== 'wall') return;
      const rect = mainEl.getBoundingClientRect();
      WallEditor.startDraw(e.clientX - rect.left, e.clientY - rect.top);
    });
    wallCanvas.addEventListener('mousemove', e => {
      if (mode !== 'wall') return;
      const rect = mainEl.getBoundingClientRect();
      WallEditor.moveDraw(e.clientX - rect.left, e.clientY - rect.top);
    });
    wallCanvas.addEventListener('mouseup', e => {
      if (mode !== 'wall') return;
      const rect = mainEl.getBoundingClientRect();
      WallEditor.endDraw(e.clientX - rect.left, e.clientY - rect.top);
    });

    // Floor plan upload — all file inputs
    const fpHandler = async (e) => {
      const f = e.target.files[0]; if (!f) return;
      try {
        const dataURL = await fileToImageDataURL(f);
        applyFloorImage(dataURL, f.name);
        saveUndoState();
      } catch (err) { toast('Failed to load: ' + err.message, 'error'); }
      e.target.value = '';
    };
    ['fp-file','fp-file2','fp-file3'].forEach(id => {
      const el = $(id); if (el) el.addEventListener('change', fpHandler);
    });

    // Drag & drop
    mainEl.addEventListener('dragover', e => { e.preventDefault(); mainEl.style.outline = '2px dashed #6366f1'; });
    mainEl.addEventListener('dragleave', () => { mainEl.style.outline = ''; });
    mainEl.addEventListener('drop', async e => {
      e.preventDefault(); mainEl.style.outline = '';
      const f = e.dataTransfer.files[0];
      if (f && (f.type.startsWith('image/') || isPDF(f))) {
        try {
          const dataURL = await fileToImageDataURL(f);
          applyFloorImage(dataURL, f.name);
          saveUndoState();
        } catch (err) { toast('Failed to load: ' + err.message, 'error'); }
      }
    });

    // Controls
    $('rng-scale').addEventListener('input', () => {
      $('out-scale').textContent = gScale().toFixed(2) + ' m/px';
      updateStatusBar();
      schedRedraw();
    });
    $('rng-opacity').addEventListener('input', () => {
      $('out-opacity').textContent = $('rng-opacity').value + '%';
      schedRedraw();
    });
    $('rng-power').addEventListener('input', () => {
      const el = $('rng-power');
      el.dataset.auto = 'false';
      $('out-power').textContent = el.value + ' dBm';
    });
    $('rng-power').addEventListener('dblclick', () => {
      $('rng-power').dataset.auto = 'true';
      $('out-power').textContent = 'Auto';
    });
    ['sel-band','sel-env','sel-model','sel-heatmode'].forEach(id => {
      $(id)?.addEventListener('change', () => { updateStatusBar(); schedRedraw(); });
    });
    $('sel-density')?.addEventListener('change', () => updateClientSummary());
    $('sel-wall-mat')?.addEventListener('change', () => WallEditor.setMaterial($('sel-wall-mat').value));
    $('chk-grid')?.addEventListener('change', () => {
      $('grid-bg').style.display = $('chk-grid').checked ? '' : 'none';
    });
    $('chk-radius')?.addEventListener('change', () => schedRedraw());

    // Chat
    $('chat-send')?.addEventListener('click', sendChat);
    $('chat-input')?.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChat(); }
    });

    // Hover RSSI / measure
    mainEl.addEventListener('mousemove', e => {
      const rect = mainEl.getBoundingClientRect();
      const x = e.clientX - rect.left, y = e.clientY - rect.top;
      $('sb-cursor').textContent = `Cursor: ${Math.round(x)}, ${Math.round(y)}`;

      if (mode === 'measure' && Tools.isMeasuring()) {
        const r = Tools.getMeasureResult(x, y, gScale());
        if (r) {
          $('measure-panel').style.display = 'flex';
          $('measure-panel').innerHTML = `<b>${r.distM.toFixed(2)} m</b> (${r.distPx.toFixed(0)} px)`;
        }
      }

      if (mode === 'calibrate' && Tools.isCalibrating()) {
        const line = Tools.getCalibrationLine(x, y);
        if (line) {
          $('measure-panel').style.display = 'flex';
          $('measure-panel').innerHTML = `📐 <b>${line.distPx.toFixed(0)} px</b> — click to set distance`;
        }
      }

      if (mode === 'inspect' && currentAPs().length) {
        let best = -999;
        for (const ap of currentAPs()) {
          const d = Math.sqrt((x - ap.x) ** 2 + (y - ap.y) ** 2);
          const r = SignalModel.computeRSSI(ap.tx, d, gScale(), gN(), gBand(), currentWalls(), x, y, ap.x, ap.y, ap.antennaGain, ap.mountHeight);
          if (r > best) best = r;
        }
        tooltip.style.display = 'block';
        tooltip.style.left = (x + 16) + 'px';
        tooltip.style.top = (y - 10) + 'px';
        tooltip.innerHTML = `<b>${best.toFixed(1)} dBm</b> · ${SignalModel.rssiLabel(best)}`;
        tooltip.style.borderColor = SignalModel.rssiColor(best);
      }
    });
    mainEl.addEventListener('mouseleave', () => {
      if (mode === 'inspect') tooltip.style.display = 'none';
    });
  }

  /* ---- Public API ---- */
  return {
    init, setMode, clearAll, placeAP, removeAP, undo, redo,
    aiAutoPlan, aiOptimize, aiCoverageGap, aiSmartAutoPlan,
    runChannelPlanner, toggleChat, sendChat,
    saveProject, loadProject, generateBOM, exportCSV, exportPDF, generateReport,
    generateDetailedReport, showFloorAnalysis: () => showFloorAnalysisModal(),
    exportHeatmapImage, toggleFullscreen, showShortcuts,
    addFloor: () => FloorManager.addFloor(),
    ctxRemove: () => { $('ctx-menu').style.display = 'none'; if (ctxApId) removeAP(ctxApId); ctxApId = null; },
    ctxDuplicate: () => {
      $('ctx-menu').style.display = 'none';
      if (!ctxApId) return;
      const src = currentAPs().find(a => a.id === ctxApId);
      if (src) placeAP(src.x + 40, src.y + 40);
      ctxApId = null;
    },
    ctxChangeModel: () => {
      $('ctx-menu').style.display = 'none';
      if (!ctxApId) return;
      const ap = currentAPs().find(a => a.id === ctxApId);
      if (!ap) return;
      const models = Object.keys(APManager.AP_DB);
      const overlay = document.createElement('div');
      overlay.className = 'modal-overlay';
      let html = `<div class="modal"><h3>Change AP Model</h3>`;
      models.forEach(m => {
        const s = APManager.AP_DB[m];
        const active = m === ap.model ? 'border-color:#6366f1;background:rgba(99,102,241,.1)' : '';
        html += `<div class="ap-item" style="cursor:pointer;margin-bottom:4px;${active}" data-model="${m}">
          <div class="apdot" style="background:${s.color}"></div>
          <div style="flex:1"><div class="ap-info">${m}</div><div class="ap-sub">${s.desc} · ${s.tx} dBm · ${s.mimo} · ${s.gen}</div></div></div>`;
      });
      html += `<div class="modal-btns"><button class="btn" style="width:auto;padding:8px 16px" onclick="this.closest('.modal-overlay').remove()">Cancel</button></div></div>`;
      overlay.innerHTML = html;
      overlay.addEventListener('click', e => {
        const item = e.target.closest('[data-model]');
        if (item) {
          const newModel = item.dataset.model;
          const spec = APManager.AP_DB[newModel];
          ap.model = newModel;
          ap.tx = spec.tx;
          ap.antennaGain = spec.antennaGain || 0;
          ap.color = spec.color;
          APManager.removeMarker(ap.id);
          APManager.renderMarker(ap, mainEl, canvas, markerOpts());
          refreshList();
          schedRedraw();
          saveUndoState();
          overlay.remove();
        }
        if (e.target === overlay) overlay.remove();
      });
      document.body.appendChild(overlay);
      ctxApId = null;
    },
    ctxSetHeight: () => {
      $('ctx-menu').style.display = 'none';
      if (!ctxApId) return;
      const ap = currentAPs().find(a => a.id === ctxApId);
      if (!ap) return;
      const h = prompt('Mounting height (meters):', ap.mountHeight || 3.0);
      if (h && !isNaN(parseFloat(h)) && parseFloat(h) > 0) {
        ap.mountHeight = parseFloat(h);
        APManager.removeMarker(ap.id);
        APManager.renderMarker(ap, mainEl, canvas, markerOpts());
        schedRedraw();
        saveUndoState();
      }
      ctxApId = null;
    },
    getFloorPlanFile: () => aiDetectWalls(),
  };
})();

document.addEventListener('DOMContentLoaded', App.init);
