// Security and site checks added on 19 Dec 2026: CSRF protection (lib/csrf.js),
// each page's share picture (lib/og-image.js), the thank-you page, the
// cookie banner, error pages that show nothing private, and that one
// customer can't see another's request.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const {
  BASE, pool, cleanUp, adminLogin, customerLogin, makeRequest,
} = require('./helpers');

after(async () => { await cleanUp(); await pool.end(); });

test('changes sent from another website are refused (CSRF)', async () => {
  const admin = await adminLogin();
  const send = (headers) => fetch(`${BASE}/api/admin/logout`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, ...headers }, body: '{}' });
  assert.equal((await send({ Origin: 'https://evil.example' })).status, 403);
  assert.equal((await send({ Origin: 'null' })).status, 403);
  assert.equal((await send({ 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  // Our own pages, and apps that aren't browsers, still work.
  assert.equal((await send({ Origin: BASE })).status, 200);
});

test('reading pages is never blocked by the CSRF check', async () => {
  const res = await fetch(`${BASE}/rates`, { headers: { Origin: 'https://evil.example', 'Sec-Fetch-Site': 'cross-site' } });
  assert.equal(res.status, 200);
});

test('every public page has its own share picture', async () => {
  const html = await (await fetch(`${BASE}/rates`)).text();
  assert.match(html, /<meta property="og:image" content="[^"]+\/og\/rates\.png">/);
  assert.match(html, /<meta name="twitter:image" content="[^"]+\/og\/rates\.png">/);
  const home = await (await fetch(`${BASE}/`)).text();
  assert.match(home, /\/og\/home\.png/);

  const png = await fetch(`${BASE}/og/rates.png`);
  assert.equal(png.status, 200);
  assert.equal(png.headers.get('content-type'), 'image/png');
  const bytes = Buffer.from(await png.arrayBuffer());
  assert.equal(bytes.readUInt32BE(16), 1200, 'width');
  assert.equal(bytes.readUInt32BE(20), 630, 'height');

  // Pages that don't exist get the standard picture, not a made-up one.
  const other = await fetch(`${BASE}/og/no-such-page.png`, { redirect: 'manual' });
  assert.equal(other.status, 302);
  assert.match(other.headers.get('location'), /\/og\/home\.png$/);
});

test('private pages keep the standard share picture', async () => {
  const html = await (await fetch(`${BASE}/login`)).text();
  assert.match(html, /\/og\/home\.png/);
  assert.doesNotMatch(html, /\/og\/login\.png/);
});

test('the thank-you page after a request', async () => {
  const pickup = await fetch(`${BASE}/thank-you`);
  assert.equal(pickup.status, 200);
  const html = await pickup.text();
  assert.match(html, /Thank you! Your request is received/);
  assert.match(html, /<meta name="robots" content="noindex">/);
  assert.match(await (await fetch(`${BASE}/thank-you?for=clearance`)).text(), /visit the site/);
});

test('error pages show no file paths, code or database details', async () => {
  const res = await fetch(`${BASE}/areas/${'x'.repeat(300)}`);
  const html = await res.text();
  assert.ok([404, 500].includes(res.status));
  assert.doesNotMatch(html, /node_modules|\S+\.js:\d+:\d+|DATABASE_URL|postgres(ql)?:\/\/|C:\\Users|\/opt\/render|password_hash/);
  const api = await fetch(`${BASE}/api/pickup`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{not json' });
  assert.equal(api.status, 400);
  assert.doesNotMatch(await api.text(), /SyntaxError|node_modules|\.js:\d+/);
  assert.equal(res.headers.get('x-powered-by'), null, 'server software not announced');
});

test("one customer can't see or change another customer's request", async () => {
  const owner = await customerLogin('Test Owner');
  const other = await customerLogin('Test Other');
  const { id } = await makeRequest({ company: 'Test Private Co', customerId: owner.id });
  const mine = await owner.get('/api/customer/requests');
  assert.ok(mine.data.some((r) => r.id === id), 'the owner sees it');
  const theirs = await other.get('/api/customer/requests');
  assert.ok(!theirs.data.some((r) => r.id === id), 'the other customer does not');
  const answer = await other.post(`/api/customer/requests/${id}/quote`, { response: 'accept' });
  assert.notEqual(answer.status, 200);
  const { rows: [r] } = await pool.query('SELECT status FROM pickup_requests WHERE id = $1', [id]);
  assert.equal(r.status, 'quoted', 'still unanswered');
});

test('no years-in-business claim on any page', async () => {
  for (const path of ['/', '/about', '/legal', '/?lang=hi', '/about?lang=hi']) {
    const html = await (await fetch(`${BASE}${path}`)).text();
    assert.doesNotMatch(html, /\b1996\b|foundingDate|\d+\+? years (in|we)/i, path);
  }
});

test('no claims an established company would make', async () => {
  for (const path of ['/', '/about', '/buy-from-us']) {
    const html = await (await fetch(`${BASE}${path}`)).text();
    assert.doesNotMatch(html, /numberOfEmployees|corporate clients trust|Empanelled|Wide network|hundreds of businesses|Experienced prof/i, path);
  }
});

test('"Buy From Us" is in the menus only while a lot is for sale', async () => {
  const admin = await adminLogin();
  const linked = async () => /href="\/buy-from-us"/.test(await (await fetch(`${BASE}/about`)).text());
  const { rows: [{ n }] } = await pool.query("SELECT COUNT(*)::int AS n FROM sale_lots WHERE status <> 'sold'");
  if (!n) assert.equal(await linked(), false, 'no lots, no link');
  const made = await admin.post('/api/admin/lots', { material: 'PET bottles', title: 'Test Lot', quantity: 2, unit: 'tonnes', status: 'available' });
  assert.ok([200, 201].includes(made.status), made.text);
  const { rows: [lot] } = await pool.query("SELECT id FROM sale_lots WHERE title = 'Test Lot' ORDER BY id DESC LIMIT 1");
  try {
    assert.equal(await linked(), true, 'the link comes back by itself');
  } finally {
    await admin.del(`/api/admin/lots/${lot.id}`);
  }
  if (!n) assert.equal(await linked(), false, 'and goes again');
});

test('search results get the name first, a full description and a big enough icon', async () => {
  const html = await (await fetch(`${BASE}/`)).text();
  assert.match(html, /<title>[^:<|]+: Sell Scrap in Delhi NCR/);
  assert.ok(html.match(/<meta name="description" content="([^"]*)"/)[1].length <= 160);
  for (const url of ['/favicon.ico', '/icons/favicon-96.png', '/icons/favicon-192.png']) {
    assert.ok(html.includes(`href="${url}"`), url);
    const res = await fetch(BASE + url);
    assert.equal(res.status, 200, url);
    assert.match(res.headers.get('content-type'), /^image\//, url);
  }
});

test('customers are not promised a GST invoice', async () => {
  const map = await (await fetch(`${BASE}/sitemap.xml`)).text();
  const paths = [...map.matchAll(/<loc>https?:\/\/[^/<]+([^<]*)<\/loc>/g)].map((m) => m[1] || '/');
  const picks = ['/', '/about', '/book-pickup', paths.find((p) => p.startsWith('/areas/')), paths.find((p) => p.startsWith('/rates/'))].filter(Boolean);
  for (const path of picks.flatMap((p) => [p, `${p}?lang=hi`])) {
    const html = await (await fetch(`${BASE}${path}`)).text();
    assert.doesNotMatch(html, /GST (invoice|bill|बिल)/i, path);
  }
});

test('home page numbers show only when the owner turns them on', async () => {
  const admin = await adminLogin();
  const { rows: [before] } = await pool.query("SELECT value FROM app_settings WHERE key = 'site_stats'");
  const numbers = { locationsServed: 7, tonsPerMonth: 0, clientsServed: 12, kgRecycled: 3400 };
  const save = (show) => fetch(`${BASE}/api/admin/stats`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: admin.cookie }, body: JSON.stringify({ ...numbers, show }) });
  const home = async () => (await fetch(`${BASE}/`)).text();
  try {
    assert.equal((await save(false)).status, 200);
    assert.doesNotMatch(await home(), /id="heroStats"|id="impact"/);
    assert.equal((await save(true)).status, 200);
    const shown = await home();
    assert.match(shown, /id="heroStats"/);
    assert.match(shown, /id="impact"/);
    assert.doesNotMatch(shown, /Tonnes Recycled \/ Month/, 'a 0 is left out');
  } finally {
    if (before) await pool.query("UPDATE app_settings SET value = $1 WHERE key = 'site_stats'", [before.value]);
    else await pool.query("DELETE FROM app_settings WHERE key = 'site_stats'");
  }
});
