'use strict';
// Runs the cloud function the way Vercel does, against a real PostgreSQL database.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

test('cloud function', { skip: !process.env.TEST_DATABASE_URL_2 }, async (t) => {
  Object.assign(process.env, { DATABASE_URL: process.env.TEST_DATABASE_URL_2, ADMIN_PASSWORD: 'admin-test-pass', WORKER_PASSWORD: 'worker-test-pass' });
  const store = require('../src/store-postgres').createPostgresStore(process.env.DATABASE_URL);
  await store.replaceAll(['CONFIG', 'USER', 'LOGIN', 'FAMILY', 'DIST', 'AUDIT', 'BACKUP', 'USAGE'], []);
  await store.close();
  const main = require('../api/index.js');
  let parsedByHost = false;
  const server = http.createServer(async (req, res) => {
    if (parsedByHost) { let raw = ''; for await (const c of req) raw += c; Object.defineProperty(req, 'body', { get: () => (raw ? JSON.parse(raw) : undefined) }); }
    main(req, res);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const send = async (method, address, body, cookie) => {
    const [path, q] = address.split('?');
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api?route=${encodeURIComponent(path)}&${q || ''}`, { method, body: typeof body === 'string' ? body : body && JSON.stringify(body), headers: cookie ? { cookie } : {} });
    return { status: res.status, body: await res.json(), cookie: res.headers.get('set-cookie') };
  };
  for (parsedByHost of [false, true]) {
    assert.equal((await send('GET', 'families')).status, 401);
    assert.equal((await send('POST', 'login', '{oops')).status, 400);
    const login = await send('POST', 'login', { username: 'worker', password: 'worker-test-pass' });
    assert.equal(login.status, 200);
    assert.match(login.cookie, /HttpOnly; SameSite=Strict; .*Secure/);
    const cookie = login.cookie.split(';')[0];
    assert.equal((await send('GET', 'families?search=0012', null, cookie)).body.count, 1);
    const aid = { familyId: 'FAM-0030', aidType: 'cash', cycle: parsedByHost ? '2027-01' : '2027-02' };
    assert.equal((await send('POST', 'distributions', aid, cookie)).status, 201);
    assert.equal((await send('POST', 'distributions', aid, cookie)).status, 409);
    assert.equal((await send('DELETE', 'distributions/FAM-0030_cash_2027-01', null, cookie)).status, 403);
  }
  assert.equal((await send('GET', 'cron/backup')).body.created, true);
});
