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

// A stand-in for the AI API (lib/ai-check.js), so the AI photo check runs
// without calling the real service. It answers from what it was sent:
// "Not sure" requests get a suggestion, copper requests a mismatch, notes
// containing FAIL-AI an error. It insists on the settings the site must send.
const AI_PORT = Number(PORT) + 2;
const aiMock = require('http').createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', () => {
    res.setHeader('Content-Type', 'application/json');
    let body = {};
    try { body = JSON.parse(raw); } catch (err) { /* ignore */ }
    const content = (body.messages && body.messages[0] && body.messages[0].content) || [];
    const images = content.filter((b) => b.type === 'image').length;
    const text = content.filter((b) => b.type === 'text').map((b) => b.text).join(' ');
    const formatOk = body.output_config && body.output_config.format && body.output_config.format.type === 'json_schema';
    if (!req.url.startsWith('/v1/messages') || !formatOk || body.fallbacks !== 'default' || !images || text.includes('FAIL-AI')) {
      res.statusCode = 400;
      return res.end(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'Test AI refused this request' } }));
    }
    const notSure = text.includes('ticked "Not sure"');
    const copper = /Scrap types the customer chose:.*Copper/.test(text);
    const result = {
      materials: [{ name: 'Iron (Loha)', confidence: 'high', evidence: 'rusty angles and pipes', share: 'most of it' }],
      matches_customer: notSure ? 'customer_not_sure' : (copper ? 'no' : 'yes'),
      mismatch_note: copper ? 'The photos show iron, not copper.' : '',
      quantity_guess: 'about 300-600 kg',
      summary: `Checked ${images} photo${images === 1 ? '' : 's'}.`,
      check_on_site: ['Look for hidden copper wire'],
      photo_quality: 'good',
    };
    res.end(JSON.stringify({
      id: 'msg_test', type: 'message', role: 'assistant', model: body.model, content: [{ type: 'text', text: JSON.stringify(result) }],
      stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1500 * images, output_tokens: 200 },
    }));
  });
}).listen(AI_PORT);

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
  AI_API_BASE: `http://localhost:${AI_PORT}`,
  ANTHROPIC_API_KEY: 'test-key',
  AI_PHOTO_CHECK: '',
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
    aiMock.close();
  }
  if (code !== 0 && process.env.CI) console.log(`\n--- server log ---\n${serverLog.slice(-4000)}`);
  process.exit(code);
})();
