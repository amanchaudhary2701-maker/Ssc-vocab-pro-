// api/send-welcome-email.js — Vercel Serverless Function (Zero Dependencies)
// Supports Brevo (BREVO_API_KEY) OR Resend (RESEND_API_KEY) automatically!
// Env vars: BREVO_API_KEY (or RESEND_API_KEY), EMAIL_FROM (e.g. "amanchaudhary2701@gmail.com"), EMAIL_FROM_NAME (default "SSC Vocab 3D Pro")

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed' });

  let body = {};
  try {
    body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  } catch (_) {
    return res.status(400).json({ ok: false, error: 'Invalid JSON body' });
  }

  const toEmail = String(body.email || '').trim().toLowerCase();
  const toName  = String(body.name || 'Student').trim() || 'Student';
  if (!toEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(toEmail)) {
    return res.status(400).json({ ok: false, error: 'Valid student email required' });
  }

  const fromEmail = String(process.env.EMAIL_FROM || 'amanchaudhary2701@gmail.com').trim();
  const fromName  = String(process.env.EMAIL_FROM_NAME || 'SSC Vocab 3D Pro').trim();
  const subject   = '🎉 Thank you for joining SSC Vocab 3D Pro!';

  const safeName = toName.replace(/[<>&"]/g, '');
  const htmlContent = `
  <div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;background:#faf8f5;border:1px solid #ece5db;border-radius:16px;overflow:hidden;color:#111827;">
    <div style="background:linear-gradient(135deg,#1e3a8a,#312e81);padding:24px 22px;color:#ffffff;text-align:center;">
      <div style="font-size:12px;font-weight:700;letter-spacing:1.2px;color:#fde047;">WELCOME TO SSC VOCAB 3D PRO</div>
      <h1 style="margin:8px 0 4px;font-size:22px;font-weight:800;">Thank You for Joining, ${safeName}! 🎉</h1>
      <p style="margin:0;font-size:13px;color:#dbeafe;">Your complete SSC CGL, CHSL, MTS, CPO & Railway preparation hub</p>
    </div>
    <div style="padding:20px 22px;background:#ffffff;">
      <p style="margin:0 0 14px;font-size:14px;line-height:1.55;color:#334155;">
        Namaste <b>${safeName}</b>,<br>
        SSC Vocab 3D Pro join karne ke liye bahut-bahut shukriya! Aapka account ready hai. Yahan aapko milta hai:
      </p>
      <ul style="margin:0 0 18px;padding-left:18px;font-size:13.5px;line-height:1.7;color:#1e293b;">
        <li><b>3D Interactive Vocab Flashcards</b> — Synonyms, Antonyms, Idioms & One-Word</li>
        <li><b>Daily Live & Recorded Classes</b> — <i>SSC Pro Batch by Aman Kumar</i> + Class PDFs</li>
        <li><b>Sankalp Test Series & Topic PDF Tests</b> — Bilingual Maths, Reasoning, GS & English</li>
        <li><b>All-India Daily Live Vocab Test</b> — Roz dopahar 2:00 PM live ranking</li>
        <li><b>Mistake Book & Analytics</b> — Galat sawalon ka revision aur weak chapter tracking</li>
        <li><b>AI Guru Doubt Solver</b> — Instant concepts, tricks aur explanation</li>
      </ul>
      <div style="text-align:center;margin:20px 0 10px;">
        <a href="https://ssc-vocab-pro.vercel.app" style="display:inline-block;background:#1d4ed8;color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;padding:12px 26px;border-radius:10px;">Open SSC Vocab 3D Pro →</a>
      </div>
      <p style="margin:14px 0 0;font-size:12px;color:#64748b;text-align:center;">
        Best wishes for your selection! 💪<br><b>— Aman Kumar (SSC Vocab 3D Pro)</b>
      </p>
    </div>
  </div>`;

  const brevoKey  = String(process.env.BREVO_API_KEY || '').trim();
  const resendKey = String(process.env.RESEND_API_KEY || '').trim();

  try {
    if (brevoKey) {
      const r = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'api-key': brevoKey,
          'Content-Type': 'application/json',
          'Accept': 'application/json'
        },
        body: JSON.stringify({
          sender: { name: fromName, email: fromEmail },
          to: [{ email: toEmail, name: toName }],
          subject,
          htmlContent
        })
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) return res.status(502).json({ ok: false, provider: 'brevo', error: data.message || ('HTTP ' + r.status) });
      return res.status(200).json({ ok: true, provider: 'brevo', id: data.messageId || '' });
    }

    if (resendKey) {
      const r = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Authorization': 'Bearer ' + resendKey,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          from: `${fromName} <${fromEmail}>`,
          to: [toEmail],
          subject,
          html: htmlContent
        })
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) return res.status(502).json({ ok: false, provider: 'resend', error: data.message || ('HTTP ' + r.status) });
      return res.status(200).json({ ok: true, provider: 'resend', id: data.id || '' });
    }

    return res.status(503).json({
      ok: false,
      needsConfig: true,
      error: 'Email API key missing in Vercel. Add BREVO_API_KEY (or RESEND_API_KEY) + EMAIL_FROM in Vercel Environment Variables.'
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err && err.message ? err.message : 'Email send failed' });
  }
};
