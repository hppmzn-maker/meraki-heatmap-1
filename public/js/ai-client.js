/* ai-client.js — Frontend client for AI backend APIs */
const AIClient = (() => {
  async function _post(url, body) {
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!resp.ok) {
      const text = await resp.text();
      throw new Error(`API error ${resp.status}: ${text}`);
    }
    return resp.json();
  }

  async function autoPlan(params) {
    return _post('/api/ai/auto-plan', params);
  }

  async function optimize(params) {
    return _post('/api/ai/optimize', params);
  }

  async function chat(messages, projectContext) {
    return _post('/api/ai/chat', { messages, projectContext });
  }

  async function coverageGap(params) {
    return _post('/api/ai/coverage-gap', params);
  }

  async function analyzeFloorplan(params) {
    return _post('/api/ai/analyze-floorplan', params);
  }

  async function coverageReport(params) {
    return _post('/api/ai/coverage-report', params);
  }

  async function detectWalls(params) {
    return _post('/api/ai/detect-walls', params);
  }

  return { autoPlan, optimize, chat, coverageGap, analyzeFloorplan, coverageReport, detectWalls };
})();
