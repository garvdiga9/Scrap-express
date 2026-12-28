// Google's login window through our own address (lib/login-window.js).
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const { loginWindow } = require('../lib/login-window');
const { securityHeaders } = require('../lib/security-headers');
const { BASE, pool, cleanUp } = require('./helpers');

const servers = [];
after(async () => { servers.forEach((s) => s.close()); await cleanUp(); await pool.end(); });

// A small site with the login window on it and a stand-in for Firebase.
async function site(options) {
  const app = express();
  app.use(securityHeaders());
  app.use(loginWindow(options));
  app.use((req, res) => res.status(404).send('not ours'));
  const server = http.createServer(app);
  servers.push(server);
  await new Promise((resolve) => { server.listen(0, resolve); });
  return `http://localhost:${server.address().port}`;
}

test('login files are served unchanged, and nothing private is passed on', async () => {
  const asked = [];
  const base = await site({
    projectId: 'demo-project',
    fetchFile: async (url, opts) => { asked.push({ url, headers: opts.headers }); return new Response(`file ${url} Scrap Express`); },
  });
  const res = await fetch(`${base}/__/auth/handler?code=secret&state=abc`, { headers: { Cookie: 'connect.sid=private' } });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/html/);
  assert.equal(res.headers.get('content-security-policy'), "frame-ancestors 'self'");
  assert.equal(res.headers.get('x-frame-options'), 'SAMEORIGIN');
  assert.equal(await res.text(), 'file https://demo-project.firebaseapp.com/__/auth/handler Scrap Express');
  assert.deepEqual(asked, [{ url: 'https://demo-project.firebaseapp.com/__/auth/handler', headers: undefined }]);
  assert.match((await fetch(`${base}/__/auth/handler.js`)).headers.get('content-type'), /text\/javascript/);
  // The second visit uses the kept copy.
  await fetch(`${base}/__/auth/handler`);
  assert.equal(asked.length, 2);
});

test('only the known login files are served', async () => {
  let asked = 0;
  const base = await site({ projectId: 'demo-project', fetchFile: async () => { asked += 1; return new Response('x'); } });
  for (const path of ['/__/auth/other', '/__/auth/constructor', '/__/auth/..%2f..%2fsecret', '/__/firebase/init.json']) {
    assert.equal((await fetch(base + path)).status, 404, path);
  }
  assert.equal(asked, 0);
});

test('if Firebase is down, the kept copy is used; with none, a clear message', async () => {
  let clock = 0;
  let down = false;
  const base = await site({
    projectId: 'demo-project',
    now: () => clock,
    fetchFile: async () => { if (down) throw new Error('down'); return new Response('kept copy'); },
  });
  await fetch(`${base}/__/auth/handler`);
  down = true;
  clock = 60 * 60 * 1000;
  assert.equal(await (await fetch(`${base}/__/auth/handler`)).text(), 'kept copy');
  const res = await fetch(`${base}/__/auth/iframe`);
  assert.equal(res.status, 502);
  assert.match(await res.text(), /try again/);
});

test('without a Firebase project the login window is off', async () => {
  const base = await site({ projectId: '' });
  assert.equal((await fetch(`${base}/__/auth/handler`)).status, 404);
});

test('the offline worker leaves the login window alone', async () => {
  const sw = await (await fetch(`${BASE}/sw.js`)).text();
  assert.match(sw, /pathname\.startsWith\('\/__\/'\)\) return;/);
});
