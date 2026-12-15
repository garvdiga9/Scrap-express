// "Not sure what my scrap is" bookings, and the AI photo check of a
// request's photos (lib/ai-check.js). tests/run.js points the site at a
// stand-in AI service, so nothing is sent to the real one.
const test = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const { PICKUP_FREQUENCIES } = require('../data/business');
const {
  BASE, JPEG, pool, adminLogin, client, cleanUp,
} = require('./helpers');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test.after(cleanUp);

const photo = () => sharp({
  create: {
    width: 64, height: 48, channels: 3, background: '#7a5c3a',
  },
}).jpeg().toBuffer();

const site = {
  name: 'Test Person', businessType: 'Warehouse', pickupFrequency: PICKUP_FREQUENCIES[0],
  building: 'Plot 1', street: 'Okhla Phase 2', pincode: '110020', city: 'South Delhi', state: 'Delhi', area: 'Okhla Industrial Area',
  acceptTerms: 'on', declareOwnership: 'on',
};

// Sends a booking with photos, as the form does (multipart, fields as JSON).
async function book(fields, photos = []) {
  const form = new FormData();
  form.append('data', JSON.stringify(fields));
  photos.forEach((bytes, i) => form.append('photos', new Blob([bytes], { type: 'image/jpeg' }), `scrap-${i}.jpg`));
  const res = await fetch(`${BASE}/api/pickup`, { method: 'POST', body: form });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

async function checkFor(id) {
  for (let i = 0; i < 50; i++) {
    const { rows } = await pool.query("SELECT * FROM ai_checks WHERE request_type = 'pickup' AND request_id = $1 AND status <> 'running'", [id]);
    if (rows[0]) return rows[0];
    await wait(100);
  }
  return null;
}

test('"Not sure" bookings need no scrap type or quantity, but need a photo', async () => {
  const anon = client();
  const lead = await anon.post('/api/pickup/lead', {
    companyName: 'Test Unsure Co', phone: '9811122233', notSure: 'yes', notSureText: 'old machines and wires',
  });
  assert.equal(lead.status, 201, lead.data.error);
  const { rows: [l] } = await pool.query('SELECT scrap_type, approx_quantity FROM pickup_leads WHERE token = $1', [lead.data.leadToken]);
  assert.equal(l.scrap_type, 'Not sure: old machines and wires');
  assert.equal(l.approx_quantity, 'Not sure');
  assert.equal((await anon.post('/api/pickup/lead', { companyName: 'Test Unsure Co', phone: '12', notSure: 'yes' })).status, 400);

  const fields = {
    companyName: 'Test Unsure Co', phone: '9811122233', notSure: 'yes', notSureText: 'old machines and wires', leadToken: lead.data.leadToken, ...site,
  };
  const noPhoto = await anon.post('/api/pickup', fields);
  assert.equal(noPhoto.status, 400);
  assert.match(noPhoto.data.error, /at least one photo/);

  const made = await book(fields, [await photo()]);
  assert.equal(made.status, 201, made.data.error);
  const { rows: [r] } = await pool.query('SELECT scrap_type, approx_quantity FROM pickup_requests WHERE id = $1', [made.data.id]);
  assert.equal(r.scrap_type, 'Not sure: old machines and wires');
  assert.equal(r.approx_quantity, 'Not sure');

  // The AI check runs by itself and suggests what it is.
  const check = await checkFor(made.data.id);
  assert.equal(check.status, 'done', check.error);
  assert.equal(check.result.matches_customer, 'customer_not_sure');
  assert.equal(check.result.materials[0].name, 'Iron (Loha)');
  assert.equal(check.photos_used, 1);
  assert.equal(check.model, 'claude-opus-5-5');
});

test('the AI check flags photos that do not match, and the owner marks it', async () => {
  const fields = {
    companyName: 'Test AI Mismatch Co', phone: '9811122233', scrapTypes: ['Copper / Brass / Aluminium'], quantity: '200', quantityUnit: 'kg', ...site,
  };
  const made = await book(fields, [await photo(), await photo(), JPEG]); // the last one can't be read
  assert.equal(made.status, 201, made.data.error);
  const check = await checkFor(made.data.id);
  assert.equal(check.status, 'done', check.error);
  assert.equal(check.result.matches_customer, 'no');
  assert.equal(check.result.mismatch_note, 'The photos show iron, not copper.');
  assert.equal(check.photos_used, 2, 'unreadable photos are skipped');
  assert.equal(check.result.summary, 'Checked 2 photos.');

  const admin = await adminLogin();
  const got = await admin.get(`/api/admin/ai-check/pickup/${made.data.id}`);
  assert.equal(got.status, 200);
  assert.equal(got.data.enabled, true);
  assert.equal(got.data.check.id, check.id);

  assert.equal((await admin.put(`/api/admin/ai-check/pickup/${made.data.id}/verdict`, { verdict: 'maybe' })).status, 400);
  const marked = await admin.put(`/api/admin/ai-check/pickup/${made.data.id}/verdict`, { verdict: 'right', note: 'It was iron' });
  assert.equal(marked.status, 200, marked.data.error);
  assert.equal(marked.data.check.verdict, 'right');
  assert.equal(marked.data.check.verdict_note, 'It was iron');
  assert.ok(marked.data.accuracy.right >= 1);

  // Checking again replaces the answer and clears the old mark.
  const again = await admin.post(`/api/admin/ai-check/pickup/${made.data.id}/run`);
  assert.equal(again.status, 200, again.data.error);
  assert.equal(again.data.check.status, 'done');
  assert.equal(again.data.check.verdict, null);

  assert.equal((await fetch(`${BASE}/api/admin/ai-check/pickup/${made.data.id}`)).status, 401);
  assert.equal((await admin.get('/api/admin/ai-check/demolition/1')).status, 404);
});

test('a failed AI check is saved with the reason; requests without photos are not checked', async () => {
  const anon = client();
  const fields = {
    companyName: 'Test AI Fail Co', phone: '9811122233', scrapTypes: ['Iron & Steel'], quantity: '300', quantityUnit: 'kg', notes: 'FAIL-AI', ...site,
  };
  const made = await book(fields, [await photo()]);
  assert.equal(made.status, 201, made.data.error);
  const check = await checkFor(made.data.id);
  assert.equal(check.status, 'failed');
  assert.match(check.error, /Test AI refused/);

  const plain = await anon.post('/api/pickup', { ...fields, companyName: 'Test AI No Photo Co', notes: '' });
  assert.equal(plain.status, 201, plain.data.error);
  await wait(500);
  const { rows } = await pool.query("SELECT * FROM ai_checks WHERE request_type = 'pickup' AND request_id = $1", [plain.data.id]);
  assert.equal(rows.length, 0);
});
