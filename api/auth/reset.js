// Consumes a reset link token and starts a normal session.
// POST only, so mail scanners that prefetch the link cannot burn it.
const { verifyReset, issueSession, sessionCookie, safeNext } = require('../_auth');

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
  const check = verifyReset(body.token);
  if (!check) {
    res.status(401).json({ error: 'link_invalid_or_expired' });
    return;
  }
  const { token, exp } = issueSession();
  res.setHeader('Set-Cookie', sessionCookie(token, exp));
  res.status(200).json({ ok: true, redirect: safeNext(body.next) });
};
