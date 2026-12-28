// Google's login window through our own address. Google shows customers the
// address the login runs on, which is normally <project>.firebaseapp.com.
// Here the site serves Firebase's login files itself at /__/auth/..., so
// FIREBASE_AUTH_DOMAIN can be scrapyug.com and the window says that instead.
// Before changing FIREBASE_AUTH_DOMAIN on the server:
//  1. scrapyug.com is in Firebase > Authentication > Settings > Authorized domains
//  2. https://scrapyug.com/__/auth/handler is an Authorised redirect URI of
//     the web client in Google Cloud Console > Credentials
// Only the fixed files below are served. The visitor's details (the ?... part
// of the address, cookies) are never passed on; the files read them in the
// browser, as they do on firebaseapp.com.
const express = require('express');

const HTML = 'text/html; charset=utf-8';
const JS = 'text/javascript; charset=utf-8';
const FILES = {
  handler: HTML, 'handler.js': JS, 'experiments.js': JS, iframe: HTML, 'iframe.js': JS, links: HTML, 'links.js': JS,
};
const KEEP_MS = 30 * 60 * 1000; // as long as Firebase itself allows

function loginWindow({ projectId, fetchFile = fetch, now = Date.now } = {}) {
  const router = express.Router();
  if (!/^[a-z0-9-]+$/.test(projectId || '')) return router; // login isn't set up
  const source = `https://${projectId}.firebaseapp.com/__/auth/`;
  const kept = new Map(); // name -> { body, at }
  const loading = new Map(); // name -> the download in progress

  async function download(name) {
    const res = await fetchFile(source + name, { signal: AbortSignal.timeout(10000), redirect: 'error' });
    if (!res.ok) throw new Error(`Firebase answered ${res.status}`);
    const body = Buffer.from(await res.arrayBuffer());
    kept.set(name, { body, at: now() });
    return body;
  }

  async function read(name) {
    const saved = kept.get(name);
    if (saved && now() - saved.at < KEEP_MS) return saved.body;
    if (!loading.has(name)) loading.set(name, download(name).finally(() => loading.delete(name)));
    try {
      return await loading.get(name);
    } catch (err) {
      console.error(`Login window file ${name}: ${err.message}`);
      if (saved) return saved.body; // better a slightly old copy than no login
      throw err;
    }
  }

  router.get('/__/auth/:name', async (req, res, next) => {
    const { name } = req.params;
    if (!Object.hasOwn(FILES, name)) return next();
    try {
      const body = await read(name);
      // These are Google's own pages, so the site's content policy (which is
      // written for our pages) isn't applied; other sites still can't frame them.
      res.set({
        'Content-Type': FILES[name],
        'Cache-Control': 'public, max-age=1800',
        'Content-Security-Policy': "frame-ancestors 'self'",
        'X-Robots-Tag': 'noindex',
      });
      return res.send(body);
    } catch (err) {
      return res.status(502).type('text/plain').send('Login is not available right now. Please try again in a minute.');
    }
  });
  return router;
}

module.exports = { loginWindow };
