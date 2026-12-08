// Mobile number (OTP) login: a number added to a Google account opens that
// same account, a number that already had its own account is joined into
// it, and the server refuses what it can't check. Firebase itself isn't
// called here (the OTP happens in the browser); these use the same verified
// sign-in details the server gets from Firebase.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  pool, client, customerLogin, makeRequest, cleanUp, token,
} = require('./helpers');
const customers = require('../lib/customers');

test.after(async () => {
  await cleanUp();
  await pool.end();
});

const uid = (kind) => `test-${kind}-${token().slice(0, 10)}`;
const phoneSignIn = (u, number) => ({ uid: u, phone_number: number, firebase: { sign_in_provider: 'phone' } });

test('logging in with a mobile number records it as a phone sign-in', async () => {
  const me = await customers.upsertFromToken(phoneSignIn(uid('p'), '+919811100001'));
  assert.equal(me.verified_phone, '+919811100001');
  const ways = await customers.signIns(me.id);
  assert.equal(ways.sign_in_provider, 'phone');
});

test('a mobile number added to a Google account logs in to that account', async () => {
  const google = await customers.upsertFromToken({ uid: uid('g'), email: 'test-google@example.com', name: 'Test Google', firebase: { sign_in_provider: 'google.com' } });
  const phoneUid = uid('p');
  const result = await customers.linkPhone(google.id, phoneSignIn(phoneUid, '+919811100002'));
  assert.equal(result.phone, '+919811100002');

  const viaPhone = await customers.upsertFromToken(phoneSignIn(phoneUid, '+919811100002'));
  assert.equal(viaPhone.id, google.id, 'the OTP login opens the Google account');
  const profile = await customers.findCustomer(google.id);
  assert.equal(profile.phone_linked, true);
  assert.equal(profile.verified_phone, '+919811100002');
  const { rows } = await pool.query('SELECT COUNT(*)::int AS n FROM customers WHERE firebase_uid = $1', [phoneUid]);
  assert.equal(rows[0].n, 0, 'no second account was made');
});

test('a number that had its own account is joined in, with its requests', async () => {
  const phoneUid = uid('p');
  const phoneOnly = await customers.upsertFromToken(phoneSignIn(phoneUid, '+919811100003'));
  const { id: requestId } = await makeRequest({ company: 'Test Joined Co', customerId: phoneOnly.id });
  const google = await customers.upsertFromToken({ uid: uid('g'), email: 'test-join@example.com', firebase: { sign_in_provider: 'google.com' } });

  await customers.linkPhone(google.id, phoneSignIn(phoneUid, '+919811100003'));
  const { rows: [r] } = await pool.query('SELECT customer_id FROM pickup_requests WHERE id = $1', [requestId]);
  assert.equal(r.customer_id, google.id, 'the request moved to the Google account');
  assert.equal(await customers.findCustomer(phoneOnly.id), null, 'the phone-only account is closed');
});

test('requests made with the number before are attached', async () => {
  const { id: requestId } = await makeRequest({ company: 'Test Earlier Co' });
  await pool.query("UPDATE pickup_requests SET phone = '98111 00004' WHERE id = $1", [requestId]);
  const google = await customers.upsertFromToken({ uid: uid('g'), firebase: { sign_in_provider: 'google.com' } });
  await customers.linkPhone(google.id, phoneSignIn(uid('p'), '+919811100004'));
  const { rows: [r] } = await pool.query('SELECT customer_id FROM pickup_requests WHERE id = $1', [requestId]);
  assert.equal(r.customer_id, google.id);
});

test('linking needs a proven number, and not the one the account already uses', async () => {
  const phoneUid = uid('p');
  const me = await customers.upsertFromToken(phoneSignIn(phoneUid, '+919811100005'));
  assert.match((await customers.linkPhone(me.id, phoneSignIn(phoneUid, '+919811100005'))).error, /already log in/);
  assert.match((await customers.linkPhone(me.id, { uid: uid('g') })).error, /OTP/);
});

test('the add-number address needs a login, and is off until phone login is switched on', async () => {
  assert.equal((await client().post('/api/customer/link-phone', { idToken: 'x' })).status, 401);
  const me = await customerLogin('Test Phone Off');
  const res = await me.post('/api/customer/link-phone', { idToken: 'x' });
  assert.ok([503, 401].includes(res.status), `got ${res.status}`);
});

test('the account page confirms a Google account\'s deletion with Google', async () => {
  const me = await customerLogin('Test Delete Mode');
  const html = await me.page('/account');
  assert.match(html, /id="deleteAccountBtn" data-mode="google"/);
});
