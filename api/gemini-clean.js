// Vercel Zero-CORS Gemini Proxy (v205 - Dynamic /v1beta/models Auto-Discovery for 2026 AQ.* & AIza* Keys!)
let cachedModels = null;
let cachedAt = 0;

async function discoverLiveModels(key) {
  if (cachedModels && cachedModels.length && (Date.now() - cachedAt) < 600000) return cachedModels;
  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?pageSize=100&key=${encodeURIComponent(key)}`, {
      headers: { 'x-goog-api-key': key }
    });
    if (r.ok) {
      const j = await r.json();
      const list = (j.models || [])
        .filter(m => m && m.name && Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
        .map(m => String(m.name).replace(/^models\//, ''))
        .filter(n => n.includes('gemini') && !n.includes('tts') && !n.includes('image') && !n.includes('audio') && !n.includes('embedding') && !n.includes('robotics'));
      // Sort: prefer newest flash-lite / flash models first (fastest & highest quota!)
      list.sort((a, b) => {
        const score = (s) => (s.includes('flash-lite') ? 40 : s.includes('flash') ? 30 : s.includes('pro') ? 10 : 0)
                           + (s.includes('3.') ? 25 : s.includes('3-') ? 22 : s.includes('2.5') ? 15 : 0)
                           - (s.includes('exp') || s.includes('thinking') ? 5 : 0);
        return score(b) - score(a);
      });
      if (list.length) {
        cachedModels = list.slice(0, 6);
        cachedAt = Date.now();
        return cachedModels;
      }
    }
  } catch (e) {}
  return ['gemini-flash-latest', 'gemini-flash-lite-latest', 'gemini-3-flash-preview', 'gemini-2.5-flash-lite'];
}

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });

  try {
    const body = (typeof req.body === 'string') ? JSON.parse(req.body) : (req.body || {});
    const reqKey = String(body.apiKey || '').trim();
    const envKey = String(process.env.GEMINI_API_KEY || '').trim();
    const prompt = String(body.prompt || '').trim();
    if (!prompt) return res.status(400).json({ error: 'Missing prompt' });

    const keyCandidates = Array.from(new Set([reqKey, envKey].filter(Boolean)));
    if (!keyCandidates.length) return res.status(400).json({ error: 'No Gemini API Key configured' });

    const payload = {
      contents: [{ role: 'user', parts: body.imageBase64 ? [{ text: prompt }, { inlineData: { mimeType: 'image/jpeg', data: String(body.imageBase64).replace(/^data:[^,]+,/, '') } }] : [{ text: prompt }] }],
      generationConfig: { temperature: 0.1, maxOutputTokens: 4096 }
    };

    const errs = [];
    let lastStatus = 500;

    for (const key of keyCandidates) {
      const liveModels = await discoverLiveModels(key);
      for (const model of liveModels) {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;
        try {
          const ctrl = new AbortController();
          const tm = setTimeout(() => ctrl.abort(), 9000);
          const r = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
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
            let shortMsg = et.slice(0, 75);
            try { const ej = JSON.parse(et); if (ej?.error?.message) shortMsg = ej.error.message.slice(0, 75); } catch(_) {}
            errs.push(`${model}[${r.status}]: ${shortMsg}`);
          }
        } catch (e) {
          errs.push(`${model}[timeout]`);
        }
      }
    }
    return res.status(lastStatus || 502).json({ ok: false, error: errs.join(' | ').slice(0, 220) });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message || 'Server error' });
  }
};
