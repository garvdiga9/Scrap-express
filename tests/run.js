// npm test: prepares the database, starts the site on a spare port, runs
// every tests/*.test.js against it one file at a time, then stops the site.
// Uses DATABASE_URL (from .env locally, from the workflow on GitHub).
// Never point it at the live database: the tests create and delete data.
require('dotenv').config();
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PORT = process.env.TEST_PORT || '3999';
const BASE = `http://localhost:${PORT}`;

if (/render\.com|onrender|rds\.amazonaws\.com/.test(process.env.DATABASE_URL || '')) {
  console.error('Refusing to run: DATABASE_URL points at the live host (Render or AWS). Tests must use a local or test database.');
  process.exit(1);
}

// A stand-in for Meta's WhatsApp API, so automatic messages are sent (and
// logged) during the tests without reaching anyone. Numbers ending 0000000
// are refused, like a number that isn't on WhatsApp.
const WA_PORT = Number(PORT) + 1;
let waCount = 0;
const waMock = require('http').createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', () => {
    let to = '';
    try { to = JSON.parse(raw).to || ''; } catch (err) { /* ignore */ }
    res.setHeader('Content-Type', 'application/json');
    if (to.endsWith('0000000')) {
      res.statusCode = 400;
      return res.end(JSON.stringify({ error: { message: 'Recipient phone number not in allowed list' } }));
    }
    waCount += 1;
    res.end(JSON.stringify({ messages: [{ id: `wamid.test-${Date.now()}-${waCount}` }] }));
  });
}).listen(WA_PORT);

const env = {
  ...process.env,
  PORT,
  NODE_ENV: 'test',
  UPLOAD_DIR: process.env.UPLOAD_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'se-test-uploads-')),
  TEST_BASE_URL: BASE,
  WHATSAPP_API_BASE: `http://localhost:${WA_PORT}`,
  WHATSAPP_TOKEN: 'test-token',
  WHATSAPP_PHONE_NUMBER_ID: '100000000000000',
  WHATSAPP_PICKUP_TEMPLATE: 'test_updates',
  WHATSAPP_RATES_TEMPLATE: '',
  WHATSAPP_NEWS_TEMPLATE: '',
  WHATSAPP_VERIFY_TOKEN: 'test-verify-token',
  WHATSAPP_APP_SECRET: 'test-app-secret',
  // Email "sends" into memory (lib/mailer.js), never to Gmail.
  SMTP_HOST: 'test',
  SMTP_USER: 'website@example.com',
  SMTP_PASS: 'test',
};

for (const step of ['db/migrate.js', 'db/seed.js']) {
  const r = spawnSync(process.execPath, [step], { cwd: ROOT, env, stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status || 1);
}

const server = spawn(process.execPath, ['server.js'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
let serverLog = '';
server.stdout.on('data', (d) => { serverLog += d; });
server.stderr.on('data', (d) => { serverLog += d; });

async function waitForServer() {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`${BASE}/`);
      if (res.ok) return;
    } catch (err) { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`The site did not start on ${BASE}.\n${serverLog}`);
}

(async () => {
  let code = 1;
  try {
    await waitForServer();
    const files = fs.readdirSync(__dirname).filter((f) => f.endsWith('.test.js')).sort().map((f) => path.join('tests', f));
    // Not spawnSync: this process must stay free to answer as the stand-in
    // WhatsApp API while the tests run.
    code = await new Promise((resolve) => {
      spawn(process.execPath, ['--test', '--test-concurrency=1', ...files], { cwd: ROOT, env, stdio: 'inherit' })
        .on('exit', (status) => resolve(status));
    });
  } catch (err) {
    console.error(err.message);
  } finally {
    server.kill();
    waMock.close();
  }
  if (code !== 0 && process.env.CI) console.log(`\n--- server log ---\n${serverLog.slice(-4000)}`);
  process.exit(code);
})();
