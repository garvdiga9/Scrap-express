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
  assert.equal((await admin.get('/api/admin/ai-check/callback/1')).status, 404);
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

// A short test video (3 seconds, grey), made with the same video tool.
function makeVideo() {
  const ffmpeg = require('ffmpeg-static');
  const out = require('path').join(require('os').tmpdir(), `se-test-${process.pid}.mp4`);
  require('child_process').execFileSync(ffmpeg, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=gray:s=160x120:d=3',
    '-pix_fmt', 'yuv420p', out]);
  const bytes = require('fs').readFileSync(out);
  require('fs').rmSync(out, { force: true });
  return bytes;
}

test('Full Clearance requests are checked too, with stills from the video', async () => {
  const form = new FormData();
  form.append('data', JSON.stringify({
    name: 'Test AI Clearance', phone: '9811122233', buildingType: 'Office', approxArea: '2,000 sq ft', ...site,
  }));
  form.append('photos', new Blob([await photo()], { type: 'image/jpeg' }), 'office.jpg');
  form.append('videos', new Blob([makeVideo()], { type: 'video/mp4' }), 'walkthrough.mp4');
  const res = await fetch(`${BASE}/api/demolition`, { method: 'POST', body: form });
  const made = await res.json();
  assert.equal(res.status, 201, made.error);
  try {
    let check = null;
    for (let i = 0; i < 80 && !check; i++) {
      const { rows } = await pool.query("SELECT * FROM ai_checks WHERE request_type = 'demolition' AND request_id = $1 AND status <> 'running'", [made.id]);
      [check] = rows;
      if (!check) await wait(100);
    }
    assert.equal(check.status, 'done', check.error);
    assert.equal(check.result.matches_customer, 'not_applicable');
    assert.equal(check.videos_used, 1);
    assert.equal(check.photos_used, 4, '1 photo and 3 stills');
    assert.equal(check.result.summary, 'Checked 4 photos (3 from videos).');

    const admin = await adminLogin();
    const got = await admin.get(`/api/admin/ai-check/demolition/${made.id}`);
    assert.equal(got.status, 200);
    assert.equal(got.data.videos, true);
    const marked = await admin.put(`/api/admin/ai-check/demolition/${made.id}/verdict`, { verdict: 'partly' });
    assert.equal(marked.status, 200, marked.data.error);
  } finally {
    await pool.query("DELETE FROM ai_checks WHERE request_type = 'demolition' AND request_id = $1", [made.id]);
    await pool.query("DELETE FROM request_media WHERE request_type = 'demolition' AND request_id = $1", [made.id]);
    await pool.query('DELETE FROM demolition_requests WHERE id = $1', [made.id]);
  }
});

test('the chat helper answers, collects details into an unfinished request, and saves call backs', async () => {
  const say = async (message, token) => {
    const res = await fetch(`${BASE}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token, message, lang: 'en', page: '/rates',
      }),
    });
    return { status: res.status, data: await res.json() };
  };
  try {
    assert.equal((await say('')).status, 400);
    assert.equal((await say('x'.repeat(1001))).status, 400);

    const first = await say('TEST-CHAT hello, what do you pay for iron?');
    assert.equal(first.status, 200, first.data.error);
    assert.match(first.data.token, /^[a-f0-9]{48}$/);
    assert.equal(first.data.reply, 'Hello from the test helper (1 messages).');
    assert.equal(first.data.booking, undefined);

    const second = await say('TEST-CHAT BOOK 300 kg iron, Test Chat Co, 9811122233', first.data.token);
    assert.equal(second.status, 200, second.data.error);
    assert.equal(second.data.token, first.data.token, 'same conversation');
    const { fields, leadToken } = second.data.booking;
    assert.equal(fields.companyName, 'Test Chat Co');
    assert.deepEqual(fields.scrapTypes, ['Iron & Steel']);
    assert.equal(fields.quantity, '300');
    assert.equal(fields.area, 'Okhla Industrial Area', 'matched to our list');
    assert.match(leadToken, /^[a-f0-9]{48}$/);
    const { rows: [lead] } = await pool.query('SELECT * FROM pickup_leads WHERE token = $1', [leadToken]);
    assert.equal(lead.source, 'chat');
    assert.equal(lead.scrap_type, 'Iron & Steel');
    assert.equal(lead.approx_quantity, '300 kg');

    // Coming back on another page: the conversation and the form link return.
    const back = await (await fetch(`${BASE}/api/chat/${first.data.token}`)).json();
    assert.equal(back.messages.length, 4);
    assert.equal(back.booking.leadToken, leadToken);
    assert.equal((await fetch(`${BASE}/api/chat/${'0'.repeat(48)}`)).status, 404);

    const call = await say('TEST-CHAT CALLME please');
    assert.equal(call.status, 200, call.data.error);
    assert.equal(call.data.callbackSaved, true);
    const { rows: [cb] } = await pool.query("SELECT * FROM callback_requests WHERE name = 'Test Chat Caller'");
    assert.match(cb.query, /From the website chat: Wants copper rates/);

    const clear = await say('TEST-CHAT CLEAR our whole office');
    assert.equal(clear.data.link.href, '/full-clearance');

    const broken = await say('TEST-CHAT FAIL-AI');
    assert.equal(broken.status, 503);
    assert.match(broken.data.error, /isn't working right now/);
    assert.equal(broken.data.token, undefined, 'a chat that never got an answer is not saved');

    // The admin sees the chats; managers can read them, only the owner deletes.
    const admin = await adminLogin();
    const list = await admin.get('/api/admin/chats');
    assert.equal(list.status, 200);
    const mine = list.data.chats.find((c) => c.details.company_name === 'Test Chat Co');
    assert.equal(mine.lead_id, lead.id);
    assert.equal(mine.customer_messages, 2);
    assert.ok(mine.input_tokens > 0);
    assert.equal((await fetch(`${BASE}/api/admin/chats`)).status, 401);
    assert.equal((await admin.del(`/api/admin/chats/${mine.id}`)).status, 200);
  } finally {
    await pool.query("DELETE FROM chat_sessions WHERE messages::text LIKE '%TEST-CHAT%'");
    await pool.query("DELETE FROM callback_requests WHERE name LIKE 'Test Chat%'");
  }
});
