// Change the admin password from inside the dashboard.
// Needs a live session and the current password; the new one is stored as a
// scrypt hash in the project's private Blob store.
const {
  readCookie,
  verifySession,
  checkPassword,
  setPassword,
  passwordProblem,
} = require('../_auth');

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'method_not_allowed' });
    return;
  }
  const session = verifySession(readCookie(req.headers.cookie));
  if (!session) {
    res.status(401).json({ error: 'not_signed_in' });
    return;
  }
  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch (e) { body = {}; }
  }
  body = body || {};
  if (!(await checkPassword(String(body.current || '')))) {
    res.status(401).json({ error: 'wrong_current_password' });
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
  res.status(200).json({ ok: true });
};
