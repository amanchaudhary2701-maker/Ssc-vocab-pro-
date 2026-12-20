// Vercel Serverless Function: YouTube Live -> Upcoming Broadcast + Exact Broadcast Lock (v311)
// Actions:
//   create (default) - Create Upcoming broadcast, bind to default stream, upload thumbnail
//   prepare_live     - Unbind ALL other upcoming broadcasts on default stream, bind ONLY target broadcastId/title
//   cleanup_upcoming - Unbind stale upcoming broadcasts so only latest remains bound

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

async function detectDefaultStreamId(token, explicitStreamId) {
  if (explicitStreamId) return explicitStreamId;
  const lsRes = await fetch('https://www.googleapis.com/youtube/v3/liveStreams?part=id,snippet&mine=true&maxResults=10', {
    headers: { 'Authorization': 'Bearer ' + token }
  });
  const lsData = await lsRes.json().catch(() => ({}));
  const items = Array.isArray(lsData.items) ? lsData.items : [];
  if (!items.length) return '';
  const def = items.find(i => i.snippet && /default/i.test(i.snippet.title || '')) || items[0];
  return def.id || '';
}

async function listUpcoming(token) {
  const r = await fetch(
    'https://www.googleapis.com/youtube/v3/liveBroadcasts?part=id,snippet,status,contentDetails&broadcastStatus=upcoming&maxResults=25',
    { headers: { 'Authorization': 'Bearer ' + token } }
  );
  const d = await r.json().catch(() => ({}));
  return Array.isArray(d.items) ? d.items : [];
}

async function unbindBroadcast(id, authHeaders) {
  return fetch(
    'https://www.googleapis.com/youtube/v3/liveBroadcasts/bind?id=' + encodeURIComponent(id) + '&part=id,contentDetails',
    { method: 'POST', headers: authHeaders }
  );
}

async function bindBroadcast(id, streamId, authHeaders) {
  return fetch(
    'https://www.googleapis.com/youtube/v3/liveBroadcasts/bind?id=' + encodeURIComponent(id) +
    '&part=id,contentDetails&streamId=' + encodeURIComponent(streamId),
    { method: 'POST', headers: authHeaders }
  );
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
  const explicitStreamId = String(process.env.YT_STREAM_ID || '').trim();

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
  const action = String(body.action || 'create').trim().toLowerCase();

  try {
    const token = await getAccessToken(clientId, clientSecret, refreshToken);
    const authHeaders = {
      'Authorization': 'Bearer ' + token,
      'Content-Type': 'application/json'
    };
    const streamId = await detectDefaultStreamId(token, explicitStreamId);

    // ---- ACTION: prepare_live (ensure ONLY target broadcast is bound to default stream key!) ----
    if (action === 'prepare_live' || action === 'cleanup_upcoming') {
      if (!streamId) {
        return res.status(200).json({ ok: false, error: 'No default liveStream found on YouTube channel' });
      }
      const upcoming = await listUpcoming(token);
      let targetId = String(body.broadcastId || '').trim();
      const targetTitle = String(body.title || '').trim().toLowerCase();

      if (!targetId && targetTitle && upcoming.length) {
        const hit = upcoming.find(b => b.snippet && String(b.snippet.title || '').trim().toLowerCase() === targetTitle)
                 || upcoming.find(b => b.snippet && String(b.snippet.title || '').toLowerCase().includes(targetTitle));
        if (hit) targetId = hit.id;
      }

      const unbound = [];
      for (const b of upcoming) {
        const boundStream = b && b.contentDetails && b.contentDetails.boundStreamId;
        if (!boundStream || boundStream !== streamId) continue;
        if (action === 'prepare_live' && targetId && b.id === targetId) continue;
        if (action === 'cleanup_upcoming' && !targetId) {
          // Keep unbound all stale ones; user can trigger next live cleanly
        }
        await unbindBroadcast(b.id, authHeaders).catch(() => {});
        unbound.push({ id: b.id, title: (b.snippet && b.snippet.title) || '' });
      }

      if (targetId) {
        await bindBroadcast(targetId, streamId, authHeaders).catch(() => {});
      }

      return res.status(200).json({
        ok: true,
        action,
        streamId,
        boundBroadcastId: targetId || '',
        unboundCount: unbound.length,
        unbound
      });
    }

    // ---- ACTION: create (default) ----
    const title = String(body.title || 'SSC Pro Live Class').trim().slice(0, 100);
    const description = String(body.description || 'SSC Pro Live Class').trim().slice(0, 4800);
    const scheduledAtIso = String(body.scheduledAtIso || '').trim();
    if (!scheduledAtIso || isNaN(Date.parse(scheduledAtIso))) {
      return res.status(400).json({ ok: false, error: 'Valid scheduledAtIso required' });
    }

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

    // 2. Unbind any old stale upcoming broadcasts on the same default stream, then bind ONLY this new broadcast!
    if (streamId) {
      const upcoming = await listUpcoming(token).catch(() => []);
      for (const b of upcoming) {
        if (b && b.id !== broadcast.id && b.contentDetails && b.contentDetails.boundStreamId === streamId) {
          await unbindBroadcast(b.id, authHeaders).catch(() => {});
        }
      }
      await bindBroadcast(broadcast.id, streamId, authHeaders);
    }

    // 3. Optional: Upload YouTube Thumbnail (JPEG/PNG base64)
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
