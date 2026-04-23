/* channel-planner.js — Auto channel assignment using graph coloring + DFS awareness */
const ChannelPlanner = (() => {
  const CHANNELS = {
    '2.4': [1, 6, 11],
    '5': [36, 40, 44, 48, 149, 153, 157, 161, 165], // Non-DFS first
    '5_dfs': [52, 56, 60, 64, 100, 104, 108, 112, 116, 120, 124, 128, 132, 136, 140, 144],
    '6': [1, 5, 9, 13, 17, 21, 25, 29, 33, 37, 41, 45, 49, 53, 57, 61, 65, 69, 73, 77, 81, 85, 89, 93],
  };

  function getAvailableChannels(band, includeDFS = false) {
    const base = CHANNELS[String(band)] || CHANNELS['5'];
    if (band === 5 && includeDFS) return [...base, ...CHANNELS['5_dfs']];
    return base;
  }

  function buildAdjacencyGraph(aps, walls, scale, n, band) {
    const adj = {};
    aps.forEach(ap => { adj[ap.id] = []; });
    for (let i = 0; i < aps.length; i++) {
      for (let j = i + 1; j < aps.length; j++) {
        const a = aps[i], b = aps[j];
        const dist = Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2);
        const rssi = SignalModel.computeRSSI(a.tx, dist, scale, n, band, walls, b.x, b.y, a.x, a.y, a.antennaGain, a.mountHeight);
        if (rssi > -85) {
          adj[a.id].push(b.id);
          adj[b.id].push(a.id);
        }
      }
    }
    return adj;
  }

  function assignChannels(aps, walls, scale, n, band) {
    if (!aps.length) return {};
    const channels = getAvailableChannels(band);
    const adj = buildAdjacencyGraph(aps, walls, scale, n, band);
    const assignment = {};
    const sorted = [...aps].sort((a, b) => (adj[b.id]?.length || 0) - (adj[a.id]?.length || 0));

    for (const ap of sorted) {
      const neighborChannels = new Set();
      for (const nid of (adj[ap.id] || [])) {
        if (assignment[nid] !== undefined) neighborChannels.add(assignment[nid]);
      }
      let chosen = channels[0];
      for (const ch of channels) {
        if (!neighborChannels.has(ch)) { chosen = ch; break; }
      }
      assignment[ap.id] = chosen;
    }
    return assignment;
  }

  function getConflicts(aps, assignment, walls, scale, n, band) {
    const adj = buildAdjacencyGraph(aps, walls, scale, n, band);
    const conflicts = [];
    const seen = new Set();
    for (const ap of aps) {
      for (const nid of (adj[ap.id] || [])) {
        const key = [Math.min(ap.id, nid), Math.max(ap.id, nid)].join('-');
        if (seen.has(key)) continue;
        seen.add(key);
        if (assignment[ap.id] === assignment[nid]) {
          conflicts.push({ ap1: ap.id, ap2: nid, channel: assignment[ap.id] });
        }
      }
    }
    return conflicts;
  }

  return { assignChannels, getConflicts, getAvailableChannels };
})();
