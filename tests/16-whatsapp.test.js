// Automatic WhatsApp: messages are sent and logged at each step, Meta's
// delivery reports and customers' replies come in through the signed
// webhook, and the admin's WhatsApp tab lists them. tests/run.js points the
// site at a stand-in for Meta, so nothing reaches a real phone.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const {
  BASE, pool, adminLogin, makeRequest, cleanUp,
} = require('./helpers');

const SECRET = 'test-app-secret';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// The newest message matching, waiting a moment for "fire and forget" sends.
async function messageFor(where, params) {
  for (let i = 0; i < 30; i++) {
    const { rows } = await pool.query(`SELECT * FROM whatsapp_messages WHERE ${where} ORDER BY id DESC LIMIT 1`, params);
    if (rows[0]) return rows[0];
    await wait(100);
  }
  return null;
}

function signedPost(payload, secret = SECRET) {
  const raw = JSON.stringify(payload);
  const signature = `sha256=${crypto.createHmac('sha256', secret).update(raw).digest('hex')}`;
  return fetch(`${BASE}/api/whatsapp/webhook`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': signature }, body: raw,
  });
}
const webhookBody = (value) => ({ object: 'whatsapp_business_account', entry: [{ id: '1', changes: [{ field: 'messages', value }] }] });

test.after(async () => {
  await pool.query("DELETE FROM demolition_requests WHERE name LIKE 'Test %'");
  await cleanUp();
});

test('sending a quote sends the customer a WhatsApp, logged against the request', async () => {
  const admin = await adminLogin();
  const { id } = await makeRequest({ company: 'Test WhatsApp Quote', status: 'pending' });
  const res = await admin.put(`/api/admin/requests/${id}/quote`, { items: [{ material: 'Iron', rate: 30, unit: 'per kg' }] });
  assert.equal(res.status, 200);
  const m = await messageFor("request_type = 'pickup' AND request_id = $1 AND kind = 'quoted'", [id]);
  assert.ok(m, 'a quote-ready message was sent');
  assert.equal(m.phone, '919811122233');
  assert.equal(m.status, 'sent');
  assert.match(m.body, /quote for request #\d+ is ready/);
  assert.match(m.body, /\/quote\/[0-9a-f]+/, 'it carries the private link');
});

test('a number WhatsApp refuses is logged as not delivered, with the reason', async () => {
  const admin = await adminLogin();
  const { id } = await makeRequest({ company: 'Test WhatsApp Refused', status: 'pending' });
  await pool.query("UPDATE pickup_requests SET phone = '9800000000' WHERE id = $1", [id]);
  await admin.put(`/api/admin/requests/${id}/quote`, { items: [{ material: 'Iron', rate: 30, unit: 'per kg' }] });
  const m = await messageFor("request_id = $1 AND kind = 'quoted'", [id]);
  assert.equal(m.status, 'failed');
  assert.match(m.error, /not in allowed list/);
});

test('full clearance status changes send a WhatsApp', async () => {
  const admin = await adminLogin();
  const { rows: [d] } = await pool.query(
    `INSERT INTO demolition_requests (name, phone, building_type, location) VALUES ('Test Clearance Co', '9811122244', 'Office', 'Plot 2, Okhla') RETURNING id`
  );
  assert.equal((await admin.patch(`/api/admin/demolition/${d.id}`, { status: 'confirmed' })).status, 200);
  const m = await messageFor("request_type = 'demolition' AND request_id = $1", [d.id]);
  assert.equal(m.kind, 'clearance_confirmed');
  assert.match(m.body, /full clearance request #\d+ is confirmed/);
});

test('the webhook address check needs our verify token', async () => {
  const ok = await fetch(`${BASE}/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=test-verify-token&hub.challenge=12345`);
  assert.equal(ok.status, 200);
  assert.equal(await ok.text(), '12345');
  const wrong = await fetch(`${BASE}/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=guess&hub.challenge=12345`);
  assert.equal(wrong.status, 403);
});

test('webhook calls without Meta\'s signature are refused', async () => {
  const body = webhookBody({ messages: [{ from: '919811122233', id: 'wamid.in-unsigned', type: 'text', text: { body: 'hi' } }] });
  const unsigned = await fetch(`${BASE}/api/whatsapp/webhook`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal(unsigned.status, 401);
  assert.equal((await signedPost(body, 'wrong-secret')).status, 401);
  const { rows } = await pool.query("SELECT 1 FROM whatsapp_messages WHERE wa_id = 'wamid.in-unsigned'");
  assert.equal(rows.length, 0);
});

test('delivery reports update the message, and never go backwards', async () => {
  const { rows: [m] } = await pool.query(
    "INSERT INTO whatsapp_messages (phone, kind, body, status, wa_id) VALUES ('919811122233', 'on_way', 'Test', 'sent', 'wamid.test-report') RETURNING id"
  );
  const report = (status) => signedPost(webhookBody({ statuses: [{ id: 'wamid.test-report', status, recipient_id: '919811122233' }] }));
  assert.equal((await report('read')).status, 200);
  await wait(300);
  assert.equal((await report('delivered')).status, 200);
  await wait(300);
  const { rows: [after] } = await pool.query('SELECT status FROM whatsapp_messages WHERE id = $1', [m.id]);
  assert.equal(after.status, 'read');
});

test('a customer\'s reply is kept and listed in the admin\'s WhatsApp tab', async () => {
  const res = await signedPost(webhookBody({
    contacts: [{ wa_id: '919811122233', profile: { name: 'Test Replier' } }],
    messages: [{ from: '919811122233', id: 'wamid.in-reply-1', type: 'text', text: { body: 'Can you come at 4pm?' } }],
  }));
  assert.equal(res.status, 200);
  const m = await messageFor("wa_id = 'wamid.in-reply-1'", []);
  assert.equal(m.direction, 'in');
  assert.equal(m.body, 'Can you come at 4pm?');

  const admin = await adminLogin();
  const list = await admin.get('/api/admin/whatsapp');
  assert.equal(list.status, 200);
  assert.equal(list.data.setup.pickup, true);
  assert.ok(list.data.messages.some((x) => x.wa_id === 'wamid.in-reply-1'));
  assert.ok(!JSON.stringify(list.data.setup).includes('test-token'), 'settings themselves are never shown');
});

test('the owner can send a test message', async () => {
  const admin = await adminLogin();
  assert.equal((await admin.post('/api/admin/whatsapp/test', { phone: '12345' })).status, 400);
  const res = await admin.post('/api/admin/whatsapp/test', { phone: '98111 22255' });
  assert.equal(res.status, 200);
  const m = await messageFor("phone = '919811122255' AND kind = 'test'", []);
  assert.equal(m.status, 'sent');
});
