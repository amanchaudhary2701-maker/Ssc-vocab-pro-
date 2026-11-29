// Vercel Zero-CORS Gemini Proxy (v204 - Native generativelanguage.googleapis.com FIRST for ALL keys including 2026 AQ.* AI Studio keys!)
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

    const models = ['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.0-flash', 'gemini-2.0-flash-lite'];
    const payload = {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.1, maxOutputTokens: 4096 }
    };

    const errs = [];
    let lastStatus = 500;

    for (const key of keyCandidates) {
      // ALWAYS try generativelanguage.googleapis.com FIRST (works for 2026 AQ.* AI Studio keys AND AIza* keys!)
      const surfaces = ['native', ...(key.startsWith('AQ.') ? ['vertex'] : [])];

      for (const surface of surfaces) {
        let surfaceForbidden = false;
        for (const model of models) {
          if (surfaceForbidden) break;
          const url = (surface === 'native')
            ? `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`
            : `https://aiplatform.googleapis.com/v1/publishers/google/models/${model}:generateContent?key=${encodeURIComponent(key)}`;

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
              let shortMsg = et.slice(0, 80);
              try { const ej = JSON.parse(et); if (ej?.error?.message) shortMsg = ej.error.message.slice(0, 80); } catch(_) {}
              errs.push(`${surface}/${model}[${r.status}]: ${shortMsg}`);
              if (r.status === 403 || r.status === 401) surfaceForbidden = true;
            }
          } catch (e) {
            errs.push(`${surface}/${model}[timeout]`);
          }
        }
      }
    }
    return res.status(lastStatus || 502).json({ ok: false, error: errs.join(' | ').slice(0, 220) });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message || 'Server error' });
  }
};
