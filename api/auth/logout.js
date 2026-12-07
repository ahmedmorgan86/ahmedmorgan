const { clearCookie } = require('../_auth');

module.exports = async (req, res) => {
  res.setHeader('Set-Cookie', clearCookie());
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'POST') {
    res.status(200).json({ ok: true });
    return;
  }
  res.status(302).setHeader('Location', '/login');
  res.end();
};
