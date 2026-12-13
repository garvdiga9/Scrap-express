// Admin: email (lib/mailer.js, lib/admin-email.js). Mounted at /api/admin.
//   GET  /email           what is set up, the alert settings, the latest emails
//   PUT  /email/settings  { to, mode } owner only: where alerts go and which
//   POST /email/test      { to } owner only: send one test email
const router = require('express').Router();
const { requireAdmin, requireOwner } = require('../middleware/auth');
const mailer = require('../lib/mailer');
const adminEmail = require('../lib/admin-email');

router.get('/email', requireAdmin, async (req, res) => {
  try {
    res.json({
      setup: { enabled: mailer.enabled, from: mailer.user || '' },
      alerts: await adminEmail.get(),
      emails: await mailer.recent(150),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not load the emails.' });
  }
});

router.put('/email/settings', requireOwner, async (req, res) => {
  const error = await adminEmail.save(req.body || {});
  if (error) return res.status(400).json({ error });
  res.json({ message: 'Saved.', alerts: await adminEmail.get() });
});

router.post('/email/test', requireOwner, async (req, res) => {
  if (!mailer.enabled) {
    return res.status(400).json({ error: 'Email is not set up yet. Add the settings first (see the steps on this page).' });
  }
  const to = String((req.body && req.body.to) || '').trim();
  if (!adminEmail.EMAIL_RE.test(to)) return res.status(400).json({ error: 'Please enter a valid email address.' });
  try {
    await adminEmail.sendTest(to);
    res.json({ message: 'Sent. Check that inbox (and the spam folder).' });
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

module.exports = router;
