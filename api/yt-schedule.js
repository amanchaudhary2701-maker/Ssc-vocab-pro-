// Vercel Serverless Function: Create YouTube Live -> Upcoming Broadcast (v304)
// Required Vercel Env Vars (1-time setup):
//   YT_CLIENT_ID      - Google Cloud OAuth 2.0 Client ID
//   YT_CLIENT_SECRET  - Google Cloud OAuth 2.0 Client Secret
//   YT_REFRESH_TOKEN  - OAuth Refresh Token with scope https://www.googleapis.com/auth/youtube
// Optional:
//   YT_STREAM_ID      - Reusable liveStream ID (auto-detected if omitted)

function isAllowedOrigin(origin) {
  if (!origin || origin === 'null') return true;
  try {
    const h = new URL(origin).hostname.toLowerCase();
    return h === 'ssc-vocab-pro.vercel.app' || h.endsWith('.vercel.app') || h === 'localhost' || h === '127.0.0.1';
  } catch (e) { return false; }
}

async function getAccessToken(clientId, clientSecret, refreshToken) {
  const params = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
    grant_type: 'refresh_token'
  });
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString()
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok || !data.access_token) {
    throw new Error(data.error_description || data.error || ('OAuth token failed: ' + r.status));
  }
  return data.access_token;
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

  const clientId = String(process.env.YT_CLIENT_ID || '').trim();
  const clientSecret = String(process.env.YT_CLIENT_SECRET || '').trim();
  const refreshToken = String(process.env.YT_REFRESH_TOKEN || '').trim();
  let streamId = String(process.env.YT_STREAM_ID || '').trim();

  if (!clientId || !clientSecret || !refreshToken) {
    return res.status(200).json({
      ok: false,
      configured: false,
      error: 'Add YT_CLIENT_ID, YT_CLIENT_SECRET, and YT_REFRESH_TOKEN in Vercel Environment Variables.'
    });
  }

  let body = req.body || {};
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch (e) { body = {}; }
  }

  const title = String(body.title || 'SSC Pro Live Class').trim().slice(0, 100);
  const description = String(body.description || 'SSC Pro Live Class').trim().slice(0, 4800);
  const scheduledAtIso = String(body.scheduledAtIso || '').trim();
  if (!scheduledAtIso || isNaN(Date.parse(scheduledAtIso))) {
    return res.status(400).json({ ok: false, error: 'Valid scheduledAtIso required' });
  }

  try {
    const token = await getAccessToken(clientId, clientSecret, refreshToken);
    const authHeaders = {
      'Authorization': 'Bearer ' + token,
      'Content-Type': 'application/json'
    };

    // 1. Create the Upcoming Live Broadcast (public, auto-start, auto-stop)
    const createRes = await fetch('https://www.googleapis.com/youtube/v3/liveBroadcasts?part=snippet,status,contentDetails', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        snippet: {
          title,
          description,
          scheduledStartTime: new Date(scheduledAtIso).toISOString()
        },
        status: {
          privacyStatus: 'public',
          selfDeclaredMadeForKids: false
        },
        contentDetails: {
          enableAutoStart: true,
          enableAutoStop: true,
          enableDvr: true
        }
      })
    });
    const broadcast = await createRes.json().catch(() => ({}));
    if (!createRes.ok || !broadcast.id) {
      return res.status(200).json({
        ok: false,
        configured: true,
        error: (broadcast.error && broadcast.error.message) || ('liveBroadcasts.insert failed: ' + createRes.status)
      });
    }

    // 2. Auto-detect default stream if YT_STREAM_ID env var is not explicitly set
    if (!streamId) {
      const lsRes = await fetch('https://www.googleapis.com/youtube/v3/liveStreams?part=id,snippet&mine=true&maxResults=10', {
        headers: { 'Authorization': 'Bearer ' + token }
      });
      const lsData = await lsRes.json().catch(() => ({}));
      const items = Array.isArray(lsData.items) ? lsData.items : [];
      if (items.length > 0) {
        const def = items.find(i => i.snippet && /default/i.test(i.snippet.title || '')) || items[0];
        streamId = def.id;
      }
    }

    // 3. Bind stream to broadcast so GitHub Actions RTMP automatically starts & stops it
    if (streamId) {
      await fetch(
        'https://www.googleapis.com/youtube/v3/liveBroadcasts/bind?id=' + encodeURIComponent(broadcast.id) +
        '&part=id,contentDetails&streamId=' + encodeURIComponent(streamId),
        { method: 'POST', headers: authHeaders }
      );
    }

    // 4. Optional: Upload YouTube Thumbnail (JPEG/PNG base64) if provided
    let thumbUploaded = false;
    let thumbError = '';
    const thumbB64 = String(body.thumbnailBase64 || '').trim();
    const thumbMime = String(body.thumbnailMime || 'image/jpeg').trim();
    if (thumbB64) {
      try {
        const cleanB64 = thumbB64.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');
        const imgBuf = Buffer.from(cleanB64, 'base64');
        if (imgBuf.length > 0 && imgBuf.length <= 2 * 1024 * 1024) {
          const tRes = await fetch(
            'https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=' + encodeURIComponent(broadcast.id) + '&uploadType=media',
            {
              method: 'POST',
              headers: {
                'Authorization': 'Bearer ' + token,
                'Content-Type': thumbMime === 'image/png' ? 'image/png' : 'image/jpeg',
                'Content-Length': String(imgBuf.length)
              },
              body: imgBuf
            }
          );
          if (tRes.ok) thumbUploaded = true;
          else thumbError = 'Thumbnail upload HTTP ' + tRes.status;
        } else {
          thumbError = 'Thumbnail must be under 2 MB';
        }
      } catch (te) {
        thumbError = String(te && te.message || te);
      }
    }

    return res.status(200).json({
      ok: true,
      configured: true,
      broadcastId: broadcast.id,
      streamId: streamId || '',
      thumbUploaded,
      thumbError,
      watchUrl: 'https://youtube.com/live/' + broadcast.id
    });
  } catch (e) {
    return res.status(500).json({ ok: false, configured: true, error: String(e && e.message || e) });
  }
};
