// Vercel Hardened Gemini Proxy (v272 - Origin Guard + Rate Limit + Payload Caps + Dynamic Model Discovery)
let cachedModels = null;
let cachedAt = 0;

// Lightweight per-IP sliding window rate limiter (30 requests / 60 seconds)
const _ipBuckets = new Map();
const RATE_WINDOW_MS = 60000;
const RATE_MAX_REQ = 30;
const MAX_PROMPT_CHARS = 28000;
const MAX_IMAGE_B64_CHARS = 8 * 1024 * 1024; // ~6MB raw binary

function isAllowedOrigin(origin) {
  if (!origin || origin === 'null') return true; // Same-origin / PWA / Android WebView
  try {
    const u = new URL(origin);
    const h = (u.hostname || '').toLowerCase();
    return (
      h === 'ssc-vocab-pro.vercel.app' ||
      h.endsWith('.vercel.app') ||
      h === 'localhost' ||
      h === '127.0.0.1'
    );
  } catch (e) {
    return false;
  }
}

function checkRateLimit(req) {
  const fwd = String((req.headers && (req.headers['x-forwarded-for'] || req.headers['x-real-ip'])) || 'local');
  const ip = fwd.split(',')[0].trim() || 'local';
  const now = Date.now();
  let arr = _ipBuckets.get(ip) || [];
  arr = arr.filter(t => now - t < RATE_WINDOW_MS);
  if (arr.length >= RATE_MAX_REQ) {
    _ipBuckets.set(ip, arr);
    return false;
  }
  arr.push(now);
  _ipBuckets.set(ip, arr);
  if (_ipBuckets.size > 500) {
    for (const [k, v] of _ipBuckets.entries()) {
      if (!v.length || now - v[v.length - 1] > RATE_WINDOW_MS) _ipBuckets.delete(k);
    }
  }
  return true;
}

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
  const origin = String((req.headers && req.headers.origin) || '');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  if (!isAllowedOrigin(origin)) {
    return res.status(403).json({ ok: false, error: 'Forbidden origin' });
  }
  res.setHeader('Access-Control-Allow-Origin', origin || '*');
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });

  if (!checkRateLimit(req)) {
    return res.status(429).json({ ok: false, error: 'Too many requests. Please wait a minute and retry.' });
  }

  try {
    const body = (typeof req.body === 'string') ? JSON.parse(req.body) : (req.body || {});
    const reqKey = String(body.apiKey || '').trim();
    const envKey = String(process.env.GEMINI_API_KEY || '').trim();
    const prompt = String(body.prompt || '').trim();
    if (!prompt) return res.status(400).json({ error: 'Missing prompt' });
    if (prompt.length > MAX_PROMPT_CHARS) {
      return res.status(413).json({ ok: false, error: 'Prompt exceeds maximum allowed length' });
    }
    const imgB64 = body.imageBase64 ? String(body.imageBase64).replace(/^data:[^,]+,/, '') : '';
    if (imgB64.length > MAX_IMAGE_B64_CHARS) {
      return res.status(413).json({ ok: false, error: 'Image payload too large (max 6MB)' });
    }

    const keyCandidates = Array.from(new Set([reqKey, envKey].filter(Boolean)));
    if (!keyCandidates.length) return res.status(400).json({ error: 'No Gemini API Key configured' });

    const payload = {
      contents: [{ role: 'user', parts: imgB64 ? [{ text: prompt }, { inlineData: { mimeType: 'image/jpeg', data: imgB64 } }] : [{ text: prompt }] }],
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
