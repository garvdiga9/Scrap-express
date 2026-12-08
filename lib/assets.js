// Faster repeat visits: pages link their stylesheets and scripts with a short
// fingerprint of the file ("/css/style.css?v=3f9a1c2b"). Browsers keep those
// for a year without asking again; when a file changes, its fingerprint
// changes, so the new version is fetched straight away.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const YEAR = 'public, max-age=31536000, immutable';
const LINK = /(\s(?:src|href)=")(\/(?:css|js)\/[^"?#]+\.(?:css|js))(")/g;

// Fingerprints, worked out once per file (again when the file changes, so it
// also stays right while developing).
const known = new Map();
function fingerprint(urlPath) {
  const file = path.join(PUBLIC_DIR, path.normalize(urlPath));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) return null;
  let stat;
  try { stat = fs.statSync(file); } catch { return null; }
  const seen = known.get(file);
  if (seen && seen.mtimeMs === stat.mtimeMs && seen.size === stat.size) return seen.hash;
  const hash = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex').slice(0, 10);
  known.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, hash });
  return hash;
}

// Adds the fingerprint to every local stylesheet and script link in a page.
function versionHtml(html) {
  return html.replace(LINK, (all, before, url, after) => {
    const hash = fingerprint(url);
    return hash ? `${before}${url}?v=${hash}${after}` : all;
  });
}

const isHtml = (res) => /^text\/html/.test(String(res.get('Content-Type') || ''));

// Middleware: fingerprints the links in every HTML page sent with res.send
// (the rendered pages, and the app pages below).
function middleware(req, res, next) {
  const send = res.send.bind(res);
  res.send = (body) => send(typeof body === 'string' && (isHtml(res) || /^\s*<!doctype html/i.test(body)) ? versionHtml(body) : body);
  next();
}

// The app pages in public/ (admin, staff, offline), read with their links
// fingerprinted. Checked each visit (a quick "not changed" reply), so a new
// version shows straight after an update.
function appPage(name) {
  const file = path.join(PUBLIC_DIR, name);
  return (req, res, next) => {
    fs.readFile(file, 'utf8', (err, html) => {
      if (err) return next();
      res.type('html').set('Cache-Control', 'no-cache').send(html);
    });
  };
}

// For express.static: fingerprinted files are kept for a year.
function staticHeaders(res) {
  if (res.req && res.req.query && res.req.query.v) res.set('Cache-Control', YEAR);
}

module.exports = { versionHtml, fingerprint, middleware, appPage, staticHeaders, YEAR };
