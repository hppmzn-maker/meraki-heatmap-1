/* heatmap.js — Canvas heatmap rendering with RSSI, SNR, and capacity modes */
const Heatmap = (() => {
  let canvas, ctx, raf = null;

  function init(canvasEl) {
    canvas = canvasEl;
    ctx = canvas.getContext('2d');
  }

  function draw(aps, walls, settings) {
    const W = canvas.width, H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    if (!aps.length) return { counts: [0,0,0,0,0] };

    const { scale, n, band, opacity, heatMode } = settings;
    const step = walls.length > 10 ? 6 : 4;
    const imgData = ctx.createImageData(W, H);
    const data = imgData.data;
    const cnt = [0, 0, 0, 0, 0];

    for (let y = 0; y < H; y += step) {
      for (let x = 0; x < W; x += step) {
        let best = -999;
        for (const ap of aps) {
          const d = Math.sqrt((x - ap.x) ** 2 + (y - ap.y) ** 2);
          const r = SignalModel.computeRSSI(ap.tx, d, scale, n, band, walls, x, y, ap.x, ap.y, ap.antennaGain, ap.mountHeight);
          if (r > best) best = r;
        }

        let col;
        if (heatMode === 'snr') {
          const snr = SignalModel.computeSNR(best);
          col = SignalModel.snrToRGBA(snr, opacity);
        } else if (heatMode === 'capacity') {
          const cap = SignalModel.estimateCapacity(best, band);
          col = SignalModel.capacityToRGBA(cap, opacity);
        } else {
          col = SignalModel.rssiToRGBA(best, opacity);
        }

        const cat = SignalModel.rssiCategory(best);
        cnt[cat]++;

        for (let dy = 0; dy < step && y + dy < H; dy++) {
          for (let dx = 0; dx < step && x + dx < W; dx++) {
            const i = ((y + dy) * W + (x + dx)) * 4;
            data[i] = col[0]; data[i+1] = col[1]; data[i+2] = col[2]; data[i+3] = col[3];
          }
        }
      }
    }
    ctx.putImageData(imgData, 0, 0);
    return { counts: cnt };
  }

  function schedRedraw(drawFn) {
    if (raf) cancelAnimationFrame(raf);
    raf = requestAnimationFrame(drawFn);
  }

  function clear() {
    if (canvas) ctx.clearRect(0, 0, canvas.width, canvas.height);
  }

  function toDataURL() {
    return canvas ? canvas.toDataURL('image/png') : null;
  }

  return { init, draw, schedRedraw, clear, toDataURL };
})();
