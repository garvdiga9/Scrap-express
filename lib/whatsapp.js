// Automatic WhatsApp messages through Meta's WhatsApp Cloud API. Off until
// WHATSAPP_TOKEN and WHATSAPP_PHONE_NUMBER_ID are set (Meta Business →
// WhatsApp → API Setup). Messages a business starts must use a template
// that Meta has approved; each template has one {{1}} slot for our text:
//   WHATSAPP_RATES_TEMPLATE  e.g. "Today's scrap rates from Scrap Express: {{1}}"
//   WHATSAPP_NEWS_TEMPLATE   e.g. "Scrap Express update: {{1}}"
//   WHATSAPP_PICKUP_TEMPLATE e.g. "Scrap Express: {{1}}" (a "utility" template,
//                            for a customer's own request updates)
// Every message is kept in whatsapp_messages. Meta tells us through the
// webhook (routes/whatsapp-webhook.js) when a message is delivered, read or
// has failed, and passes on customers' replies; that needs
// WHATSAPP_VERIFY_TOKEN (any long random text, typed in both places) and
// WHATSAPP_APP_SECRET (Meta app → App settings → Basic).
const crypto = require('crypto');
const pool = require('../db/pool');
const { brandify } = require('./brand');

const token = process.env.WHATSAPP_TOKEN;
const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
const language = process.env.WHATSAPP_TEMPLATE_LANG || 'en';
const verifyToken = process.env.WHATSAPP_VERIFY_TOKEN;
const appSecret = process.env.WHATSAPP_APP_SECRET;
// The tests use a stand-in for Meta (tests/run.js); the live site never does.
const API = (process.env.NODE_ENV === 'test' && process.env.WHATSAPP_API_BASE) || 'https://graph.facebook.com/v21.0';
const TEMPLATES = {
  rates: process.env.WHATSAPP_RATES_TEMPLATE,
  news: process.env.WHATSAPP_NEWS_TEMPLATE,
  pickup: process.env.WHATSAPP_PICKUP_TEMPLATE,
};

const enabled = (kind) => Boolean(token && phoneNumberId && TEMPLATES[kind]);

// What is set up, for the admin's WhatsApp tab (never the values themselves).
const setup = () => ({
  account: Boolean(token && phoneNumberId),
  pickup: enabled('pickup'),
  rates: enabled('rates'),
  news: enabled('news'),
  webhook: Boolean(verifyToken && appSecret),
});

// Mobile numbers only, as 91XXXXXXXXXX (WhatsApp can't reach landlines).
const waNumber = (phone) => {
  const digits = String(phone || '').replace(/\D/g, '').slice(-10);
  return /^[6-9]\d{9}$/.test(digits) ? `91${digits}` : null;
};

// Meta rejects template text with line breaks, tabs or long runs of spaces.
const cleanParam = (text) => String(text).replace(/\s+/g, ' ').trim().slice(0, 900);

function log(row) {
  return pool.query(
    `INSERT INTO whatsapp_messages (direction, phone, kind, request_type, request_id, body, status, error, wa_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     ON CONFLICT (wa_id) WHERE wa_id IS NOT NULL DO NOTHING`,
    [row.direction || 'out', row.phone, row.kind || null, row.requestType || null, row.requestId || null,
      row.body || null, row.status, row.error || null, row.waId || null]
  ).catch((err) => console.error('saving WhatsApp message failed', err.message));
}

// Send one template message. meta: { label, requestType, requestId } for the
// log. Throws if Meta refuses it (after noting the failure).
async function sendTemplate(kind, toPhone, text, meta = {}) {
  if (!enabled(kind)) throw new Error('WhatsApp is not set up');
  const to = String(toPhone).replace(/^\+/, '');
  const body = cleanParam(brandify(text));
  const entry = { phone: to, kind: meta.label || kind, requestType: meta.requestType, requestId: meta.requestId, body };
  let res;
  try {
    res = await fetch(`${API}/${phoneNumberId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(15000), // never hang the site on a slow reply
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to,
        type: 'template',
        template: {
          name: TEMPLATES[kind],
          language: { code: language },
          components: [{ type: 'body', parameters: [{ type: 'text', text: body }] }],
        },
      }),
    });
  } catch (err) {
    await log({ ...entry, status: 'failed', error: `Could not reach WhatsApp: ${err.message}` });
    throw err;
  }
  const reply = await res.json().catch(() => ({}));
  if (!res.ok) {
    const why = (reply.error && (reply.error.error_data?.details || reply.error.message)) || `HTTP ${res.status}`;
    await log({ ...entry, status: 'failed', error: String(why).slice(0, 300) });
    throw new Error(`WhatsApp send failed (${res.status}): ${String(why).slice(0, 200)}`);
  }
  const waId = reply.messages && reply.messages[0] && reply.messages[0].id;
  await log({ ...entry, status: 'sent', waId });
  return waId;
}

// ---- the webhook (routes/whatsapp-webhook.js) ----

// Meta signs every webhook call with our app secret.
function signatureOk(rawBody, header) {
  if (!appSecret || !rawBody || typeof header !== 'string' || !header.startsWith('sha256=')) return false;
  const expected = Buffer.from(`sha256=${crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex')}`);
  const given = Buffer.from(header);
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}

const verifyOk = (mode, givenToken) => Boolean(verifyToken) && mode === 'subscribe' && givenToken === verifyToken;

// Statuses only move forward (a late "delivered" never undoes "read").
const RANK = { sent: 1, delivered: 2, read: 3, failed: 4 };

async function recordStatus(waId, status, error) {
  if (!RANK[status]) return null;
  const { rows } = await pool.query(
    `UPDATE whatsapp_messages SET status = $2, error = COALESCE($3, error), updated_at = NOW()
     WHERE wa_id = $1 AND direction = 'out'
       AND (CASE status WHEN 'sent' THEN 1 WHEN 'delivered' THEN 2 WHEN 'read' THEN 3 WHEN 'failed' THEN 4 ELSE 0 END) < $4
     RETURNING *`,
    [waId, status, error ? String(error).slice(0, 300) : null, RANK[status]]
  );
  return rows[0] || null;
}

async function recordIncoming(phone, text, waId) {
  await log({ direction: 'in', phone: String(phone), body: String(text || '').slice(0, 2000), status: 'received', waId });
}

// The latest messages, with the customer's name where we know the number.
async function recent(limit = 100) {
  await pool.query("DELETE FROM whatsapp_messages WHERE created_at < NOW() - interval '180 days'");
  const { rows } = await pool.query(
    `SELECT m.*,
       COALESCE(
         (SELECT COALESCE(NULLIF(p.company_name, ''), p.name) FROM pickup_requests p
          WHERE right(regexp_replace(p.phone, '[^0-9]', '', 'g'), 10) = right(m.phone, 10) ORDER BY p.created_at DESC LIMIT 1),
         (SELECT d.name FROM demolition_requests d
          WHERE right(regexp_replace(d.phone, '[^0-9]', '', 'g'), 10) = right(m.phone, 10) ORDER BY d.created_at DESC LIMIT 1)
       ) AS who
     FROM whatsapp_messages m ORDER BY m.created_at DESC LIMIT $1`,
    [Math.min(Math.max(Number(limit) || 100, 1), 300)]
  );
  return rows;
}

module.exports = {
  enabled, setup, waNumber, sendTemplate, signatureOk, verifyOk, recordStatus, recordIncoming, recent,
};
