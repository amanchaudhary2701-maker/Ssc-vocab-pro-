// Vercel Zero-CORS Multi-Model Rotating Gemini Proxy (v200)
// Supports both AIzaSy (Google AI Studio) & AQ. (Vertex AI Express) keys + 5-Model Quota Rotation + JSON Mode!
module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });

  try {
    const body = (typeof req.body === 'string') ? JSON.parse(req.body) : (req.body || {});
    const apiKey = String(body.apiKey || process.env.GEMINI_API_KEY || '').trim();
    const prompt = String(body.prompt || '').trim();
    const wantJson = body.jsonMode !== false;
    if (!apiKey) return res.status(400).json({ error: 'Missing Gemini API Key' });
    if (!prompt) return res.status(400).json({ error: 'Missing prompt' });

    const isVertex = apiKey.startsWith('AQ.');
    const models = [
      'gemini-2.5-flash-lite',
      'gemini-2.0-flash-lite',
      'gemini-2.0-flash',
      'gemini-2.5-flash',
      'gemini-1.5-flash'
    ];

    const payload = {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.1,
        maxOutputTokens: 4096
      }
    };
    if (wantJson) payload.generationConfig.responseMimeType = 'application/json';

    let lastStatus = 500;
    let lastErr = 'No model responded';

    for (const model of models) {
      const url = isVertex
        ? `https://aiplatform.googleapis.com/v1/publishers/google/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`
        : `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;

      try {
        const ctrl = new AbortController();
        const tm = setTimeout(() => ctrl.abort(), 8500);
        const r = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal: ctrl.signal
        });
        clearTimeout(tm);
        lastStatus = r.status;
        if (r.ok) {
          const j = await r.json();
          const txt = j?.candidates?.[0]?.content?.parts?.[0]?.text || '';
          if (txt.trim()) {
            return res.status(200).json({ ok: true, text: txt, model });
          }
        } else {
          const et = await r.text().catch(() => '');
          lastErr = `${model} (${r.status}): ${et.slice(0, 120)}`;
          // On 400 invalid key, don't waste time trying other models
          if (r.status === 400 && et.toLowerCase().includes('api key')) break;
        }
      } catch (e) {
        lastErr = `${model}: ${e.message || 'timeout'}`;
      }
    }
    return res.status(lastStatus || 502).json({ ok: false, error: lastErr });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message || 'Server error' });
  }
};
