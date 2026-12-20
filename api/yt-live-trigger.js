// Vercel Serverless Trigger for GitHub Actions YouTube Auto-Live (v299)
function isAllowedOrigin(origin) {
  if (!origin || origin === 'null') return true;
  try {
    const h = new URL(origin).hostname.toLowerCase();
    return h === 'ssc-vocab-pro.vercel.app' || h.endsWith('.vercel.app') || h === 'localhost' || h === '127.0.0.1';
  } catch (e) { return false; }
}

module.exports = async function handler(req, res) {
  const origin = String((req.headers && req.headers.origin) || '');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  if (!isAllowedOrigin(origin)) return res.status(403).json({ ok: false, error: 'Forbidden origin' });
  res.setHeader('Access-Control-Allow-Origin', origin || '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed' });

  const token = String(process.env.GITHUB_TOKEN || '').trim();
  const repo = String(process.env.GITHUB_REPO || '').trim();
  const branch = String(process.env.GITHUB_BRANCH || 'main').trim();
  const workflowFile = String(process.env.GITHUB_WORKFLOW_FILE || 'yt-live.yml').trim();

  if (!token || !repo) {
    return res.status(200).json({
      ok: false,
      configured: false,
      error: 'Add GITHUB_TOKEN and GITHUB_REPO in Vercel Project Settings -> Environment Variables.'
    });
  }

  let body = req.body || {};
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch (e) { body = {}; }
  }

  const action = String(body.action || 'start').toLowerCase() === 'stop' ? 'stop' : 'start';
  const url = String(body.url || '').trim();
  const title = String(body.title || 'SSC Live Class').trim().slice(0, 140);
  const loop = body.loop ? 'true' : 'false';
  const jobId = String(body.jobId || '').trim().slice(0, 80);

  if (action === 'start' && (!url || !/^https?:\/\//i.test(url))) {
    return res.status(400).json({ ok: false, error: 'Valid http/https MP4 URL required' });
  }

  const ghUrl = `https://api.github.com/repos/${repo}/actions/workflows/${encodeURIComponent(workflowFile)}/dispatches`;
  try {
    const r = await fetch(ghUrl, {
      method: 'POST',
      headers: {
        'Accept': 'application/vnd.github+json',
        'Authorization': `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        'Content-Type': 'application/json',
        'User-Agent': 'ssc-vocab-pro-yt-live-trigger'
      },
      body: JSON.stringify({
        ref: branch,
        inputs: { action, url: action === 'start' ? url : '', title, loop, job_id: jobId }
      })
    });
    if (r.status === 204) return res.status(200).json({ ok: true, configured: true, triggered: true, action, jobId });
    const errText = await r.text().catch(() => '');
    return res.status(200).json({ ok: false, configured: true, status: r.status, error: errText ? errText.slice(0, 240) : `GitHub API returned ${r.status}` });
  } catch (e) {
    return res.status(500).json({ ok: false, error: String(e && e.message || e) });
  }
};
