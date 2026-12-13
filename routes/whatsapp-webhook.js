// Meta's WhatsApp webhook, at /api/whatsapp/webhook (Meta app → WhatsApp →
// Configuration → Webhook; subscribe to "messages").
//   GET  Meta checks the address once, with our WHATSAPP_VERIFY_TOKEN.
//   POST delivery reports (delivered / read / failed) and customers' replies.
// The business number can't be opened in the normal WhatsApp app, so a reply
// is passed to the admins' phones at once, to answer from our own WhatsApp.
// Every POST must carry Meta's signature (WHATSAPP_APP_SECRET); the body is
// read raw (server.js mounts this before the JSON parser) to check it.
const express = require('express');
const whatsapp = require('../lib/whatsapp');
const push = require('../lib/push');
const live = require('../lib/live');

const router = express.Router();

router.get('/', (req, res) => {
  if (whatsapp.verifyOk(req.query['hub.mode'], req.query['hub.verify_token'])) {
    return res.type('text/plain').send(String(req.query['hub.challenge'] || ''));
  }
  res.sendStatus(403);
});

const lastTen = (phone) => String(phone || '').replace(/\D/g, '').slice(-10);

// The words of an incoming message, whatever its type.
function words(message) {
  if (message.type === 'text') return message.text && message.text.body;
  if (message.type === 'button') return message.button && message.button.text;
  if (message.type === 'interactive') {
    const i = message.interactive || {};
    return (i.button_reply && i.button_reply.title) || (i.list_reply && i.list_reply.title);
  }
  const caption = message[message.type] && message[message.type].caption;
  return `[${message.type}]${caption ? ` ${caption}` : ''}`;
}

async function handle(body) {
  if (!body || body.object !== 'whatsapp_business_account') return;
  for (const entry of body.entry || []) {
    for (const change of entry.changes || []) {
      const value = change.value || {};
      for (const status of value.statuses || []) {
        const error = status.errors && status.errors[0];
        const why = error && ((error.error_data && error.error_data.details) || error.message || error.title);
        const row = await whatsapp.recordStatus(status.id, status.status, why);
        if (row && status.status === 'failed') {
          push.quietly(push.notifyAdmins({
            important: true, // also emailed to the owner (lib/admin-email.js)
            title: 'WhatsApp message not delivered ⚠️',
            body: `+${row.phone}${row.request_id ? ` · request #${row.request_id}` : ''}: ${why || 'no reason given'}. Please call them.`,
            url: '/admin.html#whatsapp',
            tag: `wa-failed-${row.id}`,
          }));
        }
        if (row) live.publish('whatsapp');
      }
      const names = Object.fromEntries((value.contacts || []).map((c) => [c.wa_id, c.profile && c.profile.name]));
      for (const message of value.messages || []) {
        const text = String(words(message) || '').slice(0, 2000);
        await whatsapp.recordIncoming(message.from, text, message.id);
        const name = names[message.from];
        push.quietly(push.notifyAdmins({
          important: true, // also emailed to the owner (lib/admin-email.js)
          title: `WhatsApp reply from ${name || `+91 ${lastTen(message.from)}`} 💬`,
          body: `${text.slice(0, 150)} · Reply from our own WhatsApp.`,
          url: '/admin.html#whatsapp',
          tag: `wa-in-${message.from}`,
        }));
        live.publish('whatsapp');
      }
    }
  }
}

router.post('/', express.raw({ type: 'application/json', limit: '1mb' }), async (req, res) => {
  if (!whatsapp.signatureOk(req.body, req.get('x-hub-signature-256'))) return res.sendStatus(401);
  // Answer at once: Meta retries anything slow.
  res.sendStatus(200);
  let body;
  try {
    body = JSON.parse(req.body.toString('utf8'));
  } catch {
    return;
  }
  handle(body).catch((err) => console.error('WhatsApp webhook failed', err));
});

module.exports = router;
