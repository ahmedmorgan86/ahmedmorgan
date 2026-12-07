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
const { put, get, list, del } = require('@vercel/blob');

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


// --- Reset links -------------------------------------------------------
// A reset link carries nothing but a random id. The record for that id is its
// own small JSON file in the private Blob store, under admin/reset-links/,
// and nothing else in the project reads or writes that folder. So a reset link
// survives a cold start, a second serverless instance, and any cleanup of the
// password file itself.
//
// A link is only marked used when a new password has actually been saved, so
// opening the page (or a mail client prefetching it) can never burn it.
const RESET_PREFIX = 'admin/reset-links/';
const RESET_MINUTES = 60;
const RESET_ID_RE = /^[A-Za-z0-9_-]{20,64}$/;

function resetPath(id) {
  return RESET_PREFIX + id + '.json';
}

function newResetId() {
  return crypto.randomBytes(24).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function putOpts(extra) {
  return Object.assign({
    access: 'private',
    token: blobToken(),
    addRandomSuffix: false,
    contentType: 'application/json',
    cacheControlMaxAge: 60,
  }, extra || {});
}

async function readResetRecord(id) {
  if (!blobToken() || !RESET_ID_RE.test(String(id || ''))) return null;
  try {
    const found = await get(resetPath(id), { access: 'private', token: blobToken(), useCache: false });
    if (!found || !found.stream) return null;
    const data = JSON.parse(await new Response(found.stream).text());
    if (!data || data.id !== id || !Number.isFinite(data.exp)) return null;
    return data;
  } catch (e) {
    return null;
  }
}

/**
 * Create a link. Throws when the store is unavailable so the caller can say so
 * instead of mailing a link that will never work.
 */
async function createResetLink() {
  if (!blobToken()) throw new Error('blob_not_configured');
  const id = newResetId();
  const now = Math.floor(Date.now() / 1000);
  const record = { v: 1, id, createdAt: now, exp: now + RESET_MINUTES * 60, usedAt: null };
  await put(resetPath(id), JSON.stringify(record), putOpts({ allowOverwrite: false }));
  pruneResetLinks().catch(() => {});
  return { token: id, exp: record.exp };
}

/**
 * Read a link and say whether it can still be used. Never changes anything, so
 * it is safe to call on every page load.
 * reason: 'ok' | 'invalid' | 'expired' | 'used'
 */
async function checkResetLink(token) {
  const record = await readResetRecord(token);
  if (!record) return { ok: false, reason: 'invalid' };
  if (record.usedAt) return { ok: false, reason: 'used', exp: record.exp };
  if (record.exp <= Math.floor(Date.now() / 1000)) return { ok: false, reason: 'expired', exp: record.exp };
  return { ok: true, reason: 'ok', exp: record.exp, record };
}

/**
 * Mark a link used, once. Returns true only for the caller that won, so two
 * submits of the same link cannot both set a password.
 */
async function consumeResetLink(token) {
  const check = await checkResetLink(token);
  if (!check.ok) return false;
  const stamp = Date.now();
  await put(
    resetPath(check.record.id),
    JSON.stringify(Object.assign({}, check.record, { usedAt: stamp })),
    putOpts({ allowOverwrite: true })
  );
  const after = await readResetRecord(check.record.id);
  return !!(after && after.usedAt === stamp);
}

/** Drop links that expired more than a day ago. Best effort, never blocks a send. */
async function pruneResetLinks() {
  if (!blobToken() || typeof list !== 'function' || typeof del !== 'function') return;
  const found = await list({ prefix: RESET_PREFIX, token: blobToken(), limit: 200 });
  const cutoff = Math.floor(Date.now() / 1000) - 24 * 60 * 60;
  const stale = [];
  for (const b of found.blobs || []) {
    const name = String(b.pathname || '').slice(RESET_PREFIX.length).replace(/\.json$/, '');
    const rec = await readResetRecord(name);
    if (rec && rec.exp < cutoff) stale.push(b.url);
  }
  if (stale.length) await del(stale, { token: blobToken() });
}

/** The expiry as readable Cairo time, for the mail body. */
function resetExpiryText(exp) {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Cairo',
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(new Date(exp * 1000));
  } catch (e) {
    return new Date(exp * 1000).toISOString();
  }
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
  createResetLink,
  checkResetLink,
  consumeResetLink,
  resetExpiryText,
};
