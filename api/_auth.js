/**
 * Shared auth helpers for the admin area.
 *
 * One secret is used for everything: ADMIN_BASIC_AUTH_PASSWORD, the value that
 * already protects /admin on Vercel. Nothing new has to be configured for the
 * password login and its session cookie to work.
 *
 * Session cookie: am_session = v1.<exp>.<hmac>
 *   key   = HMAC-SHA256(secret, "ahmedmorgan-dev/session-key/v1")
 *   hmac  = HMAC-SHA256(key, "v1.<exp>")
 */
const crypto = require('node:crypto');
const { put, get } = require('@vercel/blob');

const COOKIE_NAME = 'am_session';
const KEY_LABEL = 'ahmedmorgan-dev/session-key/v1';
const SESSION_DAYS = 30;

function secret() {
  return process.env.ADMIN_BASIC_AUTH_PASSWORD || '';
}

function derivedKey() {
  return crypto.createHmac('sha256', secret()).update(KEY_LABEL).digest();
}

function b64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

// --- The password itself ------------------------------------------------
// The password lives in one small JSON file in the project's private Blob
// store: { alg, salt, hash, updatedAt }. Nothing else reads it, and the store
// is private, so the hash is only reachable with the project's own token.
//
// ADMIN_BASIC_AUTH_PASSWORD stays as the bootstrap: when the store has no
// password yet (or the store is unreachable) the env var is still what works,
// so a bad deploy can never lock him out.
const PASSWORD_PATH = 'admin/password.json';
const SCRYPT_KEYLEN = 64;

function blobToken() {
  return process.env.BLOB_READ_WRITE_TOKEN || '';
}

function scrypt(password, salt) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(String(password), salt, SCRYPT_KEYLEN, (err, key) => {
      if (err) reject(err);
      else resolve(key.toString('base64'));
    });
  });
}

/** The stored password record, or null when none has been set yet. */
async function readStoredPassword() {
  if (!blobToken()) return null;
  try {
    const found = await get(PASSWORD_PATH, {
      access: 'private',
      token: blobToken(),
      useCache: false,
    });
    if (!found || !found.stream) return null;
    const text = await new Response(found.stream).text();
    const data = JSON.parse(text);
    if (!data || data.alg !== 'scrypt' || !data.salt || !data.hash) return null;
    return data;
  } catch (e) {
    // No file yet (404) or the store is unreachable: fall back to the env var.
    return null;
  }
}

/** Store a new password. Throws when the write fails, so callers can report it. */
async function setPassword(password) {
  if (!blobToken()) throw new Error('blob_not_configured');
  const salt = crypto.randomBytes(16).toString('base64');
  const hash = await scrypt(password, salt);
  const body = JSON.stringify({ alg: 'scrypt', salt, hash, updatedAt: new Date().toISOString() });
  await put(PASSWORD_PATH, body, {
    access: 'private',
    token: blobToken(),
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType: 'application/json',
    cacheControlMaxAge: 60,
  });
}

/** True when a password has been set from the dashboard or a reset link. */
async function hasStoredPassword() {
  return (await readStoredPassword()) !== null;
}

/** The admin password check. Returns false when the server has no password set. */
async function checkPassword(password) {
  if (!password) return false;
  const stored = await readStoredPassword();
  if (stored) {
    const hash = await scrypt(password, stored.salt);
    return safeEqual(hash, stored.hash);
  }
  const pass = secret();
  if (!pass) return false;
  return safeEqual(password, pass);
}

/** Why a proposed new password cannot be used, or null when it is fine. */
function passwordProblem(password, confirm) {
  const p = String(password || '');
  if (p.length < 8) return 'password_too_short';
  if (p.length > 200) return 'password_too_long';
  if (p !== String(confirm == null ? p : confirm)) return 'password_mismatch';
  return null;
}

function signPayload(payload) {
  return b64url(crypto.createHmac('sha256', derivedKey()).update(payload).digest());
}

/** Issue a session token valid for SESSION_DAYS. */
function issueSession(now = Math.floor(Date.now() / 1000)) {
  const exp = now + SESSION_DAYS * 24 * 60 * 60;
  const payload = `v1.${exp}`;
  return { token: `${payload}.${signPayload(payload)}`, exp };
}

/** Verify a session token. Returns the payload or null. */
function verifySession(token, now = Math.floor(Date.now() / 1000)) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [version, expRaw, sig] = parts;
  if (version !== 'v1') return null;
  const exp = Number(expRaw);
  if (!Number.isFinite(exp) || exp <= now) return null;
  const payload = `${version}.${expRaw}`;
  if (!safeEqual(sig, signPayload(payload))) return null;
  return { exp };
}

function sessionCookie(token, exp) {
  const maxAge = Math.max(0, exp - Math.floor(Date.now() / 1000));
  return `${COOKIE_NAME}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

function clearCookie() {
  return `${COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

function readCookie(header, name = COOKIE_NAME) {
  if (!header) return null;
  for (const part of String(header).split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    if (part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

/** Only allow same-site relative paths as a post-login destination. */
function safeNext(value) {
  const v = String(value || '');
  if (!v.startsWith('/') || v.startsWith('//')) return '/admin';
  return v;
}


// --- Reset-link tokens -------------------------------------------------
// Used by /api/auth/forgot and /api/auth/reset. Separate label so a reset
// token can never be replayed as a session cookie or the other way round.
const RESET_LABEL = 'ahmedmorgan-dev/reset-key/v1';
const RESET_MINUTES = 30;

function resetKey() {
  return crypto.createHmac('sha256', secret()).update(RESET_LABEL).digest();
}

function resetSig(payload) {
  return b64url(crypto.createHmac('sha256', resetKey()).update(payload).digest());
}

/** Issue a reset token valid for RESET_MINUTES. */
function issueReset(now = Math.floor(Date.now() / 1000)) {
  const exp = now + RESET_MINUTES * 60;
  const payload = `r1.${exp}`;
  return { token: `${payload}.${resetSig(payload)}`, exp };
}

/** Verify a reset token. Returns {exp} or null. */
function verifyReset(token, now = Math.floor(Date.now() / 1000)) {
  if (!token || typeof token !== 'string') return null;
  const parts = String(token).split('.');
  if (parts.length !== 3) return null;
  const [version, expRaw, sig] = parts;
  if (version !== 'r1') return null;
  const exp = Number(expRaw);
  if (!Number.isFinite(exp) || exp <= now) return null;
  if (!safeEqual(sig, resetSig(`${version}.${expRaw}`))) return null;
  return { exp };
}

module.exports = {
  COOKIE_NAME,
  SESSION_DAYS,
  checkPassword,
  hasStoredPassword,
  setPassword,
  passwordProblem,
  issueSession,
  verifySession,
  sessionCookie,
  clearCookie,
  readCookie,
  safeNext,
  RESET_MINUTES,
  issueReset,
  verifyReset,
};
