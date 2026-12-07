// The reset link: the emailed token sets a NEW password and signs him in.
// POST only, so mail scanners that prefetch the link cannot burn it.
const {
  verifyReset,
  issueSession,
  sessionCookie,
  safeNext,
  setPassword,
  passwordProblem,
} = require('../_auth');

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
  const { token, exp } = issueSession();
  res.setHeader('Set-Cookie', sessionCookie(token, exp));
  res.status(200).json({ ok: true, redirect: safeNext(body.next) });
};
