// Forgot password: mails a short-lived sign-in link to the admin's own address.
//
// The admin password itself lives in the Vercel project settings, so a reset
// here cannot rewrite it. What a reset does is get him back in: the link opens
// a page with one button, and that button starts a normal 30-day session.
//
// Mail goes out through Brevo's transactional API with BREVO_API_KEY.
const { issueReset, RESET_MINUTES } = require('../_auth');

const ALLOWED = ['ahmed.morgan2009@gmail.com', 'ahmed.morgan8698@gmail.com'];
const FROM_EMAIL = process.env.EMAIL_FROM || 'ahmed.morgan2009@gmail.com';
const FROM_NAME = process.env.EMAIL_FROM_NAME || 'Ahmed Morgan Site';
const SITE = process.env.SITE_URL || 'https://ahmedmorgandev.vercel.app';

// Soft rate limit: 5 requests per IP per 15 minutes, and 60s between sends.
const hits = new Map();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_PER_WINDOW = 5;

function tooMany(ip) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < WINDOW_MS);
  if (list.length >= MAX_PER_WINDOW) return true;
  if (list.length && now - list[list.length - 1] < 60 * 1000) return true;
  list.push(now);
  hits.set(ip, list);
  return false;
}

function mailBody(link) {
  const ar = [
    'أهلاً أحمد،',
    '',
    'وصلنا طلب لاستعادة الدخول على لوحة تحكم موقعك.',
    'اضغط اللينك ده وهيدخلك لوحة التحكم على طول:',
    link,
    '',
    'اللينك صالح لمدة ' + RESET_MINUTES + ' دقيقة وبيستخدم مرة واحدة بس.',
    'لو مش إنت اللي طلبت ده، متعملش حاجة وكلمة المرور القديمة زي ما هي.',
  ].join('\n');
  const en = [
    'Hi Ahmed,',
    '',
    'We got a request to recover access to your site admin.',
    'Open this link and it signs you in directly:',
    link,
    '',
    'The link works for ' + RESET_MINUTES + ' minutes and only once.',
    'If this was not you, ignore this mail; the current password still works.',
  ].join('\n');
  return { ar, en, text: ar + '\n\n---\n\n' + en };
}

function mailHtml(link) {
  return `<!doctype html><html dir="rtl" lang="ar"><body style="margin:0;background:#090a0f;padding:28px;font-family:system-ui,Segoe UI,Arial,sans-serif;color:#e6e8ee">
  <div style="max-width:520px;margin:0 auto;background:#11131c;border:1px solid #202436;border-radius:16px;padding:28px">
    <h1 style="margin:0 0 8px;font-size:20px;color:#ffb800">استعادة الدخول</h1>
    <p style="margin:0 0 18px;color:#8c93a8;font-size:14px;line-height:1.7">اضغط الزر وهتدخل لوحة التحكم على طول. اللينك صالح ${RESET_MINUTES} دقيقة.</p>
    <p style="margin:0 0 22px"><a href="${link}" style="display:inline-block;background:#ffb800;color:#11131c;font-weight:700;text-decoration:none;padding:13px 22px;border-radius:10px">دخول لوحة التحكم</a></p>
    <p style="margin:0 0 18px;color:#8c93a8;font-size:12px;line-height:1.7;word-break:break-all">لو الزر مش شغال، افتح اللينك ده:<br>${link}</p>
    <hr style="border:none;border-top:1px solid #202436;margin:22px 0">
    <p style="margin:0;color:#8c93a8;font-size:13px;line-height:1.7" dir="ltr">Hi Ahmed, open the button above to sign in to your site admin. The link works for ${RESET_MINUTES} minutes. If this was not you, ignore this mail.</p>
  </div></body></html>`;
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'method_not_allowed' });
    return;
  }
  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch (e) { body = {}; }
  }
  body = body || {};
  const email = String(body.email || '').trim().toLowerCase();

  const ip = String((req.headers['x-forwarded-for'] || '').split(',')[0] || req.socket?.remoteAddress || 'unknown');
  if (tooMany(ip)) {
    res.status(429).json({ error: 'too_many_requests' });
    return;
  }

  if (!ALLOWED.includes(email)) {
    res.status(400).json({ error: 'email_not_allowed' });
    return;
  }
  if (!process.env.BREVO_API_KEY) {
    res.status(501).json({ error: 'email_not_configured' });
    return;
  }

  const { token, exp } = issueReset();
  const link = `${SITE}/reset?t=${encodeURIComponent(token)}`;
  const mail = mailBody(link);

  try {
    const r = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': process.env.BREVO_API_KEY,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({
        sender: { email: FROM_EMAIL, name: FROM_NAME },
        to: [{ email }],
        subject: 'رابط استعادة الدخول | Sign-in link — Ahmed Morgan',
        htmlContent: mailHtml(link),
        textContent: mail.text,
      }),
    });
    if (!r.ok) {
      const detail = (await r.text()).slice(0, 300);
      console.error('brevo rejected', r.status, detail);
      res.status(502).json({ error: 'mail_failed', detail });
      return;
    }
  } catch (e) {
    console.error('brevo error', e && e.message);
    res.status(502).json({ error: 'mail_failed' });
    return;
  }

  res.status(200).json({ ok: true, expires_in_minutes: RESET_MINUTES, exp });
};
