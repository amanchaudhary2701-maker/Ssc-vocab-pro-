// Vercel Enterprise Server-Side Admin Auth (v275 - Timing-Safe PIN + HMAC-SHA256 Signed Token + Server IP Lockout)
const crypto = require('crypto');

const _ipFails = new Map();
const MAX_FAILS = 5;
const LOCK_MS = 15 * 60 * 1000; // 15-minute server-side lockout
const TOKEN_TTL_MS = 2 * 60 * 60 * 1000; // 2-hour signed session

function isAllowedOrigin(origin) {
  if (!origin || origin === 'null') return true;
  try {
    const h = new URL(origin).hostname.toLowerCase();
    return h === 'ssc-vocab-pro.vercel.app' || h.endsWith('.vercel.app') || h === 'localhost' || h === '127.0.0.1';
  } catch (e) { return false; }
}

function getClientIp(req) {
  const fwd = String((req.headers && (req.headers['x-forwarded-for'] || req.headers['x-real-ip'])) || 'local');
  return fwd.split(',')[0].trim() || 'local';
}

function safeEqualStr(a, b) {
  const ba = Buffer.from(String(a || ''), 'utf8');
  const bb = Buffer.from(String(b || ''), 'utf8');
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function getSigningKey(pin) {
  const secret = String(process.env.ADMIN_TOKEN_SECRET || process.env.GEMINI_API_KEY || pin || 'ssc-vocab-pro-fallback');
  return crypto.createHash('sha256').update(secret + ':v275-admin-auth').digest();
}

function signToken(payloadObj, pin) {
  const data = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
  const sig = crypto.createHmac('sha256', getSigningKey(pin)).update(data).digest('base64url');
  return `${data}.${sig}`;
}

function verifyToken(token, pin) {
  const parts = String(token || '').split('.');
  if (parts.length !== 2) return null;
  const [data, sig] = parts;
  const expected = crypto.createHmac('sha256', getSigningKey(pin)).update(data).digest('base64url');
  if (!safeEqualStr(sig, expected)) return null;
  try {
    const obj = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
    if (!obj || !obj.exp || Date.now() > obj.exp) return null;
    return obj;
  } catch (e) { return null; }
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
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') return res.status(200).end();

  const serverPin = String(process.env.ADMIN_SECRET_PIN || '').trim();

  // Status check (does not reveal PIN, only whether server-side PIN enforcement is configured)
  if (req.method === 'GET') {
    return res.status(200).json({
      ok: true,
      configured: !!serverPin,
      version: 'v275',
      lockoutPolicy: '5 fails -> 15 min IP block'
    });
  }

  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'POST or GET only' });

  try {
    const body = (typeof req.body === 'string') ? JSON.parse(req.body) : (req.body || {});
    const action = String(body.action || 'login');

    // Graceful non-breaking mode if user hasn't set ADMIN_SECRET_PIN in Vercel Env Vars yet
    if (!serverPin) {
      return res.status(200).json({
        ok: true,
        configured: false,
        mode: 'fallback_not_configured',
        message: 'Set ADMIN_SECRET_PIN in Vercel Env Vars to enforce server-side admin verification.'
      });
    }

    if (action === 'verify') {
      const tok = String(body.token || (req.headers.authorization || '').replace(/^Bearer\s+/i, '')).trim();
      const dec = verifyToken(tok, serverPin);
      if (!dec) return res.status(401).json({ ok: false, valid: false, error: 'Invalid or expired admin token' });
      return res.status(200).json({ ok: true, valid: true, role: dec.role, exp: dec.exp });
    }

    // Login with server-side IP brute-force protection
    const ip = getClientIp(req);
    const rec = _ipFails.get(ip) || { fails: 0, until: 0 };
    if (rec.until && Date.now() < rec.until) {
      const waitSec = Math.ceil((rec.until - Date.now()) / 1000);
      return res.status(429).json({ ok: false, error: `Server security lockout active. Retry in ${waitSec}s.` });
    }

    const pinInput = String(body.pin || '').trim();
    if (!pinInput) return res.status(400).json({ ok: false, error: 'PIN required' });

    if (safeEqualStr(pinInput, serverPin)) {
      _ipFails.delete(ip);
      const exp = Date.now() + TOKEN_TTL_MS;
      const token = signToken({ role: 'admin', iat: Date.now(), exp }, serverPin);
      return res.status(200).json({ ok: true, configured: true, token, exp });
    } else {
      rec.fails = (rec.fails || 0) + 1;
      if (rec.fails >= MAX_FAILS) {
        rec.until = Date.now() + LOCK_MS;
        rec.fails = 0;
        _ipFails.set(ip, rec);
        return res.status(429).json({ ok: false, error: '5 failed attempts — IP locked for 15 minutes.' });
      }
      _ipFails.set(ip, rec);
      return res.status(401).json({ ok: false, error: `Invalid Admin PIN (${MAX_FAILS - rec.fails} attempts left)` });
    }
  } catch (e) {
    return res.status(500).json({ ok: false, error: 'Auth error' });
  }
};
