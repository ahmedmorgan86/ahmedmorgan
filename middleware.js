// Protects the admin page with HTTP Basic auth.
// The password comes from the ADMIN_BASIC_AUTH_PASSWORD environment variable in Vercel.
export const config = {
  matcher: ['/admin', '/admin/', '/admin.html'],
};

const USER = 'ahmed';

function same(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

export default function middleware(request) {
  const pass = process.env.ADMIN_BASIC_AUTH_PASSWORD;
  if (!pass) {
    return new Response('Admin is disabled.', { status: 503 });
  }
  const header = request.headers.get('authorization') || '';
  const [scheme, encoded] = header.split(' ');
  if (scheme === 'Basic' && encoded) {
    try {
      const decoded = atob(encoded);
      const i = decoded.indexOf(':');
      if (i > -1 && same(decoded.slice(0, i), USER) && same(decoded.slice(i + 1), pass)) {
        return new Response(null, { headers: { 'x-middleware-next': '1' } });
      }
    } catch (e) {}
  }
  return new Response('Authentication required.', {
    status: 401,
    headers: { 'WWW-Authenticate': 'Basic realm="Admin", charset="UTF-8"', 'Cache-Control': 'no-store' },
  });
}
