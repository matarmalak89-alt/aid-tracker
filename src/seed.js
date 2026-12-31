'use strict';
// First-run setup: two users and invented sample data. No real people are used.
const { hashPassword } = require('./auth');

const AREAS = ['مدينة غزة', 'جباليا', 'دير البلح', 'النصيرات', 'خان يونس', 'رفح'];
const FAMILY_COUNT = 30;

function sampleData(today) {
  const cycles = [monthsAgo(today, 1), monthsAgo(today, 0)];
  const families = [];
  const distributions = [];
  for (let n = 1; n <= FAMILY_COUNT; n++) {
    const id = `FAM-${String(n).padStart(4, '0')}`;
    families.push({
      pk: 'FAMILY', sk: id, id, label: `عائلة تجريبية ${n}`,
      members: 2 + ((n * 7) % 9), area: AREAS[n % AREAS.length], createdAt: today.toISOString(),
    });
    // Last month: food for everyone. This month: food for the first 18 only,
    // so the "not yet received" page has something to show.
    distributions.push(record(id, 'food', cycles[0], n));
    if (n <= 18) distributions.push(record(id, 'food', cycles[1], n));
    if (n % 3 === 0) distributions.push(record(id, 'hygiene', cycles[1], n));
  }
  return { families, distributions };

  function record(familyId, aidType, cycle, n) {
    const id = `${familyId}_${aidType}_${cycle}`;
    const givenAt = cycle === cycles[1] ? today : new Date(`${cycle}-${String(1 + (n % 27)).padStart(2, '0')}T09:00:00Z`);
    return {
      pk: 'DIST', sk: id, id, familyId, aidType, cycle, requestId: '',
      quantity: 1, notes: '', givenBy: 'worker', givenAt: givenAt.toISOString(),
    };
  }
}

function monthsAgo(date, n) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - n, 1)).toISOString().slice(0, 7);
}

async function setup(store, { adminPassword, workerPassword, today = new Date() }) {
  if (await store.get('CONFIG', 'seeded')) return false;
  if (!adminPassword || !workerPassword) throw new Error('Set ADMIN_PASSWORD and WORKER_PASSWORD');
  const { families, distributions } = sampleData(today);
  const items = [
    { pk: 'USER', sk: 'admin', username: 'admin', role: 'admin', passwordHash: hashPassword(adminPassword) },
    { pk: 'USER', sk: 'worker', username: 'worker', role: 'distributor', passwordHash: hashPassword(workerPassword) },
    ...families, ...distributions,
  ];
  for (let i = 0; i < items.length; i += 10) {
    await Promise.all(items.slice(i, i + 10).map((item) => store.put(item, { ifAbsent: true })));
  }
  await store.put({ pk: 'CONFIG', sk: 'seeded', at: today.toISOString() });
  return true;
}

module.exports = { setup, sampleData, monthsAgo };
