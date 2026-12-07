// Is this reset link still usable? Read-only: nothing is consumed here, so the
// page can ask on every load, and a mail client that prefetches the link cannot
// burn it.
//
// Answers with the expiry so the page can print it, and with a reason the page
// can say plainly: ok, expired, used, invalid.
const { checkResetLink, RESET_MINUTES } = require('../_auth');

// A random id has plenty of entropy, so this is only here to stop a page being
// used as an oracle to hammer the function.
const hits = new Map();
const WINDOW_MS = 10 * 60 * 1000;
const MAX_PER_WINDOW = 40;

function tooMany(ip) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < WINDOW_MS);
  if (list.length >= MAX_PER_WINDOW) return true;
  list.push(now);
  hits.set(ip, list);
  return false;
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST' && req.method !== 'GET') {
    res.status(405).json({ error: 'method_not_allowed' });
    return;
  }
  const ip = String((req.headers['x-forwarded-for'] || '').split(',')[0] || req.socket?.remoteAddress || 'unknown');
  if (tooMany(ip)) {
    res.status(429).json({ error: 'too_many_requests' });
    return;
  }

  let token = '';
  if (req.method === 'GET') {
    try {
      token = new URL(req.url, 'http://x').searchParams.get('t') || '';
    } catch (e) {
      token = '';
    }
  } else {
    let body = req.body;
    if (typeof body === 'string') {
      try { body = JSON.parse(body); } catch (e) { body = {}; }
    }
    body = body || {};
    token = body.token || '';
  }

  const check = await checkResetLink(token);
  res.status(200).json({
    ok: check.ok,
    reason: check.reason,
    exp: check.exp || null,
    expires_in_minutes: RESET_MINUTES,
  });
};
