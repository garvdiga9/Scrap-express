// Hosting differences: visitor addresses with a port (some hosts' front ends)
// are read as plain addresses, so per-visitor limits keep working.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { normaliseForwardedFor } = require('../lib/client-ip');

test('visitor addresses lose the port the host adds', () => {
  assert.equal(normaliseForwardedFor('203.0.113.5:51234'), '203.0.113.5');
  assert.equal(normaliseForwardedFor('203.0.113.5'), '203.0.113.5');
  assert.equal(normaliseForwardedFor('[2001:db8::1]:443'), '2001:db8::1');
  assert.equal(normaliseForwardedFor('2001:db8::1'), '2001:db8::1');
  assert.equal(normaliseForwardedFor('198.51.100.7:1111, 10.0.0.4:2222'), '198.51.100.7, 10.0.0.4');
});

// Database encryption on AWS: DB_SSL_CA_FILE turns on verified TLS; without
// it (Render, local) nothing changes.
test('database TLS comes from DB_SSL_CA_FILE only when it is set', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { sslFromEnv } = require('../db/ssl');
  assert.equal(sslFromEnv({}), undefined);
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ca-')), 'ca.pem');
  fs.writeFileSync(file, 'TEST CA');
  assert.deepEqual(sslFromEnv({ DB_SSL_CA_FILE: file }), { ca: 'TEST CA', rejectUnauthorized: true });
});
