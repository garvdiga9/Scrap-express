// Email: every email is logged, important admin alerts also go to the owner
// by email, and the admin's Email tab sets where. tests/run.js makes the test
// site "send" email into memory (SMTP_HOST=test), so nothing reaches Gmail.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  BASE, pool, adminLogin, client, cleanUp,
} = require('./helpers');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function emailFor(where, params) {
  for (let i = 0; i < 30; i++) {
    const { rows } = await pool.query(`SELECT * FROM email_messages WHERE ${where} ORDER BY id DESC LIMIT 1`, params);
    if (rows[0]) return rows[0];
    await wait(100);
  }
  return null;
}

const managerLogin = async (username, password) => {
  const res = await fetch(`${BASE}/api/admin/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) });
  await res.text();
  return client(res.headers.getSetCookie().map((c) => c.split(';')[0]).find((c) => c.startsWith('connect.sid')));
};

let savedSetting;
test.before(async () => {
  const { rows } = await pool.query("SELECT value FROM app_settings WHERE key = 'admin_email_alerts'");
  savedSetting = rows[0] ? rows[0].value : null;
});

test.after(async () => {
  if (savedSetting === null) await pool.query("DELETE FROM app_settings WHERE key = 'admin_email_alerts'");
  else await pool.query("UPDATE app_settings SET value = $1 WHERE key = 'admin_email_alerts'", [savedSetting]);
  await pool.query("DELETE FROM callback_requests WHERE name LIKE 'Test Email%'");
  await cleanUp();
});

test('the Email tab shows the setup and alert settings; only the owner changes them', async () => {
  const owner = await adminLogin();
  const got = await owner.get('/api/admin/email');
  assert.equal(got.status, 200);
  assert.equal(got.data.setup.enabled, true);
  assert.equal(got.data.setup.from, 'website@example.com');
  assert.ok(!JSON.stringify(got.data).includes('"test"'), 'the password is never shown');
  assert.ok(Array.isArray(got.data.emails));

  assert.equal((await owner.put('/api/admin/email/settings', { to: 'not-an-email', mode: 'important' })).status, 400);
  assert.equal((await owner.put('/api/admin/email/settings', { to: 'owner@example.com', mode: 'loud' })).status, 400);
  const saved = await owner.put('/api/admin/email/settings', { to: 'Owner@Example.com', mode: 'important' });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.data.alerts, { to: 'owner@example.com', mode: 'important' });

  await owner.post('/api/admin/team', { name: 'Test Mail Manager', username: 'testmailmgr', password: 'mgr-pass-123' });
  const mgr = await managerLogin('testmailmgr', 'mgr-pass-123');
  assert.equal((await mgr.get('/api/admin/email')).status, 200);
  assert.equal((await mgr.put('/api/admin/email/settings', { to: 'x@example.com', mode: 'all' })).status, 403);
  assert.equal((await mgr.post('/api/admin/email/test', { to: 'x@example.com' })).status, 403);
  assert.equal((await fetch(`${BASE}/api/admin/email`)).status, 401);
});

test('a test email is sent and logged', async () => {
  const owner = await adminLogin();
  assert.equal((await owner.post('/api/admin/email/test', { to: 'nope' })).status, 400);
  const res = await owner.post('/api/admin/email/test', { to: 'test-inbox@example.com' });
  assert.equal(res.status, 200);
  const m = await emailFor("to_address = 'test-inbox@example.com' AND kind = 'test'", []);
  assert.equal(m.status, 'sent');
  const listed = (await owner.get('/api/admin/email')).data.emails;
  assert.ok(listed.some((e) => e.id === m.id), 'it shows in the Email tab');
});

test('an important alert (call back request) is emailed to the owner; "off" stops it', async () => {
  const owner = await adminLogin();
  await owner.put('/api/admin/email/settings', { to: 'alerts@example.com', mode: 'important' });
  const maxId = async () => (await pool.query('SELECT COALESCE(MAX(id), 0) AS id FROM email_messages')).rows[0].id;
  const callBack = (name) => fetch(`${BASE}/api/callback`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ name, phone: '9811122233', query: 'Please call about 2 tonnes of iron' }),
  });

  const before = await maxId();
  assert.equal((await callBack('Test Email Alert')).status, 201);
  const m = await emailFor("id > $1 AND kind = 'alert' AND to_address = 'alerts@example.com'", [before]);
  assert.ok(m, 'the alert was emailed');
  assert.equal(m.status, 'sent');
  assert.match(m.subject, /Call back request/);

  await owner.put('/api/admin/email/settings', { to: 'alerts@example.com', mode: 'off' });
  const mid = await maxId();
  assert.equal((await callBack('Test Email Quiet')).status, 201);
  await wait(800);
  const { rows } = await pool.query("SELECT * FROM email_messages WHERE id > $1 AND kind = 'alert'", [mid]);
  assert.equal(rows.length, 0, 'no alert emails when switched off');
});
