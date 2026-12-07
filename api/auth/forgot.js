// Forgot password: mails a single-use link that lets the admin set a new one.
//
// The link carries a random id only. The record lives in its own file in the
// private Blob store (admin/reset-links/), so it survives cold starts, extra
// serverless instances and any cleanup of the password file. The link is not
// consumed by opening it; it is consumed when a new password is saved.
//
// Mail goes out through Brevo's transactional API with BREVO_API_KEY.
const { createResetLink, resetExpiryText, RESET_MINUTES } = require('../_auth');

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

// Every request gets its own subject line with the time in it. Without that,
// every reset mail lands in one Gmail thread and an old, dead link sits one tap
// away from the new one.
function subjectLine(when) {
  return `رابط استعادة الدخول ${when} | Sign-in link ${when}`;
}

function mailBody(link, when) {
  const ar = [
    'أهلاً أحمد،',
    '',
    'وصلنا طلب لاستعادة الدخول على لوحة تحكم موقعك.',
    'اضغط اللينك ده وهتفتح صفحة تحدد فيها كلمة مرور جديدة:',
    link,
    '',
    'اللينك صالح لحد ' + when + ' (يعني ' + RESET_MINUTES + ' دقيقة من دلوقتي) وبيستخدم مرة واحدة بس.',
    'كلمة المرور الحالية شغالة زي ما هي لحد ما تحفظ الجديدة.',
    'لو مش إنت اللي طلبت ده، متعملش حاجة.',
  ].join('\n');
  const en = [
    'Hi Ahmed,',
    '',
    'We got a request to recover access to your site admin.',
    'Open this link to choose a new password:',
    link,
    '',
    'The link works until ' + when + ' (' + RESET_MINUTES + ' minutes from now) and only once.',
    'The current password keeps working until you save the new one.',
    'If this was not you, ignore this mail.',
  ].join('\n');
  return { text: ar + '\n\n---\n\n' + en };
}

function mailHtml(link, when) {
  return `<!doctype html><html dir="rtl" lang="ar"><body style="margin:0;background:#090a0f;padding:28px;font-family:system-ui,Segoe UI,Arial,sans-serif;color:#e6e8ee">
  <div style="max-width:520px;margin:0 auto;background:#11131c;border:1px solid #202436;border-radius:16px;padding:28px">
    <h1 style="margin:0 0 8px;font-size:20px;color:#ffb800">استعادة الدخول</h1>
    <p style="margin:0 0 18px;color:#8c93a8;font-size:14px;line-height:1.7">اضغط الزر وهتفتح صفحة تحدد فيها كلمة مرور جديدة. اللينك صالح لحد <strong style="color:#e6e8ee">${when}</strong>.</p>
    <p style="margin:0 0 22px"><a href="${link}" style="display:inline-block;background:#ffb800;color:#11131c;font-weight:700;text-decoration:none;padding:13px 22px;border-radius:10px">تحديد كلمة مرور جديدة</a></p>
    <p style="margin:0 0 18px;color:#8c93a8;font-size:12px;line-height:1.7">لو الزر مش شغال، افتح اللينك ده:<br><a href="${link}" style="color:#ffb800;word-break:break-all">${link}</a></p>
    <hr style="border:none;border-top:1px solid #202436;margin:22px 0">
    <p style="margin:0;color:#8c93a8;font-size:13px;line-height:1.7" dir="ltr">Hi Ahmed, open the button above to choose a new password. The link works until ${when}. Your current password keeps working until you save the new one. If this was not you, ignore this mail.</p>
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

  let token;
  let exp;
  try {
    const made = await createResetLink();
    token = made.token;
    exp = made.exp;
  } catch (e) {
    console.error('reset link store failed', e && e.message);
    res.status(503).json({ error: 'link_store_unavailable' });
    return;
  }

  const when = resetExpiryText(exp);
  const link = `${SITE}/reset?t=${encodeURIComponent(token)}`;
  const mail = mailBody(link, when);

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
        subject: subjectLine(when),
        htmlContent: mailHtml(link, when),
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

  res.status(200).json({ ok: true, expires_in_minutes: RESET_MINUTES, exp, expires_at: when });
};
