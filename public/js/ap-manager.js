/* ap-manager.js — AP database, placement, drag, marker rendering */
const APManager = (() => {
  /* Cisco Meraki AP Database — specs from official datasheets
     tx = conducted TX power (dBm), antennaGain = integrated antenna gain (dBi)
     EIRP = tx + antennaGain. Coverage calculations use EIRP. */
  const AP_DB = {
    MR28:  { tx:23, antennaGain:3.5, color:'#2a8c55', bands:['2.4','5'],     mimo:'2x2', streams:2, gen:'WiFi 6',  desc:'Entry dual-band',        price:495,  maxClients:50,  channelWidths:[20,40],        poe:'802.3af', mounting:'ceiling', weight:0.43, beamwidthH:360, beamwidthV:90  },
    MR33:  { tx:24, antennaGain:4.0, color:'#1a7faa', bands:['2.4','5'],     mimo:'2x2', streams:2, gen:'WiFi 6',  desc:'Small/medium office',     price:595,  maxClients:60,  channelWidths:[20,40],        poe:'802.3af', mounting:'ceiling', weight:0.45, beamwidthH:360, beamwidthV:90  },
    MR36:  { tx:26, antennaGain:5.0, color:'#1a6fcc', bands:['2.4','5'],     mimo:'4x4', streams:4, gen:'WiFi 6',  desc:'Standard dual-band',      price:895,  maxClients:100, channelWidths:[20,40,80],      poe:'802.3at', mounting:'ceiling', weight:0.68, beamwidthH:360, beamwidthV:80  },
    MR36H: { tx:20, antennaGain:3.0, color:'#7c3ab8', bands:['2.4','5'],     mimo:'2x2', streams:2, gen:'WiFi 6',  desc:'Wall plate hospitality',  price:695,  maxClients:30,  channelWidths:[20,40],        poe:'802.3af', mounting:'wall',    weight:0.35, beamwidthH:180, beamwidthV:90  },
    MR44:  { tx:26, antennaGain:5.5, color:'#3a6faa', bands:['2.4','5'],     mimo:'4x4', streams:4, gen:'WiFi 6',  desc:'WiFi 6 indoor',           price:995,  maxClients:100, channelWidths:[20,40,80],      poe:'802.3at', mounting:'ceiling', weight:0.74, beamwidthH:360, beamwidthV:80  },
    MR46:  { tx:29, antennaGain:6.0, color:'#c46a12', bands:['2.4','5'],     mimo:'4x4', streams:4, gen:'WiFi 6',  desc:'High-density 4×4',        price:1295, maxClients:200, channelWidths:[20,40,80],      poe:'802.3at', mounting:'ceiling', weight:0.84, beamwidthH:360, beamwidthV:75  },
    MR46E: { tx:29, antennaGain:0.0, color:'#b05a22', bands:['2.4','5'],     mimo:'4x4', streams:4, gen:'WiFi 6',  desc:'External antenna',        price:1395, maxClients:200, channelWidths:[20,40,80],      poe:'802.3at', mounting:'ceiling', weight:0.78, beamwidthH:360, beamwidthV:75  },
    MR56:  { tx:29, antennaGain:6.0, color:'#0d8c82', bands:['2.4','5'],     mimo:'8x8', streams:8, gen:'WiFi 6',  desc:'Ultra HD 8×8',            price:1995, maxClients:250, channelWidths:[20,40,80,160],  poe:'802.3bt', mounting:'ceiling', weight:1.05, beamwidthH:360, beamwidthV:70  },
    MR57:  { tx:29, antennaGain:6.0, color:'#8c4a1a', bands:['2.4','5','6'], mimo:'4x4', streams:4, gen:'WiFi 6E', desc:'Tri-band WiFi 6E',        price:2295, maxClients:200, channelWidths:[20,40,80,160],  poe:'802.3at', mounting:'ceiling', weight:0.91, beamwidthH:360, beamwidthV:75  },
    MR76:  { tx:30, antennaGain:6.5, color:'#8c2020', bands:['2.4','5'],     mimo:'4x4', streams:4, gen:'WiFi 6',  desc:'Rugged outdoor IP67',     price:1595, maxClients:150, channelWidths:[20,40,80],      poe:'802.3at', mounting:'outdoor', weight:1.81, beamwidthH:360, beamwidthV:60  },
    MR78:  { tx:30, antennaGain:6.5, color:'#5a3a8c', bands:['2.4','5'],     mimo:'4x4', streams:4, gen:'WiFi 6',  desc:'Premium outdoor',         price:1895, maxClients:200, channelWidths:[20,40,80],      poe:'802.3at', mounting:'outdoor', weight:2.04, beamwidthH:360, beamwidthV:60  },
    MR86:  { tx:30, antennaGain:7.0, color:'#1a4a8c', bands:['2.4','5'],     mimo:'8x8', streams:8, gen:'WiFi 6',  desc:'Enterprise outdoor 8×8',  price:2995, maxClients:250, channelWidths:[20,40,80,160],  poe:'802.3bt', mounting:'outdoor', weight:3.20, beamwidthH:360, beamwidthV:55  },
  };

  let apIdCounter = 0;

  function createAP(x, y, model, powerOverride) {
    const spec = AP_DB[model];
    if (!spec) return null;
    return {
      id: ++apIdCounter,
      x, y, model,
      tx: powerOverride || spec.tx,
      antennaGain: spec.antennaGain || 0,
      color: spec.color,
      channel: null,
      channelWidth: null,
      mountHeight: 3.0,
    };
  }

  function renderMarker(ap, mainEl, canvas, opts) {
    const el = document.createElement('div');
    el.className = 'ap-marker';
    el.id = 'apm' + ap.id;
    el.style.left = ap.x + 'px';
    el.style.top = ap.y + 'px';
    el.style.background = ap.color;
    el.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,.95)" stroke-width="2.5" stroke-linecap="round">
      <path d="M1.5 8.5C5.2 4.8 8.8 3 12 3s6.8 1.8 10.5 5.5"/>
      <path d="M5 12c1.8-1.8 4.2-3 7-3s5.2 1.2 7 3"/>
      <path d="M8.5 15.5c1-1 2.1-1.5 3.5-1.5s2.5.5 3.5 1.5"/>
      <circle cx="12" cy="19.5" r="1.3" fill="white" stroke="none"/>
    </svg>`;

    const lbl = document.createElement('div');
    lbl.className = 'ap-label';
    lbl.textContent = ap.model;
    el.appendChild(lbl);

    if (ap.channel) {
      const ch = document.createElement('div');
      ch.className = 'ap-channel';
      ch.textContent = 'Ch ' + ap.channel;
      el.appendChild(ch);
    }

    // Drag
    let drag = false, sx, sy, ox, oy;
    el.addEventListener('mousedown', e => {
      const mode = opts.getMode();
      if (mode === 'del') { opts.onRemove(ap.id); return; }
      if (mode !== 'add' && mode !== 'move' && mode !== 'inspect') return;
      drag = true; sx = e.clientX; sy = e.clientY; ox = ap.x; oy = ap.y;
      el.classList.add('selected');
      e.stopPropagation(); e.preventDefault();
    });
    const onMove = e => {
      if (!drag) return;
      const snapSize = opts.getSnap ? opts.getSnap() : 0;
      let nx = ox + e.clientX - sx;
      let ny = oy + e.clientY - sy;
      nx = Math.max(0, Math.min(canvas.width, nx));
      ny = Math.max(0, Math.min(canvas.height, ny));
      if (snapSize > 0) {
        nx = Math.round(nx / snapSize) * snapSize;
        ny = Math.round(ny / snapSize) * snapSize;
      }
      ap.x = nx;
      ap.y = ny;
      el.style.left = ap.x + 'px';
      el.style.top = ap.y + 'px';
      opts.onRedraw();
    };
    const onUp = () => {
      if (drag) { drag = false; el.classList.remove('selected'); }
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);

    // Hover tooltip
    el.addEventListener('mouseenter', () => {
      const tooltip = document.getElementById('tooltip');
      tooltip.style.display = 'block';
      tooltip.style.left = (ap.x + 18) + 'px';
      tooltip.style.top = (ap.y - 12) + 'px';
      const spec = AP_DB[ap.model];
      const eirp = ap.tx + (spec.antennaGain || 0);
      tooltip.innerHTML = `<b>${ap.model}</b> — ${spec.desc}<br>${ap.tx} dBm TX + ${spec.antennaGain || 0} dBi gain = ${eirp} dBm EIRP<br>${spec.mimo} MIMO · ${spec.gen} · Max ${spec.maxClients || '?'} clients<br>Height: ${ap.mountHeight || 3.0}m · ${spec.poe || ''} · ${spec.mounting || ''}${ap.channel ? '<br>Channel: ' + ap.channel : ''}`;
    });
    el.addEventListener('mouseleave', () => {
      document.getElementById('tooltip').style.display = 'none';
    });

    // Right-click context menu
    el.addEventListener('contextmenu', e => {
      e.preventDefault(); e.stopPropagation();
      opts.onContext(ap, e);
    });

    document.getElementById('ap-layer').appendChild(el);
    return { el, cleanup: () => { document.removeEventListener('mousemove', onMove); document.removeEventListener('mouseup', onUp); } };
  }

  function removeMarker(id) {
    const el = document.getElementById('apm' + id);
    if (el) el.remove();
  }

  function updateMarkerChannel(id, channel) {
    const el = document.getElementById('apm' + id);
    if (!el) return;
    let ch = el.querySelector('.ap-channel');
    if (channel) {
      if (!ch) { ch = document.createElement('div'); ch.className = 'ap-channel'; el.appendChild(ch); }
      ch.textContent = 'Ch ' + channel;
    } else if (ch) { ch.remove(); }
  }

  function resetIdCounter() { apIdCounter = 0; }
  function setIdCounter(v) { apIdCounter = v; }

  return { AP_DB, createAP, renderMarker, removeMarker, updateMarkerChannel, resetIdCounter, setIdCounter };
})();
