// The picture WhatsApp, Facebook, LinkedIn and X show when a page is shared.
// Each page gets its own: the page's headline on our green background, with
// the business name and web address, 1200 × 630 px (the size they all use).
// Made on first request with sharp and kept in memory for an hour (rate
// pages show today's price, which changes).
const sharp = require('sharp');
const { BRAND } = require('./brand');
const { SITE_HOST } = require('./site-url');

const WIDTH = 1200;
const HEIGHT = 630;
const KEEP_MS = 60 * 60 * 1000;
const cache = new Map(); // key -> { at, png }

const escapeXml = (s) => String(s).replace(/[<>&"']/g, (c) => ({
  '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;',
}[c]));

// Page path -> image name: "/" -> "home", "/rates/copper" -> "rates--copper".
const keyFor = (pagePath) => (pagePath === '/' ? 'home' : pagePath.replace(/^\/+|\/+$/g, '').replace(/\//g, '--'));
const pathFor = (key) => (key === 'home' ? '/' : `/${key.replace(/--/g, '/')}`);

// A page title without the business name at the start or end ("... | Scrap Express").
const headline = (title) => String(title).replace(/^Scrap Express:\s*/i, '').replace(/\s*[|-]\s*Scrap Express\s*$/i, '').replace(/\s+\|\s+/g, ' · ').trim();

// Splits the headline into lines of about `perLine` characters.
function wrap(text, perLine, maxLines) {
  const lines = [];
  let line = '';
  String(text).split(/\s+/).forEach((word) => {
    if ((`${line} ${word}`).trim().length > perLine && line) {
      lines.push(line);
      line = word;
    } else {
      line = `${line} ${word}`.trim();
    }
  });
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    lines.length = maxLines;
    lines[maxLines - 1] = `${lines[maxLines - 1].replace(/[\s,.:;]+$/, '')}…`;
  }
  return lines;
}

function svg(title) {
  const big = title.length <= 40;
  const size = big ? 68 : 56;
  const lines = wrap(title, big ? 26 : 32, 4);
  const top = 300 - ((lines.length - 1) * size * 1.18) / 2;
  const text = lines.map((l, i) => `<text x="80" y="${Math.round(top + i * size * 1.18)}" font-size="${size}" font-weight="700" fill="#ffffff">${escapeXml(l)}</text>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#15803d"/><stop offset="1" stop-color="#0f5132"/></linearGradient></defs>
  <rect width="${WIDTH}" height="${HEIGHT}" fill="url(#g)"/>
  <circle cx="1080" cy="110" r="190" fill="#ffffff" fill-opacity="0.06"/>
  <circle cx="1130" cy="560" r="140" fill="#ffffff" fill-opacity="0.05"/>
  <g font-family="Poppins, Inter, 'DejaVu Sans', Arial, sans-serif">
    <rect x="80" y="70" width="64" height="64" rx="16" fill="#ffffff"/>
    <text x="112" y="114" font-size="30" font-weight="800" fill="#15803d" text-anchor="middle">${escapeXml(BRAND.name.slice(0, 1))}</text>
    <text x="164" y="114" font-size="38" font-weight="700" fill="#ffffff">${escapeXml(BRAND.name)}</text>
    ${text}
    <rect x="80" y="520" width="${WIDTH - 160}" height="2" fill="#ffffff" fill-opacity="0.25"/>
    <text x="80" y="570" font-size="28" fill="#ffffff" fill-opacity="0.85">Bulk scrap buyers in Delhi NCR</text>
    <text x="${WIDTH - 80}" y="570" font-size="28" font-weight="600" fill="#ffffff" text-anchor="end">${escapeXml(SITE_HOST)}</text>
  </g>
</svg>`;
}

// The PNG for a headline (kept for an hour).
async function render(key, title) {
  const hit = cache.get(key);
  if (hit && hit.at > Date.now() - KEEP_MS) return hit.png;
  const png = await sharp(Buffer.from(svg(title))).png({ compressionLevel: 9 }).toBuffer();
  if (cache.size > 500) cache.clear();
  cache.set(key, { at: Date.now(), png });
  return png;
}

// Route: GET /og/<key>.png. `titleFor(path)` gives the page's title, or null
// for a page that doesn't exist (then 404), so only real pages get pictures.
function route(titleFor) {
  return async (req, res, next) => {
    const key = String(req.params.key || '');
    if (!/^[a-z0-9-]{1,120}$/.test(key)) return next();
    try {
      const title = await titleFor(pathFor(key));
      if (!title) return next();
      const png = await render(key, headline(title));
      res.type('png').set('Cache-Control', 'public, max-age=3600').send(png);
    } catch (err) {
      next(err);
    }
  };
}

module.exports = { route, keyFor, headline, svg, WIDTH, HEIGHT };
