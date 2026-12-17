// The website chat helper (lib/chat.js).
//   POST /api/chat          { token?, message, lang, page } → the helper's answer
//   GET  /api/chat/:token   the conversation so far (after the page changes)
const router = require('express').Router();
const spam = require('../lib/spam');
const chat = require('../lib/chat');

router.use((req, res, next) => {
  if (!chat.enabled) return res.status(404).json({ error: 'The chat is not available.' });
  return next();
});

router.post('/', spam.limit('chat', { max: 60 }), async (req, res) => {
  try {
    const { status, body } = await chat.reply({
      token: req.body.token,
      message: req.body.message,
      lang: req.body.lang,
      page: req.body.page,
      customerId: (req.session && req.session.customerId) || null,
      ip: req.ip,
    });
    res.status(status).json(body);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Something went wrong. Please WhatsApp or call us.' });
  }
});

router.get('/:token', async (req, res) => {
  try {
    const session = await chat.findSession(req.params.token);
    if (!session) return res.status(404).json({ error: 'Chat not found.' });
    res.json(chat.publicView(session));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Something went wrong.' });
  }
});

module.exports = router;
