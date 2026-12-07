const { verifySession, readCookie } = require('../_auth');

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const token = readCookie(req.headers.cookie);
  const session = verifySession(token);
  if (!session) {
    res.status(401).json({ authed: false });
    return;
  }
  res.status(200).json({ authed: true, exp: session.exp });
};
