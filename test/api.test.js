'use strict';
// The same checks run against both data stores: laptop memory and PostgreSQL.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { createMemoryStore } = require('../src/store-memory');
const { setup } = require('../src/seed');

const DAY = new Date('2027-01-05T10:00:00Z');
const passwords = { adminPassword: 'admin-test-pass', workerPassword: 'worker-test-pass', today: DAY };

async function memory() { return { store: createMemoryStore(), close() {} }; }
// Set TEST_DATABASE_URL to an empty test database to run the PostgreSQL checks.
async function postgres() {
  const store = require('../src/store-postgres').createPostgresStore(process.env.TEST_DATABASE_URL);
  await store.replaceAll(['CONFIG', 'USER', 'LOGIN', 'FAMILY', 'DIST', 'AUDIT', 'BACKUP', 'USAGE'], []);
  return { store, close: store.close };
}

for (const [name, make] of [['memory', memory], ['postgres', postgres]]) {
  const skip = name === 'postgres' && !process.env.TEST_DATABASE_URL;
  test(name, { skip }, async (t) => {
    const { store, close } = await make();
    t.after(close);
    let clock = new Date(DAY);
    const handle = createApp(store, { now: () => clock });
    await setup(store, passwords);
    const call = (token, method, path, body) => {
      const [p, q] = path.split('?');
      return handle({ method, path: `/api/${p}`, query: Object.fromEntries(new URLSearchParams(q)), rawBody: body && JSON.stringify(body), token });
    };
    const signIn = async (u, p) => (await call(undefined, 'POST', 'login', { username: u, password: p })).setToken;
    const admin = await signIn('admin', passwords.adminPassword);
    const worker = await signIn('worker', passwords.workerPassword);

    await t.test('sample data has at least 50 records', async () => {
      const f = await call(worker, 'GET', 'families');
      const d = await call(worker, 'GET', 'distributions');
      assert.ok(f.body.count + d.body.count >= 50, `${f.body.count} + ${d.body.count}`);
      assert.equal(await setup(store, passwords), false);
    });
    await t.test('nothing is readable without signing in', async () => {
      for (const p of ['families', 'distributions', 'summary?aidType=food&cycle=2027-01', 'audit', 'me']) assert.equal((await call(undefined, 'GET', p)).status, 401);
    });
    await t.test('a changed or expired session is refused', async () => {
      const [, mac] = worker.split('.');
      const forged = Buffer.from(JSON.stringify({ username: 'worker', role: 'admin', exp: 9e15 })).toString('base64url');
      assert.equal((await call(`${forged}.${mac}`, 'GET', 'audit')).status, 401);
      clock = new Date(DAY.getTime() + 13 * 3600e3);
      assert.equal((await call(worker, 'GET', 'me')).status, 401);
      clock = new Date(DAY);
    });
    await t.test('a worker can record aid but cannot do admin work', async () => {
      const fam = { id: 'FAM-0100', label: 'X', members: 3, area: 'Rafah' };
      assert.equal((await call(worker, 'POST', 'families', fam)).status, 403);
      assert.equal((await call(worker, 'PUT', 'families/FAM-0001', fam)).status, 403);
      assert.equal((await call(worker, 'DELETE', 'families/FAM-0001')).status, 403);
      assert.equal((await call(worker, 'PUT', 'distributions/FAM-0001_food_2027-01', { quantity: 5 })).status, 403);
      assert.equal((await call(worker, 'DELETE', 'distributions/FAM-0001_food_2027-01')).status, 403);
      assert.equal((await call(worker, 'GET', 'audit')).status, 403);
    });
    await t.test('duplicate aid is refused and shows the first record', async () => {
      const aid = { familyId: 'FAM-0025', aidType: 'food', cycle: '2027-01', requestId: 'a' };
      assert.equal((await call(worker, 'POST', 'distributions', aid)).status, 201);
      const again = await call(admin, 'POST', 'distributions', { ...aid, requestId: 'b' });
      assert.equal(again.status, 409);
      assert.equal(again.body.existing.givenBy, 'worker');
      assert.equal((await call(worker, 'POST', 'distributions', aid)).status, 200, 'a resend is not a duplicate');
      assert.equal((await call(worker, 'POST', 'distributions', { ...aid, aidType: 'water' })).status, 201);
      assert.equal((await call(worker, 'POST', 'distributions', { ...aid, cycle: '2027-02' })).status, 201);
    });
    await t.test('20 workers saving at the same moment: only one succeeds', async () => {
      const all = await Promise.all(Array.from({ length: 20 }, (_, i) => call(worker, 'POST', 'distributions', { familyId: 'FAM-0026', aidType: 'cash', cycle: '2027-01', requestId: `r${i}` })));
      assert.deepEqual([all.filter((r) => r.status === 201).length, all.filter((r) => r.status === 409).length], [1, 19]);
    });
    await t.test('summary lists families that have not received', async () => {
      const q = 'summary?aidType=food&cycle=2027-01';
      const before = (await call(worker, 'GET', q)).body;
      assert.equal(before.served + before.missing.length, before.families);
      const id = before.missing[0].id;
      await call(worker, 'POST', 'distributions', { familyId: id, aidType: 'food', cycle: '2027-01' });
      const after = (await call(worker, 'GET', q)).body;
      assert.equal(after.served, before.served + 1);
      assert.ok(!after.missing.some((f) => f.id === id));
    });
    await t.test('admin can create, change and delete, and each change is logged', async () => {
      const fam = { id: 'FAM-0100', label: 'Sample family 100', members: 3, area: 'Rafah' };
      assert.equal((await call(admin, 'POST', 'families', fam)).status, 201);
      assert.equal((await call(admin, 'POST', 'families', fam)).status, 409);
      assert.equal((await call(admin, 'PUT', 'families/FAM-0100', { ...fam, members: '4' })).body.members, 4);
      await call(admin, 'POST', 'distributions', { familyId: 'FAM-0100', aidType: 'water', cycle: '2027-01' });
      assert.equal((await call(admin, 'DELETE', 'families/FAM-0100')).status, 409);
      assert.equal((await call(admin, 'PUT', 'distributions/FAM-0100_water_2027-01', { quantity: 3 })).body.quantity, 3);
      assert.equal((await call(admin, 'DELETE', 'distributions/FAM-0100_water_2027-01')).status, 200);
      assert.equal((await call(admin, 'DELETE', 'families/FAM-0100')).status, 200);
      assert.equal((await call(admin, 'GET', 'families/FAM-0100')).status, 404);
      const log = (await call(admin, 'GET', 'audit')).body.entries.filter((e) => e.target.startsWith('FAM-0100'));
      assert.equal(log.length, 6);
    });
    await t.test('wrong input is refused', async () => {
      const ok = { familyId: 'FAM-0001', aidType: 'water', cycle: '2027-01' };
      for (const bad of [{ familyId: "' OR '1'='1" }, { aidType: 'gold' }, { cycle: '2027-13' }, { quantity: -1 }, { quantity: 1.5 }, { notes: 'x'.repeat(201) }]) {
        assert.equal((await call(worker, 'POST', 'distributions', { ...ok, ...bad })).status, 400, JSON.stringify(bad));
      }
      assert.equal((await call(worker, 'POST', 'distributions', { ...ok, familyId: 'FAM-9999' })).status, 404);
      assert.equal((await handle({ method: 'POST', path: '/api/login', query: {}, rawBody: '{oops' })).status, 400);
      assert.equal((await call(worker, 'PATCH', 'families')).status, 404);
    });
    await t.test('five wrong passwords lock the account for 15 minutes', async () => {
      const tryIn = (p) => call(undefined, 'POST', 'login', { username: 'worker', password: p });
      for (let i = 0; i < 5; i++) assert.equal((await tryIn('nope')).status, 401);
      assert.equal((await tryIn(passwords.workerPassword)).status, 429);
      clock = new Date(DAY.getTime() + 16 * 60e3);
      assert.equal((await tryIn(passwords.workerPassword)).status, 200);
      assert.equal((await call(undefined, 'POST', 'login', { username: 'a/b', password: 'x' })).status, 401);
      clock = new Date(DAY);
    });
    await t.test('backup: one per day, restore brings the data back, old ones are removed', async () => {
      assert.equal((await call(undefined, 'GET', 'cron/backup')).body.created, true);
      assert.equal((await call(undefined, 'GET', 'cron/backup')).body.created, false);
      assert.equal((await call(worker, 'GET', 'backups')).status, 403);
      assert.equal((await call(worker, 'POST', 'restore/2027-01-05')).status, 403);
      const before = (await call(admin, 'GET', 'distributions')).body;
      await call(admin, 'DELETE', `distributions/${before.distributions[0].id}`);
      await call(admin, 'POST', 'families', { id: 'FAM-0200', label: 'New', members: 2, area: 'Rafah' });
      assert.equal((await call(admin, 'POST', 'restore/2027-01-05')).status, 200);
      assert.deepEqual((await call(admin, 'GET', 'distributions')).body, before);
      assert.equal((await call(admin, 'GET', 'families/FAM-0200')).status, 404);
      const list = (await call(admin, 'GET', 'backups')).body.backups;
      assert.deepEqual(list.map((b) => b.kind).sort(), ['before_restore', 'daily']);
      const saved = (await call(admin, 'GET', 'backups/2027-01-05')).body;
      assert.equal(saved.items.length, saved.records);
      assert.equal((await call(admin, 'POST', 'restore/none')).status, 404);
      for (let i = 1; i <= 15; i++) { clock = new Date(DAY.getTime() + i * 60e3); await call(admin, 'POST', 'backups'); }
      assert.equal((await call(admin, 'GET', 'backups')).body.backups.length, 14);
      clock = new Date(DAY);
    });
    await t.test('usage is counted exactly and warns at 80 percent', async () => {
      const first = (await call(admin, 'GET', 'usage')).body;
      await Promise.all(Array.from({ length: 10 }, () => call(worker, 'GET', 'me')));
      const second = (await call(admin, 'GET', 'usage')).body;
      assert.equal(second.today, first.today + 11);
      assert.equal(second.alert, false);
      const small = createApp(store, { now: () => clock, dailyLimit: 10 });
      const r = await small({ method: 'GET', path: '/api/usage', query: {}, token: admin });
      assert.equal(r.body.alert, true);
      assert.equal((await call(worker, 'GET', 'usage')).status, 403);
    });
    await t.test('passwords are stored only as hashes', async () => {
      const users = JSON.stringify(await store.list('USER'));
      assert.ok(!users.includes(passwords.adminPassword));
    });
  });
}
