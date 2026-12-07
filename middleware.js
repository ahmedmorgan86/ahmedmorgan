// Protects the admin area.
//
// Two ways in, both checked on the server:
//   1. The login page (/login) sets an am_session cookie signed with a key
//      derived from ADMIN_BASIC_AUTH_PASSWORD.
//   2. HTTP Basic auth with the same password, kept so existing bookmarks and
//      scripts keep working.
// With neither, a browser is sent to the login page instead of the Basic auth
// popup, which many mobile and in-app browsers never show.
export const config = {
  matcher: ['/admin', '/admin/', '/admin.html'],
};

const USER = 'ahmed';
const COOKIE_NAME = 'am_session';
const KEY_LABEL = 'ahmedmorgan-dev/session-key/v1';

function same(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

function b64url(bytes) {
  let bin = '';
  const arr = new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function hmacKey(secret) {
  const enc = new TextEncoder();
  const base = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const derived = await crypto.subtle.sign('HMAC', base, enc.encode(KEY_LABEL));
  return crypto.subtle.importKey('raw', derived, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
}

async function sessionValid(secret, token) {
  if (!token) return false;
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') return false;
  const exp = Number(parts[1]);
  if (!Number.isFinite(exp) || exp <= Math.floor(Date.now() / 1000)) return false;
  const key = await hmacKey(secret);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`v1.${parts[1]}`));
  return same(b64url(sig), parts[2]);
}

function cookieValue(header, name) {
  if (!header) return null;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    if (part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

function basicOk(header, pass) {
  const [scheme, encoded] = String(header || '').split(' ');
  if (scheme !== 'Basic' || !encoded) return false;
  try {
    const decoded = atob(encoded);
    const i = decoded.indexOf(':');
    if (i < 0) return false;
    return same(decoded.slice(0, i), USER) && same(decoded.slice(i + 1), pass);
  } catch (e) {
    return false;
  }
}

export default async function middleware(request) {
  const pass = process.env.ADMIN_BASIC_AUTH_PASSWORD;
  if (!pass) {
    return new Response('Admin is disabled.', { status: 503 });
  }

  if (await sessionValid(pass, cookieValue(request.headers.get('cookie'), COOKIE_NAME))) {
    return new Response(null, { headers: { 'x-middleware-next': '1' } });
  }

  if (basicOk(request.headers.get('authorization'), pass)) {
    return new Response(null, { headers: { 'x-middleware-next': '1' } });
  }

  const url = new URL(request.url);
  const wantsHtml =
    (request.headers.get('accept') || '').includes('text/html') ||
    request.headers.get('sec-fetch-mode') === 'navigate';

  if (wantsHtml) {
    const next = encodeURIComponent(url.pathname + url.search);
    return Response.redirect(new URL(`/login?next=${next}`, url.origin), 302);
  }

  return new Response('Authentication required.', {
    status: 401,
    headers: { 'WWW-Authenticate': 'Basic realm="Admin", charset="UTF-8"', 'Cache-Control': 'no-store' },
  });
}
