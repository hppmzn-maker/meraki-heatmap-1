/* signal-model.js — RF propagation with wall attenuation, SNR, capacity */
const SignalModel = (() => {
  const WALL_MATERIALS = {
    drywall:       { attenuation: 3,  color: '#94a3b8', label: 'Drywall' },
    glass:         { attenuation: 2,  color: '#38bdf8', label: 'Glass' },
    glass_lowe:    { attenuation: 6,  color: '#0284c7', label: 'Low-E Glass' },
    wood:          { attenuation: 4,  color: '#a3703c', label: 'Wood Door' },
    brick:         { attenuation: 8,  color: '#dc6843', label: 'Brick' },
    concrete:      { attenuation: 12, color: '#6b7280', label: 'Concrete' },
    concrete_rebar:{ attenuation: 15, color: '#4b5563', label: 'Concrete+Rebar' },
    metal:         { attenuation: 20, color: '#374151', label: 'Metal/Elevator' },
  };

  const NOISE_FLOOR = -95; // dBm

  function fsplAt1m(fGHz) {
    return 20 * Math.log10(4 * Math.PI * fGHz * 1e9 / 3e8);
  }

  function lineIntersects(x1,y1,x2,y2, x3,y3,x4,y4) {
    const d = (x1-x2)*(y3-y4) - (y1-y2)*(x3-x4);
    if (Math.abs(d) < 1e-10) return false;
    const t = ((x1-x3)*(y3-y4) - (y1-y3)*(x3-x4)) / d;
    const u = -((x1-x2)*(y1-y3) - (y1-y2)*(x1-x3)) / d;
    return t >= 0 && t <= 1 && u >= 0 && u <= 1;
  }

  function countWallAttenuation(px, py, apx, apy, walls) {
    let total = 0;
    for (const w of walls) {
      if (lineIntersects(px, py, apx, apy, w.x1, w.y1, w.x2, w.y2)) {
        total += (w.attenuation || WALL_MATERIALS[w.material]?.attenuation || 3);
      }
    }
    return total;
  }

  function computeRSSI(txDbm, distPx, scale, n, bandGHz, walls, px, py, apx, apy, antennaGain, mountHeight) {
    const eirp = txDbm + (antennaGain || 0);
    const horizM = Math.max(distPx * scale, 0.25);
    // 3D distance: factor in mounting height vs client height (1.2m)
    const dz = (mountHeight || 3.0) - 1.2;
    const dm = Math.sqrt(horizM * horizM + dz * dz);
    const pl = fsplAt1m(bandGHz) + 10 * n * Math.log10(dm);
    const wallLoss = walls?.length ? countWallAttenuation(px, py, apx, apy, walls) : 0;
    return eirp - pl - wallLoss;
  }

  function computeSNR(rssi) {
    return rssi - NOISE_FLOOR;
  }

  function estimateCapacity(rssi, bandGHz) {
    const snr = Math.max(0, rssi - NOISE_FLOOR);
    const snrLinear = Math.pow(10, snr / 10);
    const bw = bandGHz >= 6 ? 160 : bandGHz >= 5 ? 80 : 20; // MHz
    return bw * Math.log2(1 + snrLinear); // Shannon capacity in Mbps
  }

  function rssiToRGBA(r, alpha) {
    const a = Math.round(alpha * 255);
    if (r > -50) return [30, 232, 140, a];
    if (r > -60) return [120, 220, 50, a];
    if (r > -65) return [200, 220, 20, a];
    if (r > -70) return [255, 180, 20, a];
    if (r > -75) return [255, 110, 20, a];
    if (r > -80) return [230, 50, 30, a];
    if (r > -85) return [160, 20, 20, a];
    return [0, 0, 0, 0];
  }

  function snrToRGBA(snr, alpha) {
    const a = Math.round(alpha * 255);
    if (snr > 40) return [30, 232, 140, a];
    if (snr > 30) return [120, 220, 50, a];
    if (snr > 25) return [200, 220, 20, a];
    if (snr > 20) return [255, 180, 20, a];
    if (snr > 15) return [255, 110, 20, a];
    if (snr > 10) return [230, 50, 30, a];
    if (snr > 5)  return [160, 20, 20, a];
    return [0, 0, 0, 0];
  }

  function capacityToRGBA(capMbps, alpha) {
    const a = Math.round(alpha * 255);
    if (capMbps > 500) return [30, 232, 140, a];
    if (capMbps > 200) return [120, 220, 50, a];
    if (capMbps > 100) return [200, 220, 20, a];
    if (capMbps > 50)  return [255, 180, 20, a];
    if (capMbps > 20)  return [255, 110, 20, a];
    if (capMbps > 5)   return [230, 50, 30, a];
    if (capMbps > 0)   return [160, 20, 20, a];
    return [0, 0, 0, 0];
  }

  function rssiCategory(r) {
    if (r > -50) return 0;
    if (r > -65) return 1;
    if (r > -75) return 2;
    if (r > -85) return 3;
    return 4;
  }

  function rssiLabel(r) {
    if (r > -50) return 'Excellent';
    if (r > -65) return 'Good';
    if (r > -75) return 'Fair';
    if (r > -85) return 'Weak';
    return 'No signal';
  }

  function rssiColor(r) {
    if (r > -50) return '#30e890';
    if (r > -65) return '#90d830';
    if (r > -75) return '#ffa020';
    if (r > -85) return '#ff5020';
    return '#475569';
  }

  /* ---- Coverage radius calculation ---- */
  // Returns coverage radius in meters for a given TX power and target RSSI
  function coverageRadiusM(txDbm, targetRSSI, n, bandGHz, antennaGain) {
    const eirp = txDbm + (antennaGain || 0);
    const pl1m = fsplAt1m(bandGHz);
    const maxPL = eirp - targetRSSI;
    const exponent = (maxPL - pl1m) / (10 * n);
    return Math.pow(10, exponent);
  }

  // Returns coverage radius in pixels
  function coverageRadiusPx(txDbm, targetRSSI, n, bandGHz, scale, antennaGain) {
    return coverageRadiusM(txDbm, targetRSSI, n, bandGHz, antennaGain) / scale;
  }

  // Per-AP coverage analysis: area, edge signal, overlap with other APs
  function analyzeAPCoverage(ap, allAPs, walls, scale, n, bandGHz) {
    const gain = ap.antennaGain || 0;
    const radiusM = coverageRadiusM(ap.tx, -65, n, bandGHz, gain);
    const radiusPx = radiusM / scale;
    const areaM2 = Math.PI * radiusM * radiusM;

    // Effective radius considering walls (sample 8 directions)
    let wallLossSum = 0;
    let wallCount = 0;
    for (let angle = 0; angle < Math.PI * 2; angle += Math.PI / 4) {
      const testX = ap.x + Math.cos(angle) * radiusPx;
      const testY = ap.y + Math.sin(angle) * radiusPx;
      const wl = countWallAttenuation(testX, testY, ap.x, ap.y, walls);
      wallLossSum += wl;
      if (wl > 0) wallCount++;
    }
    const avgWallLoss = wallLossSum / 8;
    const effectiveRadiusM = coverageRadiusM(ap.tx, -65 + avgWallLoss, n, bandGHz, gain);
    const effectiveAreaM2 = Math.PI * effectiveRadiusM * effectiveRadiusM;

    // Edge signal (at the -65dBm coverage radius boundary with avg wall loss)
    const eirp = ap.tx + gain;
    const edgeSignal = eirp - fsplAt1m(bandGHz) - 10 * n * Math.log10(radiusM) - avgWallLoss;

    // Overlap with other APs
    const overlaps = [];
    for (const other of allAPs) {
      if (other.id === ap.id) continue;
      const d = Math.sqrt((ap.x - other.x) ** 2 + (ap.y - other.y) ** 2) * scale;
      const otherGain = other.antennaGain || 0;
      const otherRadius = coverageRadiusM(other.tx, -65, n, bandGHz, otherGain);
      const combinedR = radiusM + otherRadius;
      if (d < combinedR) {
        // approximate overlap percentage
        const overlapDist = combinedR - d;
        const overlapPct = Math.min(100, Math.round(overlapDist / combinedR * 100));
        overlaps.push({ apId: other.id, model: other.model, overlapPct, distanceM: d.toFixed(1) });
      }
    }

    return {
      apId: ap.id, model: ap.model, tx: ap.tx, antennaGain: gain,
      eirp: ap.tx + gain,
      freeSpaceRadiusM: radiusM.toFixed(1),
      effectiveRadiusM: effectiveRadiusM.toFixed(1),
      freeSpaceAreaM2: areaM2.toFixed(0),
      effectiveAreaM2: effectiveAreaM2.toFixed(0),
      avgWallLoss: avgWallLoss.toFixed(1),
      wallsEncountered: wallCount,
      edgeSignal: edgeSignal.toFixed(1),
      overlaps,
    };
  }

  // Full floor coverage analysis
  function analyzeFloorCoverage(aps, walls, canvasW, canvasH, scale, n, bandGHz) {
    const step = 8;
    let totalPx = 0, coveredPx = 0, voicePx = 0, videoPx = 0, dataPx = 0;
    const apCoverage = {};
    aps.forEach(ap => { apCoverage[ap.id] = 0; });

    for (let y = 0; y < canvasH; y += step) {
      for (let x = 0; x < canvasW; x += step) {
        totalPx++;
        let best = -999, bestAp = null;
        for (const ap of aps) {
          const d = Math.sqrt((x - ap.x) ** 2 + (y - ap.y) ** 2);
          const r = computeRSSI(ap.tx, d, scale, n, bandGHz, walls, x, y, ap.x, ap.y, ap.antennaGain, ap.mountHeight);
          if (r > best) { best = r; bestAp = ap; }
        }
        if (best > -85) coveredPx++;
        if (best > -65) voicePx++;
        if (best > -67) videoPx++;
        if (best > -70) dataPx++;
        if (bestAp && best > -85) apCoverage[bestAp.id]++;
      }
    }

    const floorAreaM2 = canvasW * scale * canvasH * scale;
    const pxToM2 = (canvasW * scale * canvasH * scale) / (totalPx || 1);

    return {
      totalAreaM2: floorAreaM2.toFixed(0),
      coveragePercent: (coveredPx / totalPx * 100).toFixed(1),
      voiceReadyPercent: (voicePx / totalPx * 100).toFixed(1),
      videoReadyPercent: (videoPx / totalPx * 100).toFixed(1),
      dataReadyPercent: (dataPx / totalPx * 100).toFixed(1),
      perApCoverage: Object.entries(apCoverage).map(([id, px]) => ({
        apId: parseInt(id),
        coveredAreaM2: (px * pxToM2).toFixed(0),
        percentOfFloor: (px / totalPx * 100).toFixed(1),
      })),
    };
  }

  return {
    WALL_MATERIALS, NOISE_FLOOR, fsplAt1m, computeRSSI, computeSNR, estimateCapacity,
    rssiToRGBA, snrToRGBA, capacityToRGBA, rssiCategory, rssiLabel, rssiColor,
    lineIntersects, countWallAttenuation,
    coverageRadiusM, coverageRadiusPx, analyzeAPCoverage, analyzeFloorCoverage
  };
})();
