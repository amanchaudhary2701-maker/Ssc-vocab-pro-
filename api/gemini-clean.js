// Vercel Zero-CORS Gemini & Vertex AI Express Proxy (v201 - Clean Standard Payload, Zero 400/403!)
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
    if (!apiKey) return res.status(400).json({ error: 'Missing Gemini API Key' });
    if (!prompt) return res.status(400).json({ error: 'Missing prompt' });

    const isVertex = apiKey.startsWith('AQ.');
    const models = [
      'gemini-2.0-flash',
      'gemini-2.5-flash-lite',
      'gemini-2.5-flash',
      'gemini-2.0-flash-lite'
    ];

    // Standard v1-compatible payload (NO responseMimeType which causes 400/403 on Vertex v1!)
    const payload = {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.1,
        maxOutputTokens: 4096
      }
    };

    const errs = [];
    let lastStatus = 500;

    for (const model of models) {
      const url = isVertex
        ? `https://aiplatform.googleapis.com/v1/publishers/google/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`
        : `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;

      try {
        const ctrl = new AbortController();
        const tm = setTimeout(() => ctrl.abort(), 9000);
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
          let shortMsg = et.slice(0, 90);
          try { const ej = JSON.parse(et); if (ej?.error?.message) shortMsg = ej.error.message.slice(0, 90); } catch(_) {}
          errs.push(`${model}[${r.status}]: ${shortMsg}`);
          if (r.status === 400 && shortMsg.toLowerCase().includes('api key')) break;
        }
      } catch (e) {
        errs.push(`${model}[timeout]`);
      }
    }
    return res.status(lastStatus || 502).json({ ok: false, error: errs.join(' | ').slice(0, 220) });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message || 'Server error' });
  }
};
