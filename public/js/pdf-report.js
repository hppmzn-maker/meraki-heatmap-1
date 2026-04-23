/* pdf-report.js — Professional PDF Report Generator using jsPDF */
const PDFReport = (() => {
  const BRAND_BLUE = '#0069d9';
  const BRAND_DARK = '#0f172a';
  const HEADER_H = 18;
  const FOOTER_H = 14;
  const MARGIN = 20;
  const PW = 595.28; // A4 width in pt
  const PH = 841.89; // A4 height in pt
  const CW = PW - MARGIN * 2; // content width

  function createDoc() {
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
    return doc;
  }

  function addHeader(doc, title) {
    doc.setFillColor(0, 105, 217);
    doc.rect(0, 0, PW, HEADER_H + 12, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(255, 255, 255);
    doc.text(title || 'Wireless Site Survey Report', MARGIN, HEADER_H - 2);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.text('Cisco Meraki RF Planner', PW - MARGIN - 120, HEADER_H - 2);
  }

  function addFooter(doc, pageNum, totalPages) {
    doc.setFillColor(15, 23, 42);
    doc.rect(0, PH - FOOTER_H, PW, FOOTER_H, 'F');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(148, 163, 184);
    doc.text('VGC Technology Pte Ltd — Wireless Site Survey Report', MARGIN, PH - 4);
    doc.text(`Page ${pageNum} of ${totalPages}`, PW - MARGIN - 40, PH - 4);
  }

  function sectionTitle(doc, y, text) {
    doc.setFillColor(0, 105, 217);
    doc.rect(MARGIN, y, CW, 22, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(255, 255, 255);
    doc.text(text, MARGIN + 8, y + 15);
    return y + 30;
  }

  function labelValue(doc, y, label, value, x) {
    x = x || MARGIN;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(100, 116, 139);
    doc.text(label + ':', x, y);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 23, 42);
    doc.text(String(value), x + doc.getTextWidth(label + ':  '), y);
    return y + 14;
  }

  function tableRow(doc, y, cols, widths, isHeader, isAlt) {
    const rh = 16;
    if (isHeader) {
      doc.setFillColor(15, 23, 42);
      doc.rect(MARGIN, y, CW, rh, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7);
      doc.setTextColor(255, 255, 255);
    } else {
      if (isAlt) {
        doc.setFillColor(241, 245, 249);
        doc.rect(MARGIN, y, CW, rh, 'F');
      }
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(30, 41, 59);
    }
    let cx = MARGIN + 4;
    cols.forEach((c, i) => {
      doc.text(String(c), cx, y + 11);
      cx += widths[i];
    });
    return y + rh;
  }

  function getHeatmapImage(canvas) {
    return canvas.toDataURL('image/png');
  }

  function getCompositeImage(floorImg, heatmapCanvas) {
    const c = document.createElement('canvas');
    c.width = heatmapCanvas.width;
    c.height = heatmapCanvas.height;
    const ctx = c.getContext('2d');
    if (floorImg && floorImg.src) {
      ctx.drawImage(floorImg, 0, 0, c.width, c.height);
    }
    ctx.drawImage(heatmapCanvas, 0, 0);
    // Draw AP markers
    const markers = document.querySelectorAll('.ap-marker');
    markers.forEach(m => {
      const x = parseInt(m.style.left) + 12;
      const y = parseInt(m.style.top) + 12;
      ctx.beginPath();
      ctx.arc(x, y, 6, 0, Math.PI * 2);
      ctx.fillStyle = m.style.borderColor || '#6366f1';
      ctx.fill();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      const label = m.querySelector('.ap-label')?.textContent || '';
      if (label) {
        ctx.font = 'bold 8px sans-serif';
        ctx.fillStyle = '#fff';
        ctx.fillText(label, x + 8, y + 3);
      }
    });
    return c.toDataURL('image/png');
  }

  async function generate(opts) {
    const {
      projectName, companyName, customerName, projectNumber,
      siteAddress, engineerName, notes,
      floors, settings, heatmapCanvas, floorImg, floorAnalysis,
      clientDensity, totalClients,
    } = opts;

    const doc = createDoc();
    const allAPs = floors.reduce((arr, f) => arr.concat(f.aps), []);
    const allWalls = floors.reduce((arr, f) => arr.concat(f.walls || []), []);
    let totalPages = 0;
    const pages = [];

    // Pre-compute coverage analysis (shared across pages)
    const s = settings;
    const coverage = allAPs.length ? SignalModel.analyzeFloorCoverage(
      allAPs, allWalls, heatmapCanvas.width, heatmapCanvas.height,
      s.scale, s.n, s.band
    ) : { coveragePercent: '0', voiceReadyPercent: '0', videoReadyPercent: '0', dataReadyPercent: '0', totalAreaM2: '0' };

    // ===== PAGE 1: COVER =====
    pages.push(() => {
      doc.setFillColor(15, 23, 42);
      doc.rect(0, 0, PW, PH, 'F');
      // Brand bar
      doc.setFillColor(0, 105, 217);
      doc.rect(0, 0, PW, 8, 'F');
      // Title
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(32);
      doc.setTextColor(255, 255, 255);
      doc.text('Wireless Site Survey', MARGIN, 200);
      doc.setFontSize(28);
      doc.setTextColor(99, 102, 241);
      doc.text('Report', MARGIN, 235);

      // Horizontal rule
      doc.setDrawColor(99, 102, 241);
      doc.setLineWidth(1);
      doc.line(MARGIN, 250, PW - MARGIN, 250);

      // Project info
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(12);
      doc.setTextColor(148, 163, 184);
      let cy = 280;
      const addField = (label, val) => { if (val) { doc.setTextColor(100,116,139); doc.text(label + ':', MARGIN, cy); doc.setTextColor(226,232,240); doc.setFont('helvetica','bold'); doc.text(val, MARGIN + 130, cy); doc.setFont('helvetica','normal'); cy += 24; } };
      addField('Project', projectName);
      addField('Customer', customerName);
      addField('Prepared by', companyName || 'VGC Technology Pte Ltd' || 'VGC Technology Pte Ltd');
      addField('Engineer', engineerName);
      addField('Reference', projectNumber);
      addField('Site', siteAddress);
      addField('Date', new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }));

      // Quick stats box
      cy += 20;
      doc.setFillColor(30, 41, 59);
      doc.roundedRect(MARGIN, cy, CW, 80, 6, 6, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.setTextColor(148, 163, 184);
      doc.text('DESIGN SUMMARY', MARGIN + 16, cy + 18);
      doc.setFontSize(9);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(226, 232, 240);
      const sumY = cy + 34;
      const colW = CW / 4;
      [
        [allAPs.length + ' APs', 'Access Points'],
        [floors.length + ' Floor(s)', 'Floors Surveyed'],
        [settings.band + ' GHz', 'RF Band'],
        [allWalls.length + ' Segments', 'Walls Mapped'],
      ].forEach(([val, lbl], i) => {
        const x = MARGIN + 16 + i * colW;
        doc.setFont('helvetica', 'bold'); doc.setFontSize(14); doc.setTextColor(99,102,241);
        doc.text(val, x, sumY);
        doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(148,163,184);
        doc.text(lbl, x, sumY + 14);
      });

      // Footer info
      doc.setFontSize(9);
      doc.setTextColor(71, 85, 105);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(11);
      doc.setTextColor(148, 163, 184);
      doc.text('VGC Technology Pte Ltd', MARGIN, PH - 60);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      doc.setTextColor(71, 85, 105);
      doc.text('Generated with Cisco Meraki RF Planner Enterprise', MARGIN, PH - 40);
      doc.text('Powered by AI-assisted RF design & signal modeling', MARGIN, PH - 26);
      // Accent bar
      doc.setFillColor(0, 105, 217);
      doc.rect(0, PH - 8, PW, 8, 'F');
    });

    // ===== PAGE 2: EXECUTIVE SUMMARY =====
    pages.push(() => {
      addHeader(doc, 'Executive Summary');
      let y = 50;

      // Floor plan info from AI analysis
      if (floorAnalysis) {
        y = sectionTitle(doc, y, 'SITE & FLOOR PLAN');
        const d = floorAnalysis.dimensions || {};
        const b = floorAnalysis.building || {};
        if (siteAddress) y = labelValue(doc, y, 'Site Address', siteAddress);
        if (b.type) y = labelValue(doc, y, 'Building Type', b.type);
        y = labelValue(doc, y, 'Floor Dimensions', (d.widthM || '?') + ' m × ' + (d.heightM || '?') + ' m');
        y = labelValue(doc, y, 'Total Floor Area', (d.areaM2 || '?') + ' m²');
        if (b.ceilingHeightM) y = labelValue(doc, y, 'Ceiling Height', b.ceilingHeightM + ' m');
        y += 6;
      } else if (siteAddress) {
        y = sectionTitle(doc, y, 'SITE INFORMATION');
        y = labelValue(doc, y, 'Site Address', siteAddress);
        y += 6;
      }

      y = sectionTitle(doc, y, 'DESIGN OVERVIEW');
      y = labelValue(doc, y, 'Total Access Points', allAPs.length);
      y = labelValue(doc, y, 'Total Floors', floors.length);
      y = labelValue(doc, y, 'Total Walls Mapped', allWalls.length);
      y = labelValue(doc, y, 'RF Band', s.band + ' GHz');
      y = labelValue(doc, y, 'Environment Factor (n)', s.n);
      y = labelValue(doc, y, 'Scale', s.scale.toFixed(4) + ' m/px');
      if (totalClients) {
        y = labelValue(doc, y, 'Client Density', clientDensity + ' clients/m²');
        y = labelValue(doc, y, 'Est. Total Clients', totalClients);
        y = labelValue(doc, y, 'Clients per AP (avg)', Math.ceil(totalClients / allAPs.length));
      }
      y += 6;

      y = sectionTitle(doc, y, 'COVERAGE SUMMARY');
      const covPct = parseFloat(coverage.coveragePercent);
      // Grade badge
      const grade = covPct >= 95 ? 'A+' : covPct >= 90 ? 'A' : covPct >= 80 ? 'B' : covPct >= 70 ? 'C' : 'D';
      const gradeColor = covPct >= 90 ? [34, 197, 94] : covPct >= 80 ? [250, 204, 21] : [239, 68, 68];
      doc.setFillColor(...gradeColor);
      doc.roundedRect(PW - MARGIN - 60, y - 8, 50, 40, 4, 4, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(22);
      doc.setTextColor(255, 255, 255);
      doc.text(grade, PW - MARGIN - 45, y + 20);

      y = labelValue(doc, y, 'Coverage (≥ -75 dBm)', coverage.coveragePercent + '%');
      y = labelValue(doc, y, 'Voice Ready (≥ -67 dBm)', coverage.voiceReadyPercent + '%');
      y = labelValue(doc, y, 'Video Ready (≥ -65 dBm)', coverage.videoReadyPercent + '%');
      y = labelValue(doc, y, 'Data Ready (≥ -70 dBm)', coverage.dataReadyPercent + '%');
      y = labelValue(doc, y, 'Floor Area', coverage.totalAreaM2 + ' m²');
      y += 10;

      // Compliance matrix
      y = sectionTitle(doc, y, 'COMPLIANCE MATRIX');
      const hdrs = ['Service', 'Requirement', 'Achieved', 'Status'];
      const widths = [CW * 0.25, CW * 0.25, CW * 0.25, CW * 0.25];
      y = tableRow(doc, y, hdrs, widths, true);
      const rows = [
        ['VoIP / Voice', '≥ -67 dBm, SNR ≥ 25 dB', coverage.voiceReadyPercent + '%', parseFloat(coverage.voiceReadyPercent) >= 90 ? '✓ PASS' : '✗ FAIL'],
        ['Video Conferencing', '≥ -65 dBm, SNR ≥ 25 dB', coverage.videoReadyPercent + '%', parseFloat(coverage.videoReadyPercent) >= 85 ? '✓ PASS' : '✗ FAIL'],
        ['General Data', '≥ -70 dBm, SNR ≥ 15 dB', coverage.dataReadyPercent + '%', parseFloat(coverage.dataReadyPercent) >= 90 ? '✓ PASS' : '✗ FAIL'],
        ['IoT / Sensors', '≥ -75 dBm', coverage.coveragePercent + '%', parseFloat(coverage.coveragePercent) >= 95 ? '✓ PASS' : '✗ FAIL'],
      ];
      rows.forEach((r, i) => {
        y = tableRow(doc, y, r, widths, false, i % 2 === 1);
      });

      // Notes
      if (notes) {
        y += 10;
        y = sectionTitle(doc, y, 'PROJECT NOTES');
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(9);
        doc.setTextColor(30, 41, 59);
        const noteLines = doc.splitTextToSize(notes, CW - 8);
        noteLines.forEach(line => {
          if (y < PH - 40) { doc.text(line, MARGIN + 4, y); y += 12; }
        });
      }
    });

    // ===== PAGE 3: CUSTOMER EXPLANATION =====
    pages.push(() => {
      addHeader(doc, 'Understanding Your Wireless Coverage');
      let y = 50;
      y = sectionTitle(doc, y, 'WHAT THIS REPORT MEANS FOR YOU');
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      doc.setTextColor(30, 41, 59);
      const explanations = [
        'This report presents the results of a predictive wireless site survey for your facility.',
        'Using RF signal propagation modeling based on your floor plan, wall materials, and building',
        'characteristics, we have designed an optimal wireless network layout using Cisco Meraki',
        'access points (APs) to meet your connectivity requirements.',
        '',
        'COVERAGE GRADES EXPLAINED:',
        '  A+ (≥95%): Enterprise-grade — all areas have strong, reliable coverage for all applications.',
        '  A  (≥90%): Excellent — suitable for VoIP, video conferencing, and high-density usage.',
        '  B  (≥80%): Good — reliable for most business applications, some edge areas may be weaker.',
        '  C  (≥70%): Acceptable — basic connectivity; upgrades recommended for voice/video.',
        '  D  (<70%): Needs improvement — additional APs recommended.',
        '',
        'SIGNAL STRENGTH THRESHOLDS:',
        '  ≥ -50 dBm (Excellent): Best performance, highest throughput, ideal for real-time apps.',
        '  -50 to -65 dBm (Good): Reliable for HD video, VoIP, file transfers.',
        '  -65 to -75 dBm (Fair): Adequate for web browsing, email, light streaming.',
        '  -75 to -85 dBm (Weak): Intermittent connectivity, not suitable for business use.',
        '  < -85 dBm: No usable coverage — wireless device will not connect.',
        '',
        'KEY RECOMMENDATIONS:',
      ];
      explanations.forEach(line => {
        doc.text(line, MARGIN + 4, y); y += 11;
      });

      // Dynamic recommendations based on coverage
      const covPctR = parseFloat(coverage.coveragePercent) || 0;
      const recs = [];
      if (covPctR >= 90) recs.push('• Your design achieves excellent coverage. No additional APs are needed.');
      else recs.push('• Consider adding more APs to improve coverage in weak zones.');
      if (parseFloat(coverage.voiceReadyPercent) < 90) recs.push('• VoIP coverage is below recommended 90% — add APs near voice-heavy areas.');
      if (totalClients && allAPs.length > 0) {
        const perAP = Math.ceil(totalClients / allAPs.length);
        recs.push(`• With ${totalClients} estimated clients (${perAP}/AP), ensure AP models support this density.`);
      }
      recs.push('• All Cisco Meraki APs include cloud management via the Meraki Dashboard.');
      recs.push('• Enterprise license (per-AP) is required for full Meraki Dashboard features.');
      recs.forEach(rec => {
        doc.text(rec, MARGIN + 4, y); y += 12;
      });

      if (floorAnalysis?.summary && y < PH - 80) {
        y += 8;
        y = sectionTitle(doc, y, 'AI FLOOR PLAN ANALYSIS');
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8);
        doc.setTextColor(30, 41, 59);
        const sumLines = doc.splitTextToSize(floorAnalysis.summary, CW - 8);
        sumLines.forEach(line => {
          if (y < PH - 40) { doc.text(line, MARGIN + 4, y); y += 10; }
        });
      }
    });

    // ===== PAGE 4: HEATMAP =====
    pages.push(() => {
      addHeader(doc, 'Coverage Heatmap');
      let y = 50;
      y = sectionTitle(doc, y, 'FLOOR PLAN WITH RF COVERAGE OVERLAY');

      // Floor dimensions annotation
      if (floorAnalysis?.dimensions) {
        const d = floorAnalysis.dimensions;
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(9);
        doc.setTextColor(71, 85, 105);
        doc.text(`Floor: ${d.widthM || '?'} m × ${d.heightM || '?'} m  |  Area: ${d.areaM2 || '?'} m²  |  Scale: ${settings.scale.toFixed(4)} m/px`, MARGIN + 4, y);
        y += 14;
      }

      try {
        const compositeImg = getCompositeImage(floorImg, heatmapCanvas);
        const imgW = CW;
        const ratio = heatmapCanvas.height / heatmapCanvas.width;
        const imgH = Math.min(imgW * ratio, PH - y - 160);
        doc.addImage(compositeImg, 'PNG', MARGIN, y, imgW, imgH);

        // Dimension arrows on image
        doc.setDrawColor(34, 197, 94);
        doc.setLineWidth(0.8);
        // Top horizontal dimension
        doc.line(MARGIN, y - 4, MARGIN + imgW, y - 4);
        doc.line(MARGIN, y - 8, MARGIN, y);
        doc.line(MARGIN + imgW, y - 8, MARGIN + imgW, y);
        if (floorAnalysis?.dimensions?.widthM) {
          doc.setFont('helvetica', 'bold'); doc.setFontSize(8); doc.setTextColor(34,197,94);
          doc.text(floorAnalysis.dimensions.widthM + ' m', MARGIN + imgW/2 - 12, y - 6);
        }
        // Left vertical dimension
        doc.line(MARGIN - 4, y, MARGIN - 4, y + imgH);
        doc.line(MARGIN - 8, y, MARGIN, y);
        doc.line(MARGIN - 8, y + imgH, MARGIN, y + imgH);
        if (floorAnalysis?.dimensions?.heightM) {
          doc.setFont('helvetica', 'bold'); doc.setFontSize(8); doc.setTextColor(34,197,94);
          doc.text(floorAnalysis.dimensions.heightM + ' m', MARGIN - 18, y + imgH/2, { angle: 90 });
        }

        y += imgH + 12;
      } catch (e) {
        doc.setFont('helvetica', 'italic');
        doc.setFontSize(10);
        doc.setTextColor(239, 68, 68);
        doc.text('Heatmap image could not be captured.', MARGIN, y + 20);
        y += 40;
      }

      // Legend
      const legendItems = [
        { label: 'Excellent (≥ -50 dBm)', color: [34, 197, 94] },
        { label: 'Good (-50 to -65 dBm)', color: [59, 130, 246] },
        { label: 'Fair (-65 to -75 dBm)', color: [250, 204, 21] },
        { label: 'Weak (-75 to -85 dBm)', color: [239, 68, 68] },
        { label: 'No Coverage (< -85 dBm)', color: [100, 116, 139] },
      ];
      doc.setFontSize(8);
      let lx = MARGIN;
      legendItems.forEach(item => {
        doc.setFillColor(...item.color);
        doc.rect(lx, y, 10, 10, 'F');
        doc.setTextColor(30, 41, 59);
        doc.setFont('helvetica', 'normal');
        doc.text(item.label, lx + 14, y + 8);
        lx += 110;
      });
    });

    // ===== PAGE 5: PER-AP DETAIL =====
    pages.push(() => {
      addHeader(doc, 'Access Point Details');
      let y = 50;
      y = sectionTitle(doc, y, 'ACCESS POINT INVENTORY & COVERAGE ANALYSIS');

      const cols = ['#', 'Model', 'TX (dBm)', 'Gain (dBi)', 'EIRP (dBm)', 'MIMO', 'Gen', 'Radius (m)', 'Area (m²)', 'Edge (dBm)'];
      const widths = [25, 50, 50, 50, 55, 40, 45, 55, 55, 55];
      y = tableRow(doc, y, cols, widths, true);

      allAPs.forEach((ap, i) => {
        if (y > PH - 60) {
          // Would overflow — this is simplified; for large AP counts, need page breaks
          return;
        }
        const spec = APManager.AP_DB[ap.model] || {};
        const gain = ap.antennaGain || spec.antennaGain || 0;
        const eirp = ap.tx + gain;
        const analysis = SignalModel.analyzeAPCoverage(ap, allAPs, allWalls, settings.scale, settings.n, settings.band);
        const row = [
          String(i + 1),
          ap.model,
          String(ap.tx),
          String(gain),
          String(eirp),
          spec.mimo || '',
          spec.gen || '',
          analysis.effectiveRadiusM,
          analysis.effectiveAreaM2,
          analysis.edgeSignal,
        ];
        y = tableRow(doc, y, row, widths, false, i % 2 === 1);
      });

      // Overlap summary
      if (allAPs.length > 1 && y < PH - 120) {
        y += 15;
        y = sectionTitle(doc, y, 'INTER-AP OVERLAP ANALYSIS');
        allAPs.forEach((ap, i) => {
          if (y > PH - 40) return;
          const analysis = SignalModel.analyzeAPCoverage(ap, allAPs, allWalls, settings.scale, settings.n, settings.band);
          if (analysis.overlaps.length) {
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(8);
            doc.setTextColor(30, 41, 59);
            const overlapStr = analysis.overlaps.map(o => `${o.model}(${o.overlapPct}%)`).join(', ');
            doc.text(`AP ${i + 1} (${ap.model}): overlaps with ${overlapStr}`, MARGIN + 4, y);
            y += 12;
          }
        });
      }
    });

    // ===== PAGE 6: BOM & PRICING =====
    pages.push(() => {
      addHeader(doc, 'Bill of Materials & Pricing');
      let y = 50;
      y = sectionTitle(doc, y, 'HARDWARE BILL OF MATERIALS');

      const bom = ProjectIO.generateBOM(floors);
      const bomCols = ['Model', 'Description', 'Qty', 'Unit Price', 'Total'];
      const bomWidths = [70, 200, 40, 75, 75];
      y = tableRow(doc, y, bomCols, bomWidths, true);

      bom.items.forEach((item, i) => {
        y = tableRow(doc, y, [
          item.model,
          item.desc,
          String(item.qty),
          '$' + item.price.toLocaleString(),
          '$' + item.lineTotal.toLocaleString(),
        ], bomWidths, false, i % 2 === 1);
      });

      y += 6;
      // Totals
      const totals = [
        ['Hardware Subtotal', '$' + bom.hardwareTotal.toLocaleString()],
        [`Meraki Licensing (${bom.totalAPs} AP × $150/yr)`, '$' + bom.licenseTotal.toLocaleString()],
        [`Installation (${bom.totalAPs} AP × $250)`, '$' + bom.installTotal.toLocaleString()],
      ];
      totals.forEach(([label, val]) => {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(9);
        doc.setTextColor(71, 85, 105);
        doc.text(label, MARGIN + 4, y + 11);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(15, 23, 42);
        doc.text(val, PW - MARGIN - 60, y + 11);
        y += 16;
      });

      // Grand total
      doc.setFillColor(0, 105, 217);
      doc.rect(MARGIN, y, CW, 24, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(12);
      doc.setTextColor(255, 255, 255);
      doc.text('ESTIMATED TOTAL (Year 1)', MARGIN + 8, y + 16);
      doc.text('$' + bom.grandTotal.toLocaleString(), PW - MARGIN - 80, y + 16);
      y += 40;

      // PoE Requirements
      if (y < PH - 160) {
        y = sectionTitle(doc, y, 'POE & INFRASTRUCTURE REQUIREMENTS');
        const poeCount = { '802.3af': 0, '802.3at': 0, '802.3bt': 0 };
        let totalPoEW = 0;
        allAPs.forEach(ap => {
          const spec = APManager.AP_DB[ap.model] || {};
          const poe = spec.poe || '802.3at';
          poeCount[poe] = (poeCount[poe] || 0) + 1;
          totalPoEW += poe === '802.3bt' ? 60 : poe === '802.3at' ? 30 : 15.4;
        });
        y = labelValue(doc, y, '802.3af (15.4W) ports required', poeCount['802.3af'] || 0);
        y = labelValue(doc, y, '802.3at (30W) ports required', poeCount['802.3at'] || 0);
        y = labelValue(doc, y, '802.3bt (60W) ports required', poeCount['802.3bt'] || 0);
        y = labelValue(doc, y, 'Total PoE budget required', Math.ceil(totalPoEW) + ' W');
        y = labelValue(doc, y, 'Recommended switch ports', allAPs.length + ' (+ 20% headroom = ' + Math.ceil(allAPs.length * 1.2) + ')');
      }
    });

    // ===== PAGE 7: RF METHODOLOGY & APPENDIX =====
    pages.push(() => {
      addHeader(doc, 'Technical Appendix');
      let y = 50;
      y = sectionTitle(doc, y, 'RF METHODOLOGY');
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(30, 41, 59);
      const methodology = [
        'Signal propagation is modeled using the Log-Distance Path Loss model:',
        '  RSSI = EIRP - FSPL(1m) - 10·n·log₁₀(d) - ΣWall_Attenuation',
        '',
        'Where:',
        '  EIRP = Conducted TX Power + Antenna Gain (dBi)',
        '  FSPL(1m) = 20·log₁₀(4π·f/c) — Free-Space Path Loss at 1 meter',
        '  n = Path loss exponent (environment factor): 2.0 (free space) to 4.0 (dense office)',
        '  d = Distance in meters',
        '  Wall attenuation is accumulated for each wall segment intersected by the signal path',
        '',
        'Coverage thresholds:',
        '  Excellent: ≥ -50 dBm   Good: -50 to -65 dBm   Fair: -65 to -75 dBm',
        '  Weak: -75 to -85 dBm   No Coverage: < -85 dBm',
      ];
      methodology.forEach(line => {
        doc.text(line, MARGIN + 4, y);
        y += 11;
      });

      y += 8;
      y = sectionTitle(doc, y, 'WALL ATTENUATION REFERENCE');
      const wallCols = ['Material', 'Attenuation (dB)', 'Typical Use'];
      const wallWidths = [130, 120, CW - 250];
      y = tableRow(doc, y, wallCols, wallWidths, true);
      const wallRows = [
        ['Drywall / Plasterboard', '3 dB', 'Office partitions, residential walls'],
        ['Glass (standard)', '2 dB', 'Windows, glass partitions'],
        ['Low-E Glass', '6 dB', 'Energy-efficient windows'],
        ['Wood / Door', '4 dB', 'Wooden doors, timber walls'],
        ['Brick', '8 dB', 'Exterior walls, load-bearing'],
        ['Concrete', '12 dB', 'Structural walls, pillars'],
        ['Concrete + Rebar', '15 dB', 'Reinforced structural elements'],
        ['Metal / Elevator', '20 dB', 'Metal walls, elevator shafts'],
        ['Floor (inter-floor)', '15 dB', 'Between floors (vertical)'],
      ];
      wallRows.forEach((r, i) => {
        y = tableRow(doc, y, r, wallWidths, false, i % 2 === 1);
      });

      y += 12;
      y = sectionTitle(doc, y, 'CISCO MERAKI AP SPECIFICATIONS');
      const apCols = ['Model', 'WiFi', 'MIMO', 'TX', 'Gain', 'EIRP', 'Clients', 'PoE', 'Price'];
      const apWidths = [50, 35, 35, 35, 35, 40, 50, 50, 50];
      y = tableRow(doc, y, apCols, apWidths, true);
      Object.entries(APManager.AP_DB).forEach(([model, spec], i) => {
        if (y > PH - 40) return;
        y = tableRow(doc, y, [
          model, spec.gen.replace('WiFi ', ''), spec.mimo,
          spec.tx + '', (spec.antennaGain || 0) + '',
          (spec.tx + (spec.antennaGain || 0)) + '',
          String(spec.maxClients || ''), spec.poe || '', '$' + (spec.price || 0),
        ], apWidths, false, i % 2 === 1);
      });
    });

    // Render all pages with headers and footers
    totalPages = pages.length;
    pages.forEach((renderPage, i) => {
      if (i > 0) doc.addPage();
      renderPage();
      if (i > 0) { // Skip footer on cover
        addFooter(doc, i + 1, totalPages);
      }
    });

    return doc;
  }

  async function generateAndDownload(opts) {
    const doc = await generate(opts);
    const filename = (opts.projectName || 'Meraki-Site-Survey') + '-Report.pdf';
    doc.save(filename);
    return filename;
  }

  return { generate, generateAndDownload };
})();
