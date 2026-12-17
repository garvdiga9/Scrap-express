// Admin: conversations from the website chat helper (lib/chat.js).
// Mounted at /api/admin.
//   GET    /chats        the latest 200, newest first
//   DELETE /chats/:id    remove one (owner only)
const router = require('express').Router();
const pool = require('../db/pool');
const { requireAdmin, requireOwner } = require('../middleware/auth');
const chat = require('../lib/chat');

router.get('/chats', requireAdmin, async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT c.id, c.lang, c.first_page, c.messages, c.details, c.outcome, c.callback_id, c.customer_messages,
              c.input_tokens, c.output_tokens, c.created_at, c.updated_at,
              l.id AS lead_id, l.request_id
       FROM chat_sessions c
       LEFT JOIN pickup_leads l ON l.token = c.lead_token
       ORDER BY c.updated_at DESC LIMIT 200`
    );
    res.json({ enabled: chat.enabled, chats: rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not load the chats.' });
  }
});

router.delete('/chats/:id', requireOwner, async (req, res) => {
  try {
    await pool.query('DELETE FROM chat_sessions WHERE id = $1', [Number(req.params.id) || 0]);
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not delete.' });
  }
});

module.exports = router;
