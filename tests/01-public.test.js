// Public pages, Hindi, and the booking form's checks.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const {
  BASE, client, pool, cleanUp,
} = require('./helpers');
const { MIN_PICKUP_KG, PICKUP_FREQUENCIES, RULES_VERSION } = require('../data/business');

after(async () => { await cleanUp(); await pool.end(); });

const PAGES = ['/', '/about', '/rates', '/what-we-buy', '/book-pickup', '/full-clearance', '/areas', '/buy-from-us', '/rules', '/privacy', '/delete-account', '/login', '/terms', '/legal', '/recycling-partners', '/grievance', '/grievance/status'];

test('every public page opens, in English and Hindi', async () => {
  for (const p of PAGES) {
    const en = await fetch(BASE + p);
    assert.equal(en.status, 200, p);
    const hi = await (await fetch(`${BASE}${p}?lang=hi`)).text();
    assert.ok(hi.includes('lang="hi-IN"'), `${p} in Hindi`);
  }
  assert.equal((await fetch(`${BASE}/no-such-page`)).status, 404);
  assert.equal((await fetch(`${BASE}/admin.html`)).status, 200);
  assert.equal((await fetch(`${BASE}/staff.html`)).status, 200);
});

test('Hindi pages have no English sentences left', async () => {
  // Brand, contact details, units and dates may stay in English.
  const OK = /^(Scrap|Express|Scrap Express|Dilli|ScrapDilli|scrapexpress@gmail\.com|WhatsApp|GSTIN|OpenStreetMap|&copy;|&times;|हिंदी|English|kg|\/kg|CPU|UPS|AC PCB|GST|you@company\.com|you@example\.com|98765 43210|\+91 98188 26333|07ABCDE1234F1Z5|Shri Ram Honda|Kirloskar|Sudhir|Mahindra)$/;
  const left = [];
  for (const p of ['/', '/about', '/rates', '/what-we-buy', '/book-pickup', '/full-clearance', '/areas', '/buy-from-us', '/rules', '/privacy', '/terms', '/legal', '/recycling-partners', '/grievance', '/grievance/status']) {
    let html = await (await fetch(`${BASE}${p}?lang=hi`)).text();
    html = html.replace(/<(script|style|textarea)\b[\s\S]*?<\/\1>/gi, '');
    for (const m of html.matchAll(/>([^<>]+)</g)) {
      const s = m[1].replace(/\s+/g, ' ').trim();
      if (!/[A-Za-z]{3}/.test(s) || /[ऀ-ॿ]/.test(s) || OK.test(s)) continue;
      if (/^\d{1,2} [A-Z][a-z]{2} \d{4}/.test(s)) continue; // a date
      if (/^[a-z0-9.-]+\.(com|in|app)$/.test(s)) continue; // a web address
      left.push(`${p}: ${s}`);
    }
  }
  assert.deepEqual(left, []);
});

test('the rates page explains what decides the final rate', async () => {
  const html = await (await fetch(`${BASE}/rates`)).text();
  assert.ok(html.includes('What decides your final rate'));
  assert.ok(html.includes('split AC fixed high on a wall'));
});

test('all iron and all aluminium are one rate each, saying what they cover', async () => {
  const html = await (await fetch(`${BASE}/rates`)).text();
  assert.ok(html.includes('Iron (Loha)'));
  assert.ok(html.includes('anything else made of iron'));
  assert.ok(html.includes('anything else made of aluminium'));
  assert.ok(!html.includes('Aluminium Section'), 'the separate aluminium rates are gone');
});

test('the 17 field rates are shown per kg, and old rate pages forward', async () => {
  const list = await (await fetch(`${BASE}/api/rates`)).json();
  const rows = Array.isArray(list) ? list : list.rates;
  const price = Object.fromEntries(rows.map((r) => [r.name, r.price]));
  assert.deepEqual(price, {
    'Newspaper (Bundle)': 26, 'Paper (Raddi)': 22, 'Cartons / Crafts (Gatta)': 14, Plastic: 15,
    'Iron (Loha)': 35, Steel: 55, 'Copper (Tamba)': 1150, 'Brass (Peetal)': 740, 'Aluminium / Silver': 250,
    'Copper Wire (Dori / Fitting)': 600, 'Net Wire': 450, 'AC Wire': 330, 'Silver Wire': 45,
    'Inverter Battery (PP / White)': 131, 'Small Battery': 115, 'Glass Bottles': 7, 'Glass Items (Sheesha)': 5,
  });
  assert.ok(rows.every((r) => r.unit === 'kg' && r.slug));
  const battery = rows.find((r) => r.name.startsWith('Inverter'));
  assert.equal(battery.trend.direction, 'flat', 'the old price per piece is not compared with the price per kg');
});

test('the 30-day change skips prices from before the restart, and counts later ones', async () => {
  const { rows: [rate] } = await pool.query("INSERT INTO scrap_categories (name, unit, price, icon, category, slug) VALUES ('Test Trend Rate', 'kg', 100, 'metal', 'other', 'test-trend-rate') RETURNING id");
  const label = async () => (await (await fetch(`${BASE}/rates/test-trend-rate`)).text()).match(/rate-chart-change">([^<]*)/)[1];
  try {
    await pool.query("INSERT INTO rate_history (category_id, price, recorded_at, before_restart) VALUES ($1, 20, NOW() - INTERVAL '10 days', TRUE)", [rate.id]);
    assert.match(await label(), /No change/);
    await pool.query("UPDATE rate_history SET recorded_at = NOW() - INTERVAL '5 days' WHERE category_id = $1 AND NOT before_restart", [rate.id]);
    await pool.query('UPDATE scrap_categories SET price = 110 WHERE id = $1', [rate.id]);
    assert.match(await label(), /₹10 \(10%\)/);
  } finally {
    await pool.query('DELETE FROM scrap_categories WHERE id = $1', [rate.id]);
  }
});

test('a joined rate\'s old page forwards to the rate that took it over', async () => {
  const { rows: [iron] } = await pool.query("SELECT id, slug FROM scrap_categories WHERE name = 'Iron (Loha)'");
  await pool.query("INSERT INTO rate_slug_redirects (old_slug, category_id) VALUES ('test-old-iron-rate', $1) ON CONFLICT (old_slug) DO NOTHING", [iron.id]);
  try {
    const res = await fetch(`${BASE}/rates/test-old-iron-rate`, { redirect: 'manual' });
    assert.equal(res.status, 301);
    assert.equal(new URL(res.headers.get('location'), BASE).pathname, `/rates/${iron.slug}`);
    assert.equal((await fetch(`${BASE}/rates/no-such-rate`)).status, 404);
  } finally {
    await pool.query("DELETE FROM rate_slug_redirects WHERE old_slug = 'test-old-iron-rate'");
  }
});

test('admin and staff data need a sign-in', async () => {
  const anon = client();
  for (const url of ['/api/admin/requests', '/api/admin/todo', '/api/admin/team', '/api/admin/activity', '/api/admin/staff']) {
    assert.equal((await anon.get(url)).status, 401, url);
  }
  assert.equal((await anon.get('/api/staff/pickups')).status, 401);
  assert.equal((await anon.get('/api/customer/me')).status, 401);
});

test(`booking: minimum ${MIN_PICKUP_KG} kg, real phone numbers, known places`, async () => {
  const anon = client();
  const step1 = {
    companyName: 'Test Booking Co', phone: '9811122233', scrapTypes: ['Paper & Cardboard'], quantity: String(MIN_PICKUP_KG + 10), quantityUnit: 'kg',
  };
  assert.equal((await anon.post('/api/pickup/lead', { ...step1, quantity: String(MIN_PICKUP_KG - 10) })).status, 400);
  assert.equal((await anon.post('/api/pickup/lead', { ...step1, phone: '12' })).status, 400);
  const lead = await anon.post('/api/pickup/lead', step1);
  assert.equal(lead.status, 201);
  assert.ok(lead.data.leadToken);

  const full = {
    ...step1, leadToken: lead.data.leadToken, name: 'Test Person', businessType: 'Warehouse', pickupFrequency: PICKUP_FREQUENCIES[0],
    building: 'Plot 1', street: 'Okhla Phase 2', pincode: '110020', city: 'South Delhi', state: 'Delhi', area: 'Okhla Industrial Area', acceptTerms: 'on', declareOwnership: 'on',
  };
  assert.equal((await anon.post('/api/pickup', { ...full, acceptTerms: '' })).status, 400, 'rules must be accepted');
  assert.equal((await anon.post('/api/pickup', { ...full, declareOwnership: '' })).status, 400, 'seller must declare ownership and 18+');
  assert.equal((await anon.post('/api/pickup', { ...full, scrapLocation: 'On the moon' })).status, 400);
  const pickup = await anon.post('/api/pickup', { ...full, scrapLocation: 'Upper floor, stairs only', needsDismantling: 'yes' });
  assert.equal(pickup.status, 201, pickup.data.error);
  const { rows: [decl] } = await pool.query('SELECT ownership_declared_at IS NOT NULL AS declared, marketing_opt_in, terms_version FROM pickup_requests WHERE id = $1', [pickup.data.id]);
  assert.deepEqual(decl, { declared: true, marketing_opt_in: false, terms_version: RULES_VERSION }, 'declaration saved, marketing never assumed');
  const { rows: [p] } = await pool.query('SELECT delivery_mode, office_handled, scrap_location, needs_dismantling FROM pickup_requests WHERE id = $1', [pickup.data.id]);
  assert.deepEqual(p, {
    delivery_mode: 'pickup', office_handled: false, scrap_location: 'Upper floor, stairs only', needs_dismantling: true,
  });
  const lead2 = await pool.query('SELECT completed_at IS NOT NULL AS done FROM pickup_leads WHERE token = $1', [lead.data.leadToken]);
  assert.equal(lead2.rows[0].done, true, 'step 1 lead is closed by step 2');

  const drop = await anon.post('/api/pickup', { ...full, leadToken: '', deliveryMode: 'self', scrapLocation: 'Basement', needsDismantling: 'yes' });
  assert.equal(drop.status, 201);
  const { rows: [d] } = await pool.query('SELECT delivery_mode, office_handled, scrap_location, needs_dismantling FROM pickup_requests WHERE id = $1', [drop.data.id]);
  assert.deepEqual(d, {
    delivery_mode: 'self', office_handled: true, scrap_location: null, needs_dismantling: false,
  });
});
