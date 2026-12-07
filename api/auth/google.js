/**
 * Google sign-in.
 *
 * The page gets a Google ID token from Google Identity Services and posts it
 * here. This verifies the token against Google's published keys and checks that
 * it was issued for this site and for the owner's own address, then sets the
 * same session cookie the password login sets.
 *
 * No client secret is involved: the client ID is public and the token signature
 * is checked with Google's public keys, so nothing new has to be configured on
 * the server.
 */
const crypto = require('node:crypto');
const { issueSession, sessionCookie, safeNext } = require('../_auth');

const CLIENT_ID = '469810152189-thetjntghfr2p3omg3bv1r2d270k8k9t.apps.googleusercontent.com';
const ALLOWED_EMAILS = ['ahmed.morgan2009@gmail.com', 'ahmed.morgan8698@gmail.com'];
const CERTS_URL = 'https://www.googleapis.com/oauth2/v3/certs';

let certCache = { keys: null, expires: 0 };

async function getKeys() {
  const now = Date.now();
  if (certCache.keys && now < certCache.expires) return certCache.keys;
  const res = await fetch(CERTS_URL);
  if (!res.ok) throw new Error('certs_unavailable');
  const body = await res.json();
  const maxAge = Number((res.headers.get('cache-control') || '').match(/max-age=(\d+)/)?.[1] || 3600);
  certCache = { keys: body.keys || [], expires: now + Math.min(maxAge, 3600) * 1000 };
  return certCache.keys;
}

function b64urlJson(part) {
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
}

async function verifyGoogleIdToken(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return null;
  const [headerPart, payloadPart, sigPart] = parts;

  let header;
  let payload;
  try {
    header = b64urlJson(headerPart);
    payload = b64urlJson(payloadPart);
  } catch {
    return null;
  }
  if (header.alg !== 'RS256') return null;

  const keys = await getKeys();
  const jwk = keys.find((k) => k.kid === header.kid) || keys[0];
  if (!jwk) return null;

  const key = crypto.createPublicKey({ key: jwk, format: 'jwk' });
  const ok = crypto
    .createVerify('RSA-SHA256')
    .update(`${headerPart}.${payloadPart}`)
    .verify(key, Buffer.from(sigPart, 'base64url'));
  if (!ok) return null;

  const now = Math.floor(Date.now() / 1000);
  if (payload.aud !== CLIENT_ID) return null;
  if (!['accounts.google.com', 'https://accounts.google.com'].includes(payload.iss)) return null;
  if (typeof payload.exp !== 'number' || payload.exp <= now) return null;
  if (payload.email_verified !== true && payload.email_verified !== 'true') return null;
  if (!ALLOWED_EMAILS.includes(String(payload.email || '').toLowerCase())) return null;

  return payload;
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'method_not_allowed' });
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

  let payload;
  try {
    payload = await verifyGoogleIdToken(body && body.credential);
  } catch (e) {
    res.status(503).json({ error: 'verify_unavailable' });
    return;
  }
  if (!payload) {
    res.status(401).json({ error: 'invalid_google_token' });
    return;
  }

  const { token, exp } = issueSession();
  res.setHeader('Set-Cookie', sessionCookie(token, exp));
  res.status(200).json({ ok: true, next: safeNext(body && body.next), email: payload.email });
};
