/* wall-editor.js — Draw/edit wall segments with material types */
const WallEditor = (() => {
  let walls = [];
  let wallIdCounter = 0;
  let drawing = false;
  let startX, startY;
  let wallCanvas, wallCtx;
  let selectedMaterial = 'concrete';
  let onChangeCallback = null;

  function init(canvasEl, onChange) {
    wallCanvas = canvasEl;
    wallCtx = canvasEl.getContext('2d');
    onChangeCallback = onChange;
  }

  function setMaterial(mat) { selectedMaterial = mat; }

  function startDraw(x, y) {
    drawing = true;
    startX = x; startY = y;
  }

  function moveDraw(x, y) {
    if (!drawing) return;
    renderWalls();
    const mat = SignalModel.WALL_MATERIALS[selectedMaterial];
    wallCtx.strokeStyle = mat?.color || '#94a3b8';
    wallCtx.lineWidth = 3;
    wallCtx.setLineDash([6, 4]);
    wallCtx.beginPath();
    wallCtx.moveTo(startX, startY);
    wallCtx.lineTo(x, y);
    wallCtx.stroke();
    wallCtx.setLineDash([]);
  }

  function endDraw(x, y) {
    if (!drawing) return;
    drawing = false;
    const dist = Math.sqrt((x - startX) ** 2 + (y - startY) ** 2);
    if (dist < 5) return;
    const mat = SignalModel.WALL_MATERIALS[selectedMaterial];
    walls.push({
      id: ++wallIdCounter,
      x1: startX, y1: startY, x2: x, y2: y,
      material: selectedMaterial,
      attenuation: mat?.attenuation || 3,
      color: mat?.color || '#94a3b8',
    });
    renderWalls();
    if (onChangeCallback) onChangeCallback();
  }

  function removeWall(id) {
    walls = walls.filter(w => w.id !== id);
    renderWalls();
    if (onChangeCallback) onChangeCallback();
  }

  function clearWalls() {
    walls = [];
    wallIdCounter = 0;
    renderWalls();
    if (onChangeCallback) onChangeCallback();
  }

  function renderWalls() {
    if (!wallCanvas) return;
    wallCtx.clearRect(0, 0, wallCanvas.width, wallCanvas.height);
    for (const w of walls) {
      wallCtx.strokeStyle = w.color || '#94a3b8';
      wallCtx.lineWidth = 3;
      wallCtx.globalAlpha = 0.8;
      wallCtx.beginPath();
      wallCtx.moveTo(w.x1, w.y1);
      wallCtx.lineTo(w.x2, w.y2);
      wallCtx.stroke();
      const mx = (w.x1 + w.x2) / 2, my = (w.y1 + w.y2) / 2;
      wallCtx.globalAlpha = 0.6;
      wallCtx.fillStyle = '#e2e8f0';
      wallCtx.font = '9px Inter, sans-serif';
      wallCtx.fillText(w.material + ' ' + w.attenuation + 'dB', mx + 4, my - 4);
      wallCtx.globalAlpha = 1;
    }
  }

  function resize(w, h) {
    if (!wallCanvas) return;
    wallCanvas.width = w;
    wallCanvas.height = h;
    renderWalls();
  }

  function getWalls() { return walls; }

  function setWalls(newWalls) {
    walls = newWalls || [];
    wallIdCounter = walls.reduce((max, w) => Math.max(max, w.id || 0), 0);
    renderWalls();
  }

  function addWallsFromAI(aiWalls, canvasW, canvasH) {
    for (const w of aiWalls) {
      const mat = SignalModel.WALL_MATERIALS[w.material] || SignalModel.WALL_MATERIALS.drywall;
      walls.push({
        id: ++wallIdCounter,
        x1: Math.round(w.x1 * canvasW / 100),
        y1: Math.round(w.y1 * canvasH / 100),
        x2: Math.round(w.x2 * canvasW / 100),
        y2: Math.round(w.y2 * canvasH / 100),
        material: w.material,
        attenuation: w.attenuation || mat.attenuation,
        color: mat.color,
      });
    }
    renderWalls();
    if (onChangeCallback) onChangeCallback();
  }

  function addWallPixel(x1, y1, x2, y2, material, attenuation) {
    const mat = SignalModel.WALL_MATERIALS[material] || SignalModel.WALL_MATERIALS.drywall;
    walls.push({
      id: ++wallIdCounter,
      x1: Math.round(x1), y1: Math.round(y1),
      x2: Math.round(x2), y2: Math.round(y2),
      material: material || 'drywall',
      attenuation: attenuation || mat.attenuation,
      color: mat.color,
    });
    renderWalls();
  }

  return { init, setMaterial, startDraw, moveDraw, endDraw, removeWall, clearWalls, renderWalls, resize, getWalls, setWalls, addWallsFromAI, addWallPixel };
})();
