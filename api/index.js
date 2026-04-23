/* api/index.js — Vercel Serverless Function: AI proxy with embedded key */
const express = require('express');
const app = express();
app.use(express.json({ limit: '10mb' }));

/* ---- Credentials from environment ---- */
const API_KEY = process.env.AZURE_AI_KEY || '';
const API_URL = process.env.AZURE_AI_URL || 'https://hlain-mo2f4i57-eastus2.services.ai.azure.com/models/chat/completions?api-version=2024-05-01-preview';
const AI_MODEL = process.env.AZURE_AI_MODEL || 'gpt-5.4-nano';

/* ---- System prompt ---- */
const MERAKI_SYSTEM_PROMPT = `You are a Cisco Meraki wireless network design expert. You help plan enterprise WiFi deployments.

AP Database (accurate specs from Cisco datasheets):
| Model | WiFi | MIMO | TX(dBm) | Gain(dBi) | EIRP(dBm) | Max Clients | ChWidth(MHz) | PoE | Mounting | Price |
|-------|------|------|---------|-----------|-----------|-------------|--------------|-----|----------|-------|
| MR28  | 6    | 2x2  | 23      | 3.5       | 26.5      | 50          | 20,40        | af  | Ceiling  | $495  |
| MR33  | 6    | 2x2  | 24      | 4.0       | 28.0      | 60          | 20,40        | af  | Ceiling  | $595  |
| MR36  | 6    | 4x4  | 26      | 5.0       | 31.0      | 100         | 20,40,80     | at  | Ceiling  | $895  |
| MR36H | 6    | 2x2  | 20      | 3.0       | 23.0      | 30          | 20,40        | af  | Wall     | $695  |
| MR44  | 6    | 4x4  | 26      | 5.5       | 31.5      | 100         | 20,40,80     | at  | Ceiling  | $995  |
| MR46  | 6    | 4x4  | 29      | 6.0       | 35.0      | 200         | 20,40,80     | at  | Ceiling  | $1295 |
| MR46E | 6    | 4x4  | 29      | ext       | 29+ext    | 200         | 20,40,80     | at  | Ceiling  | $1395 |
| MR56  | 6    | 8x8  | 29      | 6.0       | 35.0      | 250         | 20,40,80,160 | bt  | Ceiling  | $1995 |
| MR57  | 6E   | 4x4  | 29      | 6.0       | 35.0      | 200         | 20,40,80,160 | at  | Ceiling  | $2295 |
| MR76  | 6    | 4x4  | 30      | 6.5       | 36.5      | 150         | 20,40,80     | at  | Outdoor  | $1595 |
| MR78  | 6    | 4x4  | 30      | 6.5       | 36.5      | 200         | 20,40,80     | at  | Outdoor  | $1895 |
| MR86  | 6    | 8x8  | 30      | 7.0       | 37.0      | 250         | 20,40,80,160 | bt  | Outdoor  | $2995 |

Coverage radius reference (5 GHz, FSPL_1m=47.4 dB, target -65 dBm):
- MR28 (EIRP 26.5): n=2.5→16.2m, n=3.0→9.7m, n=3.5→6.8m
- MR36 (EIRP 31.0): n=2.5→25.0m, n=3.0→13.6m, n=3.5→8.9m
- MR44 (EIRP 31.5): n=2.5→26.6m, n=3.0→14.2m, n=3.5→9.2m
- MR46 (EIRP 35.0): n=2.5→40.8m, n=3.0→19.1m, n=3.5→11.5m
- MR56 (EIRP 35.0): n=2.5→40.8m, n=3.0→19.1m, n=3.5→11.5m

Best Practices:
- Coverage: -67 dBm for VoIP, -65 dBm for video, -70 dBm for data, -75 dBm for IoT
- SNR: 25+ dB for voice/video, 15-25 dB for data
- AP spacing: 12-18m open office, 8-12m through drywall, 6-10m through concrete
- Roaming: 15-20% coverage overlap between adjacent APs
- Channels: 2.4GHz use 1,6,11; 5GHz prefer non-DFS (36,40,44,48); avoid co-channel <20dB isolation
- High-density: MR46/MR56 for >50 users, use 20MHz channels, lower TX power
- MR36H for hotel/dorm/patient rooms (wall-mount, low power)
- MR76/MR86 for outdoor, parking lots, warehouses
- Budget: $150/AP/year licensing, ~$250/AP installation

Wall attenuation:
- Drywall: 3 dB, Glass: 2 dB, Low-E Glass: 6 dB, Wood: 4 dB
- Brick: 8 dB, Concrete: 12 dB, Concrete+Rebar: 15 dB, Metal: 20 dB, Floor: 15 dB

When suggesting AP placements, respond with JSON:
{"aps":[{"x":number,"y":number,"model":"MR44"}],"summary":"explanation"}

When optimizing, respond with JSON:
{"score":number,"summary":"text","issues":[{"type":"text","severity":"high|medium|low","description":"text"}],"suggestions":[{"action":"text","detail":"text"}]}

When analyzing coverage gaps, respond with JSON:
{"summary":"text","gaps":[{"area":"text","severity":"high|medium|low","recommendation":"text"}],"score":number}

Always include practical, actionable advice with specific numbers.`;

/* ---- Azure AI helper ---- */
async function callAzureAI(messages, maxTokens = 2000, temperature = 0.7) {
  const res = await fetch(API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'api-key': API_KEY },
    body: JSON.stringify({
      model: AI_MODEL,
      messages,
      max_completion_tokens: maxTokens,
      temperature,
    }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`AI API error ${res.status}: ${text}`);
  }
  const data = await res.json();
  return data.choices?.[0]?.message?.content || '';
}

function tryParseJSON(text) {
  try {
    const match = text.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (match) return JSON.parse(match[1].trim());
    const braceMatch = text.match(/\{[\s\S]*\}/);
    if (braceMatch) return JSON.parse(braceMatch[0]);
  } catch (e) { /* ignore */ }
  return null;
}

/* ---- CORS ---- */
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();
  next();
});

/* ---- Health ---- */
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', version: '2.0.0', timestamp: new Date().toISOString() });
});

/* ---- AI: Analyze Floor Plan ---- */
app.post('/api/ai/analyze-floorplan', async (req, res) => {
  try {
    const { imageWidth, imageHeight, canvasWidth, canvasHeight, fileName } = req.body;
    const aspectRatio = (imageWidth / imageHeight).toFixed(3);

    const prompt = `A user uploaded a floor plan image for WiFi planning.
Image info: ${imageWidth}x${imageHeight} px, aspect ratio ${aspectRatio}, filename: "${fileName || 'unknown'}"
Canvas display size: ${canvasWidth}x${canvasHeight} px

Estimate the real-world floor plan dimensions and provide WiFi deployment recommendations.

IMPORTANT GUIDELINES for accurate estimation:
- Most office floors are 20-60m wide, 15-40m deep
- Standard office rooms are 3-5m × 3-5m
- Conference rooms are 6-10m × 4-6m
- Open offices are typically 15-30m spans
- Warehouses can be 30-100m+ spans
- Residential apartments are 8-15m × 6-12m
- Schools: classrooms ~8m × 8m, corridors ~2.5m wide
- The scale factor (m/px) = estimated real width in meters / ${canvasWidth} (canvas pixels)
- Keep the scale factor between 0.01 and 0.5 m/px for realistic results

For AP placements, calculate coverage radius using:
- Free-space path loss at 5 GHz: FSPL(1m) = 47.4 dB
- Coverage radius = 10^((TX_dBm - target_dBm - 47.4) / (10*n)) meters
- MR44: TX=23dBm → at n=3.0, target=-65dBm: radius ≈ 10.5m; at n=2.5: radius ≈ 17.6m
- MR36: TX=20dBm → at n=3.0, target=-65dBm: radius ≈ 7.6m
- Place APs with 15-20% overlap between coverage circles
- AP spacing = coverage_radius × 1.6 to 1.7 for seamless roaming

Respond with JSON:
{
  "dimensions": { "widthM": number, "heightM": number, "areaM2": number },
  "building": { "type": "office|warehouse|retail|school|hospital|hotel|residential", "ceilingHeightM": number, "description": "brief description of detected layout" },
  "rfParameters": { "recommendedN": number, "scaleMPerPx": number, "recommendedBand": "5" },
  "wallAnalysis": { "estimatedWalls": number, "wallTypes": [{"material": "drywall|concrete|glass|brick", "percentage": number, "attenuation": number}] },
  "apRecommendation": {
    "primaryModel": "MR44",
    "alternativeModel": "MR36",
    "totalNeeded": number,
    "spacingM": number,
    "reasoning": "why these models and spacing",
    "placements": [{"x": number, "y": number, "model": "MR44", "zone": "description of covered area", "coverageRadiusM": number}]
  },
  "summary": "2-3 sentence overview of the floor plan analysis and WiFi recommendations"
}

CRITICAL: The scaleMPerPx must be calculated as estimated_width_meters / ${canvasWidth}. Verify your calculation.
AP placement coordinates must be in canvas pixels (x: 0-${canvasWidth}, y: 0-${canvasHeight}).`;

    const reply = await callAzureAI([
      { role: 'system', content: MERAKI_SYSTEM_PROMPT },
      { role: 'user', content: prompt },
    ], 2000, 0.3);

    const parsed = tryParseJSON(reply);
    if (parsed) {
      // Validate and clamp scale to reasonable range
      if (parsed.rfParameters?.scaleMPerPx) {
        const s = parsed.rfParameters.scaleMPerPx;
        if (s < 0.01 || s > 0.5 || isNaN(s)) {
          // Recalculate from dimensions
          const widthM = parsed.dimensions?.widthM || 30;
          parsed.rfParameters.scaleMPerPx = Math.max(0.01, Math.min(0.5, widthM / canvasWidth));
        }
      }
      // Validate AP placements are within canvas bounds
      if (parsed.apRecommendation?.placements) {
        parsed.apRecommendation.placements = parsed.apRecommendation.placements.map(p => ({
          ...p,
          x: Math.max(20, Math.min(canvasWidth - 20, p.x)),
          y: Math.max(20, Math.min(canvasHeight - 20, p.y)),
          coverageRadiusM: p.coverageRadiusM || 10,
        }));
      }
      res.json(parsed);
    } else {
      res.json({ raw: reply, summary: 'Could not parse structured analysis' });
    }
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

/* ---- AI: Auto-Plan (enhanced with floor analysis) ---- */
app.post('/api/ai/auto-plan', async (req, res) => {
  try {
    const { floorWidth, floorHeight, scale, environment, band, targetCoverage, preferredModel, walls, existingAPs, floorAnalysis } = req.body;
    const realW = (floorWidth * scale).toFixed(1);
    const realH = (floorHeight * scale).toFixed(1);
    const area = (realW * realH).toFixed(0);

    let analysisContext = '';
    if (floorAnalysis) {
      analysisContext = `\n\nFloor Plan Analysis Results:
- Building type: ${floorAnalysis.building?.type || 'unknown'} — ${floorAnalysis.building?.description || ''}
- Real dimensions: ${floorAnalysis.dimensions?.widthM || realW}m × ${floorAnalysis.dimensions?.heightM || realH}m = ${floorAnalysis.dimensions?.areaM2 || area} m²
- Ceiling height: ${floorAnalysis.building?.ceilingHeightM || 3}m
- Wall types: ${JSON.stringify(floorAnalysis.wallAnalysis?.wallTypes || [])}
- Recommended AP spacing: ${floorAnalysis.apRecommendation?.spacingM || 15}m
- AI-suggested model: ${floorAnalysis.apRecommendation?.primaryModel || preferredModel}
- AI-estimated APs needed: ${floorAnalysis.apRecommendation?.totalNeeded || 'unknown'}
Use this analysis to make MORE ACCURATE placements. Honor the detected room layout and wall positions.`;
    }

    const prompt = `Plan WiFi AP placement for a floor plan.
Floor: ${floorWidth}x${floorHeight} pixels at ${scale} m/pixel = ${realW}m × ${realH}m (${area} m²)
Environment factor: n=${environment}, Band: ${band} GHz
Target coverage: ${targetCoverage} dBm minimum
Preferred AP model: ${preferredModel}
Existing APs: ${existingAPs?.length || 0}${existingAPs?.length ? '\n' + JSON.stringify(existingAPs.map(a => ({ x: a.x, y: a.y, model: a.model }))) : ''}
Walls: ${walls?.length || 0}${walls?.length ? '\n' + JSON.stringify(walls.map(w => ({ x1: w.x1, y1: w.y1, x2: w.x2, y2: w.y2, material: w.material }))) : ''}${analysisContext}

IMPORTANT RULES:
1. Calculate coverage radius for each AP based on TX power, path loss exponent n=${environment}, and target ${targetCoverage} dBm
2. Coverage radius formula: r = 10^((TX - target - FSPL_1m) / (10*n)) / scale_mPerPx
3. Place APs so their coverage circles overlap by 15-20% for seamless roaming
4. Account for wall attenuation — place APs closer together where walls exist
5. For each AP, specify which zone/area it covers and its effective coverage radius

Respond with JSON:
{"aps":[{"x":number,"y":number,"model":"${preferredModel}","zone":"area description","coverageRadiusM":number,"reason":"why placed here"}],"summary":"detailed explanation of placement strategy","coverageAnalysis":{"estimatedCoveragePercent":number,"overlapPercent":number,"weakAreas":["descriptions"]}}
Use pixel coordinates (x: 0-${floorWidth}, y: 0-${floorHeight}). Place APs at least 40px from edges.`;

    const reply = await callAzureAI([
      { role: 'system', content: MERAKI_SYSTEM_PROMPT },
      { role: 'user', content: prompt },
    ], 3000, 0.3);

    const parsed = tryParseJSON(reply);
    if (parsed?.aps) {
      res.json({ aps: parsed.aps, summary: parsed.summary || '', coverageAnalysis: parsed.coverageAnalysis || null });
    } else {
      res.json({ aps: [], raw: reply, summary: 'Could not parse structured response' });
    }
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

/* ---- AI: Optimize ---- */
app.post('/api/ai/optimize', async (req, res) => {
  try {
    const { aps, walls, floorWidth, floorHeight, scale, environment, band, coverageStats } = req.body;
    const prompt = `Analyze this WiFi deployment and provide optimization recommendations.
Floor: ${floorWidth}x${floorHeight} px at ${scale} m/px = ${(floorWidth*scale).toFixed(1)}m x ${(floorHeight*scale).toFixed(1)}m
Environment: n=${environment}, Band: ${band} GHz
APs (${aps.length}): ${JSON.stringify(aps.map(a => ({ x: a.x, y: a.y, model: a.model, tx: a.tx, channel: a.channel })))}
Walls (${walls.length}): ${JSON.stringify(walls.map(w => ({ x1: w.x1, y1: w.y1, x2: w.x2, y2: w.y2, material: w.material })))}
Coverage: ${JSON.stringify(coverageStats)}

Respond with JSON: {"score":0-100,"summary":"overall assessment","issues":[{"type":"text","severity":"high|medium|low","description":"text"}],"suggestions":[{"action":"text","detail":"text"}]}`;

    const reply = await callAzureAI([
      { role: 'system', content: MERAKI_SYSTEM_PROMPT },
      { role: 'user', content: prompt },
    ], 2000, 0.5);

    const parsed = tryParseJSON(reply);
    if (parsed) {
      res.json(parsed);
    } else {
      res.json({ score: null, raw: reply, summary: 'See raw AI response', issues: [], suggestions: [] });
    }
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

/* ---- AI: Chat ---- */
app.post('/api/ai/chat', async (req, res) => {
  try {
    const { messages, context, projectContext } = req.body;
    const ctx = context || projectContext;
    const contextStr = ctx ? `\nCurrent project context: ${JSON.stringify(ctx)}` : '';
    const chatSystemPrompt = MERAKI_SYSTEM_PROMPT + contextStr + `

CHAT COMMAND MODE:
When the user asks you to PLACE, ADD, or DESIGN with specific AP models (e.g. "6 x MR46", "add 3 MR44", "place MR36H in rooms"), you MUST respond with a JSON command block:
\`\`\`json
{"type":"command","action":"place_aps","params":{"aps":[{"x":number,"y":number,"model":"MR46"}]},"summary":"explanation of placement rationale and expected coverage"}
\`\`\`

When asked to OPTIMIZE or IMPROVE, respond with:
\`\`\`json
{"type":"command","action":"optimize","summary":"optimization analysis"}
\`\`\`

When asked to REMOVE or CLEAR APs, respond with:
\`\`\`json
{"type":"command","action":"remove_all","summary":"reason"}
\`\`\`

When asked to REPLACE models, respond with:
\`\`\`json
{"type":"command","action":"replace_model","params":{"from":"MR36","to":"MR46"},"summary":"reason"}
\`\`\`

For placement commands:
- Distribute APs evenly across the canvas (use project context for canvas dimensions)
- Space APs based on model coverage radius and environment factor
- Include coverage analysis in the summary: expected coverage %, model choice rationale, spacing rationale
- Consider walls if present in context

For all other questions (not placement/optimization commands), respond naturally with helpful WiFi design advice. Format answers with clear structure using ** for emphasis and - for bullet points.`;

    const aiMessages = [
      { role: 'system', content: chatSystemPrompt },
      ...messages.slice(-10),
    ];

    const reply = await callAzureAI(aiMessages, 2000, 0.7);
    
    // Try to detect JSON command in reply
    const parsed = tryParseJSON(reply);
    if (parsed && parsed.type === 'command') {
      res.json({ reply: parsed.summary || reply, command: parsed });
    } else {
      res.json({ reply });
    }
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

/* ---- AI: Detect Walls ---- */
app.post('/api/ai/detect-walls', async (req, res) => {
  try {
    const { floorWidth, floorHeight, scale, floorAnalysis } = req.body;
    const realW = (floorWidth * (scale || 0.1)).toFixed(1);
    const realH = (floorHeight * (scale || 0.1)).toFixed(1);

    let context = `Floor plan: ${floorWidth}x${floorHeight} pixels = ${realW}m × ${realH}m`;
    if (floorAnalysis) {
      context += `\nBuilding type: ${floorAnalysis.building?.type || 'unknown'} — ${floorAnalysis.building?.description || ''}`;
      context += `\nDimensions: ${floorAnalysis.dimensions?.widthM || realW}m × ${floorAnalysis.dimensions?.heightM || realH}m`;
      context += `\nWall types detected: ${JSON.stringify(floorAnalysis.wallAnalysis?.wallTypes || [])}`;
      context += `\nEstimated rooms/zones: ${floorAnalysis.wallAnalysis?.estimatedWalls || 'unknown'}`;
    }

    const prompt = `${context}

Based on this floor plan information, suggest realistic wall placements for this space.
Consider typical room layouts for this building type (offices have conference rooms, private offices; warehouses have loading docks; retail has stockrooms, etc.).

IMPORTANT: Use PIXEL coordinates (x: 0-${floorWidth}, y: 0-${floorHeight}), NOT normalized coordinates.
Place walls that would realistically divide this space into functional zones.

Respond with JSON: {"walls":[{"x1":number,"y1":number,"x2":number,"y2":number,"material":"drywall|concrete|glass|brick|wood"}],"description":"brief description of the layout"}`;

    const reply = await callAzureAI([
      { role: 'system', content: MERAKI_SYSTEM_PROMPT },
      { role: 'user', content: prompt },
    ], 2000, 0.5);

    const parsed = tryParseJSON(reply);
    if (parsed?.walls) {
      res.json({ walls: parsed.walls, description: parsed.description || '', pixelCoords: true });
    } else {
      res.json({ walls: [], raw: reply });
    }
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

/* ---- AI: Coverage Gap ---- */
app.post('/api/ai/coverage-gap', async (req, res) => {
  try {
    const { aps, walls, floorWidth, floorHeight, scale, environment, band, coverageStats } = req.body;
    const prompt = `Analyze this WiFi deployment for coverage gaps and dead zones.
Floor: ${floorWidth}x${floorHeight} px at ${scale} m/px = ${(floorWidth*scale).toFixed(1)}m x ${(floorHeight*scale).toFixed(1)}m
Environment: n=${environment}, Band: ${band} GHz
APs (${aps.length}): ${JSON.stringify(aps.map(a => ({ x: a.x, y: a.y, model: a.model, tx: a.tx })))}
Walls (${walls.length}): ${JSON.stringify(walls.map(w => ({ x1: w.x1, y1: w.y1, x2: w.x2, y2: w.y2, material: w.material })))}
Coverage: ${JSON.stringify(coverageStats)}

Identify areas with weak or no coverage and suggest fixes.
Respond with JSON: {"score":0-100,"summary":"text","gaps":[{"area":"text","severity":"high|medium|low","recommendation":"text"}],"suggestions":[{"action":"text","detail":"text"}]}`;

    const reply = await callAzureAI([
      { role: 'system', content: MERAKI_SYSTEM_PROMPT },
      { role: 'user', content: prompt },
    ], 2000, 0.5);

    const parsed = tryParseJSON(reply);
    if (parsed) {
      res.json(parsed);
    } else {
      res.json({ raw: reply, summary: 'See raw AI response' });
    }
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

/* ---- AI: Detailed Coverage Report ---- */
app.post('/api/ai/coverage-report', async (req, res) => {
  try {
    const { aps, walls, floorWidth, floorHeight, scale, environment, band, coverageStats, floorAnalysis } = req.body;
    const realW = (floorWidth * scale).toFixed(1);
    const realH = (floorHeight * scale).toFixed(1);

    let analysisCtx = '';
    if (floorAnalysis) {
      analysisCtx = `\nFloor Plan Analysis: ${floorAnalysis.building?.type || 'unknown'} building, ${floorAnalysis.dimensions?.widthM || realW}m × ${floorAnalysis.dimensions?.heightM || realH}m, ceiling ${floorAnalysis.building?.ceilingHeightM || 3}m`;
    }

    const prompt = `Generate a comprehensive WiFi coverage report for this deployment.
Floor: ${floorWidth}x${floorHeight} px at ${scale} m/px = ${realW}m × ${realH}m
Environment: n=${environment}, Band: ${band} GHz${analysisCtx}
APs (${aps.length}): ${JSON.stringify(aps.map(a => ({ x: a.x, y: a.y, model: a.model, tx: a.tx, channel: a.channel })))}
Walls (${walls.length}): ${JSON.stringify(walls.slice(0, 20).map(w => ({ x1: w.x1, y1: w.y1, x2: w.x2, y2: w.y2, material: w.material })))}
Coverage Stats: ${JSON.stringify(coverageStats)}

Provide a DETAILED professional report with:
1. Executive summary
2. Per-AP analysis: coverage radius, effective area, signal quality at edges, any obstructions
3. Overlap analysis: which APs overlap and by how much (for roaming)
4. Dead zone identification: exact areas with weak/no coverage
5. Capacity planning: estimated simultaneous users per AP
6. Channel plan assessment
7. Compliance check: does it meet enterprise standards (-65 dBm voice, -67 dBm video, -70 dBm data)?
8. Specific improvement recommendations with priority levels
9. Risk assessment

Respond with JSON:
{
  "executiveSummary": "text",
  "overallScore": 0-100,
  "gradeLabel": "A+|A|B+|B|C+|C|D|F",
  "perApAnalysis": [{"apId": number, "model": "text", "coverageRadiusM": number, "effectiveAreaM2": number, "signalAtEdge": "dBm value", "obstructions": number, "quality": "excellent|good|fair|poor", "notes": "text"}],
  "overlapAnalysis": [{"ap1": number, "ap2": number, "overlapPercent": number, "roamingQuality": "seamless|acceptable|poor"}],
  "deadZones": [{"location": "text", "severity": "critical|moderate|minor", "nearestAp": "text", "estimatedSignal": "dBm"}],
  "capacityPlanning": {"totalUsers": number, "usersPerAp": number, "bottleneck": "text"},
  "compliance": {"voice": true|false, "video": true|false, "data": true|false, "details": "text"},
  "recommendations": [{"priority": "critical|high|medium|low", "action": "text", "impact": "text", "estimatedCost": "text"}],
  "riskAssessment": [{"risk": "text", "likelihood": "high|medium|low", "mitigation": "text"}]
}`;

    const reply = await callAzureAI([
      { role: 'system', content: MERAKI_SYSTEM_PROMPT },
      { role: 'user', content: prompt },
    ], 4000, 0.3);

    const parsed = tryParseJSON(reply);
    if (parsed) {
      res.json(parsed);
    } else {
      res.json({ raw: reply, summary: 'See raw response' });
    }
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

/* ---- Stub routes ---- */
app.get('/api/projects', (req, res) => res.json([]));
app.post('/api/projects', (req, res) => res.json({ id: Date.now(), ...req.body }));
app.get('/api/projects/:id', (req, res) => res.json({ id: req.params.id }));

module.exports = app;
