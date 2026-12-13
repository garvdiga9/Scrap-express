// Alerts to the owner by email, alongside the phone alerts (lib/push.js).
// Phone alerts can be missed (phone off, app removed), so the important ones
// (new requests, complaints, replies, errors, the morning summary...) also
// come by email. Set in the admin's Email tab:
//   to:   where the alerts go (default: our own Gmail, SMTP_USER)
//   mode: 'important' (default), 'all', or 'off'
const mailer = require('./mailer');
const settings = require('./settings');
const pool = require('../db/pool');

const KEY = 'admin_email_alerts';
const MODES = ['important', 'all', 'off'];
// Gmail sends ~500 a day in all; keep most of that for customers.
const DAILY_LIMIT = 150;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function get() {
  const saved = (await settings.get(KEY, null).catch(() => null)) || {};
  return {
    to: saved.to || mailer.user || '',
    mode: MODES.includes(saved.mode) ? saved.mode : 'important',
  };
}

// Returns an error message, or null when saved.
async function save({ to, mode }) {
  const address = String(to || '').trim().toLowerCase();
  if (address && (!EMAIL_RE.test(address) || address.length > 200)) return 'Please enter a valid email address.';
  if (!MODES.includes(mode)) return 'Please choose which alerts to email.';
  await settings.set(KEY, { to: address, mode });
  return null;
}

function alertEmail(notification) {
  const title = String(notification.title || 'Website alert');
  const body = String(notification.body || '');
  const link = notification.url ? `${mailer.SITE_URL}${notification.url}` : `${mailer.SITE_URL}/admin.html`;
  return {
    subject: title,
    text: [body, '', `Open: ${link}`].join('\n'),
    html: mailer.layout(`<h2 style="margin:0 0 12px;font-size:20px">${mailer.escapeHtml(title)}</h2>
      ${body ? `<p style="margin:0 0 18px;line-height:1.6;white-space:pre-line">${mailer.escapeHtml(body)}</p>` : ''}
      <p style="margin:0"><a href="${mailer.escapeHtml(link)}" style="display:inline-block;background:#16a34a;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:bold">Open in the admin</a></p>
      <p style="margin:18px 0 0;font-size:12px;color:#64748b">Change which alerts come by email in the admin's Email tab.</p>`),
  };
}

// Called for every admin phone alert. Never throws.
async function emailAdmins(notification) {
  try {
    if (!mailer.enabled || !notification) return false;
    const { to, mode } = await get();
    if (!to || mode === 'off') return false;
    if (mode === 'important' && !notification.important) return false;
    const { rows } = await pool.query(
      "SELECT COUNT(*)::int AS n FROM email_messages WHERE kind = 'alert' AND created_at > NOW() - interval '1 day'"
    );
    if (rows[0].n >= DAILY_LIMIT) return false;
    await mailer.send({ to, kind: 'alert', ...alertEmail(notification) });
    return true;
  } catch (err) {
    console.error('Alert email failed:', err.message);
    return false;
  }
}

// The Email tab's test button.
async function sendTest(to) {
  await mailer.send({
    to,
    kind: 'test',
    ...alertEmail({
      title: 'Test email from our website',
      body: 'Email is working. Alerts and customer emails will be sent from this address.',
      url: '/admin.html',
    }),
  });
}

module.exports = {
  KEY, MODES, DAILY_LIMIT, get, save, emailAdmins, sendTest, EMAIL_RE,
};
