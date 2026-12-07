// The reset link: the emailed token sets a NEW password and signs him in.
//
// POST only. Opening the page only asks whether the link is usable (that is
// /api/auth/reset-check); the link is consumed here, and only once the new
// password has been saved. So a mail client that prefetches the link, a page
// that is opened twice, or a link opened minutes after it was mailed all still
// work, and a link that was already used says exactly that.
const {
  checkResetLink,
  consumeResetLink,
  issueSession,
  sessionCookie,
  safeNext,
  setPassword,
  passwordProblem,
} = require('../_auth');

const REASON_ERROR = {
  expired: 'link_expired',
  used: 'link_used',
  invalid: 'link_invalid',
};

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

  const check = await checkResetLink(body.token);
  if (!check.ok) {
    res.status(401).json({ error: REASON_ERROR[check.reason] || 'link_invalid', reason: check.reason });
    return;
  }

  const problem = passwordProblem(body.password, body.confirm);
  if (problem) {
    res.status(400).json({ error: problem });
    return;
  }

  try {
    await setPassword(body.password);
  } catch (e) {
    console.error('password store failed', e && e.message);
    res.status(503).json({ error: 'password_store_unavailable' });
    return;
  }

  // The password is saved, so the link has done its job. If the marking fails
  // the password is still the new one; the link just stays usable, which is the
  // safe way round for the person holding it.
  let consumed = false;
  try {
    consumed = await consumeResetLink(body.token);
  } catch (e) {
    console.error('reset link consume failed', e && e.message);
  }
  if (!consumed) console.warn('reset link not marked used', check.record && check.record.id);

  const { token, exp } = issueSession();
  res.setHeader('Set-Cookie', sessionCookie(token, exp));
  res.status(200).json({ ok: true, redirect: safeNext(body.next) });
};
