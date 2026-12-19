// Cross-site request forgery (CSRF) protection. A page on another website
// must not be able to make a visitor's browser change something here while
// they are logged in (accept a quote, change a rate, delete a request...).
//
// Every request that changes something (POST, PUT, PATCH, DELETE) must come
// from our own pages. Browsers say where a request came from in the Origin
// header, and in Sec-Fetch-Site; a request from another site is refused.
// Requests with neither header (apps and tools that aren't browsers) are let
// through: they don't carry a visitor's login cookie unless they own it.
// The login cookie is also SameSite=Lax, a second layer of the same protection.
//
// Not checked: Meta's WhatsApp webhook (signed by Meta, lib/whatsapp.js) and
// the browser's own security reports.
const { SITE_HOST } = require('./site-url');

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const EXEMPT = /^\/api\/(whatsapp\/webhook|csp-report)(\/|$)/;

function hostOf(origin) {
  try { return new URL(origin).host; } catch (err) { return null; }
}

function sameOrigin(req, res, next) {
  if (SAFE_METHODS.has(req.method) || EXEMPT.test(req.path)) return next();
  const origin = req.get('origin');
  const site = req.get('sec-fetch-site');
  const ownHosts = new Set([req.get('host'), SITE_HOST]);
  const fromOtherSite = origin
    ? (origin === 'null' || !ownHosts.has(hostOf(origin)))
    : site === 'cross-site';
  if (!fromOtherSite) return next();
  console.warn(`SECURITY: cross-site ${req.method} ${req.originalUrl} refused (origin ${origin || '-'}, ${site || '-'}) from ${req.ip}`);
  return res.status(403).json({ error: 'This request came from another website, so it was refused. Please use our own page.' });
}

module.exports = { sameOrigin };
