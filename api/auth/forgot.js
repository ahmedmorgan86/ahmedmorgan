// Password reset by email.
//
// Not live yet: sending mail needs a mail account configured on the server
// (SMTP credentials in the Vercel project settings), and this project cannot
// have new environment variables added from here. Until that is in place the
// endpoint answers 501 so the login page can tell the truth instead of
// pretending a mail went out.
module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'method_not_allowed' });
    return;
  }
  res.status(501).json({
    error: 'email_not_configured',
    message: 'Sending reset links needs a mail account configured on the server.',
  });
};
