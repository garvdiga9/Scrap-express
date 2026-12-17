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

// A stand-in for the AI API (lib/ai.js), so the AI photo check and the chat
// helper run without calling the real service. It answers from what it was
// sent. Photo check: "Not sure" requests get a suggestion, copper requests a
// mismatch, Full Clearance "not_applicable", notes containing FAIL-AI an
// error. Chat: BOOK gives booking details, CALLME a call back, CLEAR a Full
// Clearance, FAIL-AI an error, anything else a plain answer. It insists on
// the settings the site must send.
const chatDetails = (more = {}) => ({
  company_name: '', contact_name: '', phone: '', email: '', not_sure: false, not_sure_text: '', items: [],
  building: '', street: '', landmark: '', pincode: '', city: '', state: '', area: '', business_type: '', scrap_location: '', notes: '', ...more,
});
function chatAnswer(body) {
  const last = String(body.messages[body.messages.length - 1].content);
  const cached = Array.isArray(body.system) && body.system[0].cache_control && body.system[0].cache_control.type === 'ephemeral';
  if (!cached || body.output_config.effort !== 'low' || last.includes('FAIL-AI')) return null;
  if (last.includes('BOOK')) {
    return {
      reply: 'Thanks! Tap the button below to open the booking form.',
      next_step: 'ready_to_book',
      callback_topic: '',
      details: chatDetails({
        company_name: 'Test Chat Co', contact_name: 'Test Chat Person', phone: '98111 22233',
        items: [{ type: 'Iron & Steel', other_text: '', quantity: '300', unit: 'kg' }],
        street: 'Okhla Phase 2', area: 'okhla industrial area', pincode: '110020',
      }),
    };
  }
  if (last.includes('CALLME')) {
    return {
      reply: 'We will call you back.', next_step: 'wants_callback', callback_topic: 'Wants copper rates',
      details: chatDetails({ company_name: 'Test Chat Call Co', contact_name: 'Test Chat Caller', phone: '9811122233' }),
    };
  }
  if (last.includes('CLEAR')) {
    return {
      reply: 'Please use the Full Clearance form.', next_step: 'full_clearance', callback_topic: '', details: chatDetails(),
    };
  }
  return {
    reply: `Hello from the test helper (${body.messages.length} messages).`, next_step: 'chatting', callback_topic: '', details: chatDetails(),
  };
}
const AI_PORT = Number(PORT) + 2;
const aiMock = require('http').createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', () => {
    res.setHeader('Content-Type', 'application/json');
    let body = {};
    try { body = JSON.parse(raw); } catch (err) { /* ignore */ }
    const refuse = () => {
      res.statusCode = 400;
      return res.end(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'Test AI refused this request' } }));
    };
    const answer = (result, inputTokens) => res.end(JSON.stringify({
      id: 'msg_test', type: 'message', role: 'assistant', model: body.model, content: [{ type: 'text', text: JSON.stringify(result) }],
      stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: inputTokens, output_tokens: 200 },
    }));
    const formatOk = body.output_config && body.output_config.format && body.output_config.format.type === 'json_schema';
    if (!req.url.startsWith('/v1/messages') || !formatOk || body.fallbacks !== 'default' || !Array.isArray(body.messages)) return refuse();
    if (Array.isArray(body.system)) {
      const reply = chatAnswer(body);
      return reply ? answer(reply, 3000) : refuse();
    }
    const content = (body.messages[0] && body.messages[0].content) || [];
    const images = content.filter((b) => b.type === 'image').length;
    const text = content.filter((b) => b.type === 'text').map((b) => b.text).join(' ');
    if (!images || text.includes('FAIL-AI')) return refuse();
    const notSure = text.includes('ticked "Not sure"');
    const clearance = text.includes('FULL CLEARANCE');
    const copper = /Scrap types the customer chose:.*Copper/.test(text);
    const stills = (text.match(/Still \d+ from/g) || []).length;
    const result = {
      materials: [{ name: 'Iron (Loha)', confidence: 'high', evidence: 'rusty angles and pipes', share: 'most of it' }],
      matches_customer: clearance ? 'not_applicable' : (notSure ? 'customer_not_sure' : (copper ? 'no' : 'yes')),
      mismatch_note: copper ? 'The photos show iron, not copper.' : '',
      quantity_guess: 'about 300-600 kg',
      summary: `Checked ${images} photo${images === 1 ? '' : 's'}${stills ? ` (${stills} from videos)` : ''}.`,
      check_on_site: ['Look for hidden copper wire'],
      photo_quality: 'good',
    };
    answer(result, 1500 * images);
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
  AI_CHAT: '',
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
