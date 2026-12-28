// The Play Store pictures (store-assets/): phone screenshots taken from a
// running copy of the site with Chrome's phone emulation, and the feature
// graphic, drawn with the site's current name (lib/brand.js, BRAND_NAME).
// Run it again after a rename or a new look.
//   node scripts/store-screenshots.js [site address] [output folder]
// Defaults: http://localhost:3000 and store-assets/. Needs Google Chrome.
// Screenshots are 1080 × 1920 (a 412 × 732 phone screen at 2.625×); the
// feature graphic is 1024 × 500.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const BASE = (process.argv[2] || 'http://localhost:3000').replace(/\/$/, '');
const OUT = path.resolve(process.argv[3] || path.join(__dirname, '..', 'store-assets'));
const CHROME = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
].find((p) => p && fs.existsSync(p));
// [file name, page, what to scroll to the top of the screen (optional)]
const PAGES = [
  ['screenshot-1-home', '/'],
  ['screenshot-2-rates', '/rates', '#rateFilter'],
  ['screenshot-3-request', '/book-pickup', '.form-card, form'],
  ['screenshot-4-what-we-buy', '/what-we-buy', '.buy-grid'],
];
const PORT = 9333;
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
const { BRAND } = require('../lib/brand');

// The feature graphic: icon, name and what we do.
function featureHtml() {
  const words = BRAND.name.split(' ');
  const at = BRAND.name.search(/(?<=[a-z])[A-Z][a-z]*$/);
  const [first, last] = words.length > 1 ? [words.slice(0, -1).join(' ') + ' ', words[words.length - 1]] : at > 0 ? [BRAND.name.slice(0, at), BRAND.name.slice(at)] : [BRAND.name, ''];
  const esc = (t) => t.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  return `<!DOCTYPE html><html><head><style>
    body { margin: 0; width: 1024px; height: 500px; overflow: hidden; font-family: 'Segoe UI', Arial, sans-serif; color: #fff;
      background: radial-gradient(circle at 88% 20%, rgba(34,197,94,.35), transparent 40%), radial-gradient(circle at 5% 95%, rgba(245,158,11,.25), transparent 35%), linear-gradient(120deg, #0b1220, #11261c); }
    .wrap { display: flex; align-items: center; gap: 48px; height: 100%; padding: 0 70px; box-sizing: border-box; }
    img { width: 200px; height: 200px; border-radius: 44px; box-shadow: 0 18px 50px rgba(0,0,0,.45); flex-shrink: 0; }
    .kicker { color: #4ade80; font-weight: 700; letter-spacing: .08em; font-size: 17px; margin: 0; }
    h1 { margin: 8px 0 10px; font-size: 72px; line-height: 1; font-weight: 800; }
    h1 span { color: #f59e0b; }
    p.line { margin: 0 0 22px; font-size: 25px; line-height: 1.4; color: #cbd5e1; max-width: 560px; }
    .tags { display: flex; gap: 12px; flex-wrap: wrap; }
    .tags b { font-size: 16px; padding: 8px 16px; border-radius: 999px; background: rgba(255,255,255,.1); border: 1px solid rgba(255,255,255,.2); font-weight: 600; }
  </style></head><body><div class="wrap">
    <img src="${BASE}/icons/icon-512.png" alt="">
    <div>
      <p class="kicker">B2B SCRAP BUYERS · DELHI NCR</p>
      <h1>${esc(first)}<span>${esc(last)}</span></h1>
      <p class="line">Bulk scrap pickup for businesses. Get quotes, accept them and track every pickup.</p>
      <div class="tags"><b>Weighbridge Slip</b><b>Rates Updated Daily</b><b>Cash, UPI or Bank</b></div>
    </div>
  </div></body></html>`;
}
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

async function main() {
  if (!CHROME) throw new Error('Chrome not found. Set CHROME_PATH.');
  fs.mkdirSync(OUT, { recursive: true });
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'store-shots-'));
  const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' });
  try {
    let target;
    for (let i = 0; i < 50 && !target; i++) {
      await wait(200);
      target = await fetch(`http://127.0.0.1:${PORT}/json`).then((r) => r.json()).then((list) => list.find((t) => t.type === 'page')).catch(() => null);
    }
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((r) => { ws.onopen = r; });
    let id = 0;
    const pending = new Map();
    const events = [];
    ws.onmessage = (m) => {
      const msg = JSON.parse(m.data);
      if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); } else events.push(msg.method);
    };
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      id += 1;
      pending.set(id, (msg) => (msg.error ? reject(new Error(`${method}: ${msg.error.message}`)) : resolve(msg.result)));
      ws.send(JSON.stringify({ id, method, params }));
    });
    await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: 412, height: 732, deviceScaleFactor: 2.625, mobile: true });
    await send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36' });
    // No animations half-way, and no "install the app" banner (it's the app).
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await send('Page.addScriptToEvaluateOnNewDocument', { source: "try { localStorage.setItem('se-install-dismissed', String(Date.now())); } catch (e) {}" });
    for (const [name, url, scrollTo] of PAGES) {
      await send('Page.navigate', { url: `${BASE}${url}${url.includes('?') ? '&' : '?'}lang=en` });
      await wait(3500);
      if (scrollTo) {
        await send('Runtime.evaluate', {
          expression: `(() => { const el = document.querySelector(${JSON.stringify(scrollTo)}); if (el) window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 76); })()`,
        });
        await wait(800);
      }
      const { data } = await send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(data, 'base64'));
      console.log(`${name}.png`);
    }
    // The feature graphic, on the site's own address so the icon loads.
    await send('Emulation.setDeviceMetricsOverride', { width: 1024, height: 500, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url: `${BASE}/robots.txt` });
    await wait(1000);
    const { frameTree } = await send('Page.getFrameTree');
    await send('Page.setDocumentContent', { frameId: frameTree.frame.id, html: featureHtml() });
    await wait(1500);
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(OUT, 'feature-graphic-1024x500.png'), Buffer.from(data, 'base64'));
    console.log('feature-graphic-1024x500.png');
    // The store icon is the app icon.
    fs.copyFileSync(path.join(__dirname, '..', 'public', 'icons', 'icon-512.png'), path.join(OUT, 'play-icon-512.png'));
    console.log('play-icon-512.png');
    ws.close();
  } finally {
    chrome.kill();
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
