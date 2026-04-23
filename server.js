require('dotenv').config();
const express = require('express');
const path = require('path');
const fs = require('fs');
const multer = require('multer');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json({ limit: '50mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const projectsDir = path.join(__dirname, 'projects');
const reportsDir = path.join(__dirname, 'reports');
if (!fs.existsSync(projectsDir)) fs.mkdirSync(projectsDir);
if (!fs.existsSync(reportsDir)) fs.mkdirSync(reportsDir);

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

/* ---- Azure AI (DeepSeek-V3.2) helper ---- */
async function callAzureOpenAI(messages, options = {}) {
  const url = process.env.AZURE_AI_ENDPOINT;
  const key = process.env.AZURE_AI_KEY;

  if (!url || !key) {
    return { error: 'Azure AI not configured. Set AZURE_AI_ENDPOINT and AZURE_AI_KEY in .env' };
  }

  const body = {
    messages,
    max_tokens: options.maxTokens || 4096,
    temperature: options.temperature ?? 0.7,
  };

  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'api-key': key },
    body: JSON.stringify(body),
  });

  if (!resp.ok) {
    const text = await resp.text();
    return { error: `Azure AI error ${resp.status}: ${text}` };
  }
  const data = await resp.json();
  return { content: data.choices?.[0]?.message?.content || '' };
}

/* ---- Meraki system prompt ---- */
const MERAKI_SYSTEM_PROMPT = `You are an expert Cisco Meraki WiFi network designer and consultant. You specialize in:
- Cisco Meraki AP models: MR28, MR36, MR36H, MR46, MR56, MR57 (WiFi 6E tri-band), MR76, MR86 (outdoor)
- RF propagation, signal planning, and heatmap analysis
- Channel planning for 2.4 GHz (channels 1,6,11), 5 GHz (UNII-1/2/2e/3), and 6 GHz bands
- High-density deployments, warehouse/office/hospital environments
- Meraki Dashboard configuration best practices

Key Meraki AP specs:
- MR28: Entry dual-band, 23 dBm TX, 2x2 MIMO, WiFi 6
- MR36: Standard dual-band, 26 dBm TX, 4x4 MIMO, WiFi 6
- MR36H: Wall plate, 20 dBm TX, 2x2 MIMO, WiFi 6
- MR46: High-density 4x4, 29 dBm TX, 4x4 MIMO, WiFi 6
- MR56: Ultra HD 8x8, 29 dBm TX, 8x8 MIMO, WiFi 6
- MR57: Tri-band WiFi 6E, 29 dBm TX, 4x4 MIMO, includes 6 GHz
- MR76: Outdoor, 30 dBm TX, 4x4 MIMO, IP67
- MR86: Outdoor Enterprise, 30 dBm TX, 8x8 MIMO, IP67

Meraki best practices:
- 5 GHz preferred for most deployments (better throughput, less interference)
- Use 20 MHz channels in high-density, 40 MHz in standard, 80 MHz only where capacity permits
- Target -65 dBm or better for voice/video, -70 dBm for data
- Minimum SNR of 25 dB for reliable connectivity
- AP-to-AP spacing: 10-15m indoors (open), 8-12m with walls
- Avoid placing APs directly above each other on adjacent floors
- Use Auto RF power management in Meraki Dashboard for production
- MR46/MR56 for lecture halls, auditoriums, stadiums (high client count)
- MR36H for hotel rooms, dorm rooms, patient rooms (wall-mount)
- MR76/MR86 for parking lots, courtyards, warehouses

Wall attenuation reference:
- Drywall/gypsum: 3 dB
- Glass (standard): 2 dB
- Glass (low-e coated): 6 dB
- Wood door: 4 dB
- Brick: 8 dB
- Concrete: 12 dB
- Concrete + rebar: 15 dB
- Metal/elevator: 20 dB
- Floor/ceiling (concrete): 15 dB per floor

Always give practical, actionable advice. When suggesting AP placements, be specific about model, quantity, and positioning rationale.`;

/* ---- AI Routes ---- */

// AI Auto-Plan: suggest AP placements
app.post('/api/ai/auto-plan', async (req, res) => {
  const { floorWidth, floorHeight, scale, environment, band, targetCoverage, preferredModel, walls, existingAPs } = req.body;

  const userMsg = `Design a WiFi network for the following floor plan:
- Floor dimensions: ${floorWidth}px x ${floorHeight}px (scale: 1px = ${scale}m)
- Real dimensions: ${(floorWidth * scale).toFixed(1)}m x ${(floorHeight * scale).toFixed(1)}m
- Environment: path loss exponent n=${environment}
- Frequency band: ${band} GHz
- Target coverage: ${targetCoverage || -65} dBm minimum
- Preferred AP model: ${preferredModel || 'MR36'}
- Existing walls: ${walls?.length || 0} wall segments defined
- Existing APs: ${existingAPs?.length || 0}

${walls?.length ? 'Wall segments (x1,y1,x2,y2,material): ' + JSON.stringify(walls.slice(0, 20)) : 'No walls defined.'}

Please respond with a JSON object containing:
{
  "aps": [{"x": <px>, "y": <px>, "model": "<model>", "rationale": "<why>"}],
  "summary": "<brief explanation of the design>",
  "tips": ["<tip1>", "<tip2>"]
}

Place APs for optimal coverage with minimal co-channel interference. Coordinates should be in pixels within the floor dimensions. Ensure edge areas have adequate coverage.`;

  const result = await callAzureOpenAI([
    { role: 'system', content: MERAKI_SYSTEM_PROMPT },
    { role: 'user', content: userMsg }
  ], { temperature: 0.4 });

  if (result.error) return res.status(500).json(result);

  try {
    const cleaned = result.content.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
    const parsed = JSON.parse(cleaned);
    res.json(parsed);
  } catch {
    res.json({ raw: result.content });
  }
});

// AI Optimize: suggest improvements to existing layout
app.post('/api/ai/optimize', async (req, res) => {
  const { aps, walls, floorWidth, floorHeight, scale, environment, band, coverageStats } = req.body;

  const userMsg = `Analyze and optimize this existing WiFi deployment:
- Floor: ${(floorWidth * scale).toFixed(1)}m x ${(floorHeight * scale).toFixed(1)}m (${floorWidth}x${floorHeight}px, scale=${scale}m/px)
- Environment: n=${environment}, Band: ${band} GHz
- Current APs (${aps?.length || 0}): ${JSON.stringify(aps?.map(a => ({ model: a.model, x: a.x, y: a.y, tx: a.tx })) || [])}
- Walls: ${walls?.length || 0} segments
- Coverage stats: ${JSON.stringify(coverageStats || {})}

Provide optimization recommendations as JSON:
{
  "score": <1-100 overall design quality>,
  "issues": [{"type": "gap|overlap|model|channel", "description": "<issue>", "severity": "high|medium|low"}],
  "suggestions": [{"action": "move|add|remove|upgrade", "apId": <id or null>, "detail": "<specific recommendation>", "newX": <px>, "newY": <px>, "newModel": "<model or null>"}],
  "summary": "<overall assessment>"
}`;

  const result = await callAzureOpenAI([
    { role: 'system', content: MERAKI_SYSTEM_PROMPT },
    { role: 'user', content: userMsg }
  ], { temperature: 0.3 });

  if (result.error) return res.status(500).json(result);

  try {
    const cleaned = result.content.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
    res.json(JSON.parse(cleaned));
  } catch {
    res.json({ raw: result.content });
  }
});

// AI Chat: Meraki best-practice assistant
app.post('/api/ai/chat', async (req, res) => {
  const { messages, projectContext } = req.body;

  const systemMsg = MERAKI_SYSTEM_PROMPT + (projectContext
    ? `\n\nCurrent project context:\n${JSON.stringify(projectContext)}`
    : '');

  const allMessages = [
    { role: 'system', content: systemMsg },
    ...(messages || [])
  ];

  const result = await callAzureOpenAI(allMessages, { temperature: 0.7 });
  if (result.error) return res.status(500).json(result);
  res.json({ reply: result.content });
});

// AI Wall Detection: analyze floor plan image
app.post('/api/ai/detect-walls', upload.single('floorplan'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No image uploaded' });

  const base64 = req.file.buffer.toString('base64');
  const mimeType = req.file.mimetype || 'image/png';

  const result = await callAzureOpenAI([
    { role: 'system', content: MERAKI_SYSTEM_PROMPT },
    {
      role: 'user',
      content: [
        {
          type: 'text',
          text: `Analyze this floor plan image. Identify walls and their likely materials.
Return a JSON object:
{
  "walls": [
    {"x1": <% of width>, "y1": <% of height>, "x2": <% of width>, "y2": <% of height>, "material": "drywall|glass|concrete|brick|metal|wood", "attenuation": <dB>}
  ],
  "rooms": [{"name": "<room type>", "centerX": <%>, "centerY": <%>}],
  "description": "<brief description of the floor plan>"
}
Coordinates should be percentages (0-100) of image dimensions. Identify major wall segments, doors, and structural elements.`
        },
        {
          type: 'image_url',
          image_url: { url: `data:${mimeType};base64,${base64}` }
        }
      ]
    }
  ], { maxTokens: 4096, temperature: 0.3 });

  if (result.error) return res.status(500).json(result);

  try {
    const cleaned = result.content.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
    res.json(JSON.parse(cleaned));
  } catch {
    res.json({ raw: result.content });
  }
});

/* ---- Project Routes ---- */

app.post('/api/project/save', (req, res) => {
  const { name, data } = req.body;
  if (!name || !data) return res.status(400).json({ error: 'name and data required' });

  const safeName = name.replace(/[^a-zA-Z0-9_-]/g, '_');
  const filePath = path.join(projectsDir, `${safeName}.json`);
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
  res.json({ ok: true, name: safeName });
});

app.get('/api/project/load/:name', (req, res) => {
  const safeName = req.params.name.replace(/[^a-zA-Z0-9_-]/g, '_');
  const filePath = path.join(projectsDir, `${safeName}.json`);
  if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Project not found' });
  const data = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
  res.json(data);
});

app.get('/api/project/list', (req, res) => {
  const files = fs.readdirSync(projectsDir).filter(f => f.endsWith('.json'));
  const projects = files.map(f => {
    const stat = fs.statSync(path.join(projectsDir, f));
    return { name: f.replace('.json', ''), modified: stat.mtime };
  });
  res.json(projects);
});

app.delete('/api/project/:name', (req, res) => {
  const safeName = req.params.name.replace(/[^a-zA-Z0-9_-]/g, '_');
  const filePath = path.join(projectsDir, `${safeName}.json`);
  if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  res.json({ ok: true });
});

/* ---- Report Generation ---- */
app.post('/api/report/generate', async (req, res) => {
  const PDFDocument = require('pdfkit');
  const { projectName, coverageStats, aps, floors, heatmapImage } = req.body;

  const doc = new PDFDocument({ size: 'A4', margin: 40 });
  const chunks = [];
  doc.on('data', c => chunks.push(c));
  doc.on('end', () => {
    const pdfBuf = Buffer.concat(chunks);
    const fileName = `${(projectName || 'report').replace(/[^a-zA-Z0-9_-]/g, '_')}_${Date.now()}.pdf`;
    fs.writeFileSync(path.join(reportsDir, fileName), pdfBuf);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(pdfBuf);
  });

  // Title
  doc.fontSize(22).fillColor('#1a6fcc').text('Meraki WiFi Heatmap Report', { align: 'center' });
  doc.moveDown(0.3);
  doc.fontSize(11).fillColor('#666').text(`Project: ${projectName || 'Untitled'} | Generated: ${new Date().toLocaleString()}`, { align: 'center' });
  doc.moveDown(1);
  doc.moveTo(40, doc.y).lineTo(555, doc.y).strokeColor('#ddd').stroke();
  doc.moveDown(1);

  // Heatmap image
  if (heatmapImage) {
    try {
      const imgBuf = Buffer.from(heatmapImage.replace(/^data:image\/\w+;base64,/, ''), 'base64');
      doc.image(imgBuf, { fit: [515, 300], align: 'center' });
      doc.moveDown(1);
    } catch { /* skip image on error */ }
  }

  // AP inventory
  doc.fontSize(14).fillColor('#1a1f2e').text('Access Point Inventory');
  doc.moveDown(0.5);
  if (aps?.length) {
    aps.forEach((ap, i) => {
      doc.fontSize(10).fillColor('#333').text(
        `${i + 1}. ${ap.model} — TX: ${ap.tx} dBm — Position: (${Math.round(ap.x)}, ${Math.round(ap.y)})`,
        { indent: 10 }
      );
    });
  } else {
    doc.fontSize(10).fillColor('#666').text('No APs placed.', { indent: 10 });
  }
  doc.moveDown(1);

  // Coverage stats
  doc.fontSize(14).fillColor('#1a1f2e').text('Coverage Statistics');
  doc.moveDown(0.5);
  if (coverageStats) {
    const labels = ['Excellent (>-50 dBm)', 'Good (-50 to -65)', 'Fair (-65 to -75)', 'Weak (-75 to -85)', 'No signal (<-85)'];
    const keys = ['excellent', 'good', 'fair', 'weak', 'none'];
    keys.forEach((k, i) => {
      doc.fontSize(10).fillColor('#333').text(`${labels[i]}: ${coverageStats[k] || '—'}`, { indent: 10 });
    });
  }

  doc.end();
});

/* ---- Start ---- */
app.listen(PORT, () => {
  console.log(`Meraki Heatmap Planner running at http://localhost:${PORT}`);
  console.log(`Azure AI (DeepSeek-V3.2): ${process.env.AZURE_AI_ENDPOINT ? 'configured' : 'NOT configured (AI features disabled)'}`);
});
