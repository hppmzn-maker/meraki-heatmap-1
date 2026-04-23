/* tools.js — Measurement, calibration, and undo/redo system */
const Tools = (() => {
  /* ---- Measurement Tool ---- */
  let measureStart = null;
  let measureLine = null; // SVG element or canvas overlay

  function startMeasure(x, y) {
    measureStart = { x, y };
  }

  function getMeasureResult(x, y, scale) {
    if (!measureStart) return null;
    const dx = x - measureStart.x;
    const dy = y - measureStart.y;
    const distPx = Math.sqrt(dx * dx + dy * dy);
    const distM = distPx * scale;
    return {
      x1: measureStart.x, y1: measureStart.y,
      x2: x, y2: y,
      distPx, distM,
    };
  }

  function endMeasure() {
    const start = measureStart;
    measureStart = null;
    return start;
  }

  function isMeasuring() {
    return measureStart !== null;
  }

  /* ---- Calibration Tool ---- */
  let calibStart = null;

  function startCalibration(x, y) {
    calibStart = { x, y };
  }

  function getCalibrationLine(x, y) {
    if (!calibStart) return null;
    const dx = x - calibStart.x;
    const dy = y - calibStart.y;
    return {
      x1: calibStart.x, y1: calibStart.y,
      x2: x, y2: y,
      distPx: Math.sqrt(dx * dx + dy * dy),
    };
  }

  function endCalibration(x, y, distanceM) {
    if (!calibStart) return null;
    const dx = x - calibStart.x;
    const dy = y - calibStart.y;
    const distPx = Math.sqrt(dx * dx + dy * dy);
    if (distPx < 5) { calibStart = null; return null; }
    const scaleMPerPx = distanceM / distPx;
    const result = {
      p1: { ...calibStart }, p2: { x, y },
      distPx, distanceM, scaleMPerPx,
    };
    calibStart = null;
    return result;
  }

  function isCalibrating() {
    return calibStart !== null;
  }

  function cancelCalibration() {
    calibStart = null;
  }

  /* ---- Persistent Measurements ---- */
  let measurements = [];

  function addMeasurement(m) {
    measurements.push({ id: Date.now(), ...m });
  }

  function removeMeasurement(id) {
    measurements = measurements.filter(m => m.id !== id);
  }

  function getMeasurements() {
    return measurements;
  }

  function setMeasurements(list) {
    measurements = list || [];
  }

  function drawMeasurements(ctx, scale) {
    for (const m of measurements) {
      const dx = m.x2 - m.x1, dy = m.y2 - m.y1;
      const dist = Math.sqrt(dx * dx + dy * dy) * scale;
      // Line
      ctx.beginPath();
      ctx.moveTo(m.x1, m.y1);
      ctx.lineTo(m.x2, m.y2);
      ctx.strokeStyle = 'rgba(251,146,60,0.85)';
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
      // Endpoints
      for (const p of [{ x: m.x1, y: m.y1 }, { x: m.x2, y: m.y2 }]) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
        ctx.fillStyle = '#fb923c';
        ctx.fill();
      }
      // Label
      const mx = (m.x1 + m.x2) / 2, my = (m.y1 + m.y2) / 2;
      ctx.font = 'bold 11px Inter, sans-serif';
      ctx.fillStyle = '#fff';
      const label = dist.toFixed(1) + ' m';
      const tw = ctx.measureText(label).width;
      ctx.fillStyle = 'rgba(0,0,0,0.7)';
      ctx.fillRect(mx - tw / 2 - 4, my - 8, tw + 8, 16);
      ctx.fillStyle = '#fb923c';
      ctx.fillText(label, mx - tw / 2, my + 4);
    }
  }

  function drawCalibration(ctx, calib) {
    if (!calib) return;
    // Calibration reference line
    ctx.beginPath();
    ctx.moveTo(calib.p1.x, calib.p1.y);
    ctx.lineTo(calib.p2.x, calib.p2.y);
    ctx.strokeStyle = 'rgba(34,197,94,0.85)';
    ctx.lineWidth = 2.5;
    ctx.setLineDash([8, 4]);
    ctx.stroke();
    ctx.setLineDash([]);
    // Endpoints
    for (const p of [calib.p1, calib.p2]) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, 5, 0, Math.PI * 2);
      ctx.fillStyle = '#22c55e';
      ctx.fill();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    // Label
    const mx = (calib.p1.x + calib.p2.x) / 2, my = (calib.p1.y + calib.p2.y) / 2;
    ctx.font = 'bold 11px Inter, sans-serif';
    const label = `📐 ${calib.distanceM.toFixed(1)} m (calibration)`;
    const tw = ctx.measureText(label).width;
    ctx.fillStyle = 'rgba(0,0,0,0.75)';
    ctx.fillRect(mx - tw / 2 - 4, my - 20, tw + 8, 18);
    ctx.fillStyle = '#22c55e';
    ctx.fillText(label, mx - tw / 2, my - 6);
  }

  /* ---- Undo/Redo System ---- */
  const undoStack = [];
  const redoStack = [];
  const MAX_UNDO = 50;

  function pushState(state) {
    undoStack.push(JSON.stringify(state));
    if (undoStack.length > MAX_UNDO) undoStack.shift();
    redoStack.length = 0; // clear redo on new action
  }

  function undo() {
    if (undoStack.length <= 1) return null; // Keep at least initial state
    const current = undoStack.pop();
    redoStack.push(current);
    return JSON.parse(undoStack[undoStack.length - 1]);
  }

  function redo() {
    if (!redoStack.length) return null;
    const state = redoStack.pop();
    undoStack.push(state);
    return JSON.parse(state);
  }

  function canUndo() { return undoStack.length > 1; }
  function canRedo() { return redoStack.length > 0; }

  function getUndoState() {
    return undoStack.length ? JSON.parse(undoStack[undoStack.length - 1]) : null;
  }

  return {
    startMeasure, getMeasureResult, endMeasure, isMeasuring,
    startCalibration, getCalibrationLine, endCalibration, isCalibrating, cancelCalibration,
    addMeasurement, removeMeasurement, getMeasurements, setMeasurements,
    drawMeasurements, drawCalibration,
    pushState, undo, redo, canUndo, canRedo, getUndoState,
  };
})();
