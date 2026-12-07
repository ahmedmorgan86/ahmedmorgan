const { checkPassword, issueSession, sessionCookie, safeNext } = require('../_auth');

// Small in-memory guard: a serverless instance remembers recent failures.
const failures = new Map();
const WINDOW_MS = 10 * 60 * 1000;
const MAX_FAILURES = 6;

function tooMany(ip) {
  const now = Date.now();
  const entry = failures.get(ip);
  if (!entry || now - entry.first > WINDOW_MS) return false;
  return entry.count >= MAX_FAILURES;
}

function recordFailure(ip) {
  const now = Date.now();
  const entry = failures.get(ip);
  if (!entry || now - entry.first > WINDOW_MS) failures.set(ip, { first: now, count: 1 });
  else entry.count += 1;
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'method_not_allowed' });
    return;
  }
  if (!process.env.ADMIN_BASIC_AUTH_PASSWORD) {
    res.status(503).json({ error: 'auth_not_configured' });
    return;
  }

  let body = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      body = {};
    }
  }
  const password = String((body && body.password) || '');
  const next = safeNext(body && body.next);
  const ip = String((req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown');

  if (tooMany(ip)) {
    res.status(429).json({ error: 'too_many_attempts' });
    return;
  }

  if (!(await checkPassword(password))) {
    recordFailure(ip);
    await new Promise((r) => setTimeout(r, 400));
    res.status(401).json({ error: 'invalid_password' });
    return;
  }

  failures.delete(ip);
  const { token, exp } = issueSession();
  res.setHeader('Set-Cookie', sessionCookie(token, exp));
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({ ok: true, next });
};
