// Admin: automatic WhatsApp (lib/whatsapp.js). Mounted at /api/admin.
//   GET  /whatsapp       what is set up, and the latest messages both ways
//   POST /whatsapp/test  { phone } owner only: send one test message
const router = require('express').Router();
const { requireAdmin, requireOwner } = require('../middleware/auth');
const whatsapp = require('../lib/whatsapp');

router.get('/whatsapp', requireAdmin, async (req, res) => {
  try {
    res.json({ setup: whatsapp.setup(), messages: await whatsapp.recent(150) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not load the WhatsApp messages.' });
  }
});

router.post('/whatsapp/test', requireOwner, async (req, res) => {
  if (!whatsapp.enabled('pickup')) {
    return res.status(400).json({ error: 'WhatsApp is not set up yet. Add the settings first (see the steps on this page).' });
  }
  const number = whatsapp.waNumber(req.body && req.body.phone);
  if (!number) return res.status(400).json({ error: 'Please enter a 10-digit mobile number.' });
  try {
    await whatsapp.sendTemplate('pickup', number, 'This is a test message from our website. Automatic WhatsApp messages are working.', { label: 'test' });
    res.json({ message: 'Sent. Check that phone; this page shows when it is delivered.' });
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

module.exports = router;
