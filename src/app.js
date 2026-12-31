'use strict';
// The REST API. It does not know where it runs (laptop or cloud) or where
// data is kept: both are passed in, so the same code can move between hosts.
const crypto = require('node:crypto');
const auth = require('./auth');
const v = require('./validate');
const { ApiError } = v;

const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;
const BACKUPS_KEPT = 14;
const BACKED_UP = ['FAMILY', 'DIST'];

// dailyLimit is our own safety line for requests per day, far below the free plan's limit.
function createApp(store, { now = () => new Date(), dailyLimit = 3000 } = {}) {
  let secretPromise;

  // One random signing secret, created on first use and kept in the database so
  // that every running copy of the function accepts the same sessions.
  function getSecret() {
    secretPromise ??= (async () => {
      await store.put({ pk: 'CONFIG', sk: 'secret', value: crypto.randomBytes(32).toString('hex') },
        { ifAbsent: true });
      return (await store.get('CONFIG', 'secret')).value;
    })().catch((err) => { secretPromise = undefined; throw err; });
    return secretPromise;
  }

  // Audit monitor: who did what, and when.
  async function audit(user, action, target, before, after) {
    const at = now().toISOString();
    await store.put({
      pk: 'AUDIT', sk: `${at}_${crypto.randomBytes(3).toString('hex')}`,
      at, user: user.username, action, target,
      before: before ? strip(before) : null, after: after ? strip(after) : null,
    });
  }

  async function login(body) {
    const username = v.text(body.username, 'username', 40).toLowerCase();
    if (!/^[a-z0-9][a-z0-9._-]*$/.test(username)) throw new ApiError(401, 'bad_login', 'Wrong username or password');
    const password = v.text(body.password, 'password', 200);
    const attempts = (await store.get('LOGIN', username)) || { fails: 0, lockedUntil: 0 };
    if (attempts.lockedUntil > now().getTime()) {
      throw new ApiError(429, 'locked', 'Too many failed attempts. Try again later.');
    }
    const user = await store.get('USER', username);
    // Hash even when the user does not exist, so timing does not reveal usernames.
    const ok = auth.checkPassword(password, user ? user.passwordHash : DUMMY_HASH) && Boolean(user);
    if (!ok) {
      const fails = attempts.fails + 1;
      const locked = fails >= MAX_FAILED_LOGINS;
      await store.put({
        pk: 'LOGIN', sk: username,
        fails: locked ? 0 : fails,
        lockedUntil: locked ? now().getTime() + LOCK_MINUTES * 60000 : 0,
      });
      throw new ApiError(401, 'bad_login', 'Wrong username or password');
    }
    if (attempts.fails) await store.del('LOGIN', username);
    const token = auth.createToken(user, await getSecret(), now().getTime());
    return { status: 200, body: { username, role: user.role }, setToken: token };
  }

  const families = {
    async list(q) {
      const search = v.text(q.search, 'search', 60, false).toLowerCase();
      const all = (await store.list('FAMILY')).map(strip);
      const found = search
        ? all.filter((f) => `${f.id} ${f.label} ${f.area}`.toLowerCase().includes(search))
        : all;
      return { status: 200, body: { count: found.length, families: found } };
    },
    async get(id) {
      const family = await mustGet('FAMILY', v.familyId(id), 'Family');
      const received = (await store.list('DIST', `${id}_`)).map(strip);
      return { status: 200, body: { ...strip(family), distributions: received } };
    },
    async create(body, user) {
      const id = v.familyId(body.id);
      const item = { pk: 'FAMILY', sk: id, id, ...familyFields(body), createdAt: now().toISOString() };
      if (!(await store.put(item, { ifAbsent: true }))) {
        throw new ApiError(409, 'family_exists', `${id} is already registered`);
      }
      await audit(user, 'create_family', id, null, item);
      return { status: 201, body: strip(item) };
    },
    async update(id, body, user) {
      const before = await mustGet('FAMILY', v.familyId(id), 'Family');
      const item = { ...before, ...familyFields(body), updatedAt: now().toISOString() };
      await store.put(item);
      await audit(user, 'update_family', id, before, item);
      return { status: 200, body: strip(item) };
    },
    async remove(id, user) {
      const before = await mustGet('FAMILY', v.familyId(id), 'Family');
      if ((await store.list('DIST', `${id}_`)).length) {
        throw new ApiError(409, 'has_distributions', 'This family has aid records, so it cannot be deleted');
      }
      await store.del('FAMILY', id);
      await audit(user, 'delete_family', id, before, null);
      return { status: 200, body: { deleted: id } };
    },
  };

  const distributions = {
    async list(q) {
      let rows = (await store.list('DIST')).map(strip);
      if (q.cycle) { const c = v.cycle(q.cycle); rows = rows.filter((r) => r.cycle === c); }
      if (q.aidType) { const t = v.aidType(q.aidType); rows = rows.filter((r) => r.aidType === t); }
      rows.sort((a, b) => b.givenAt.localeCompare(a.givenAt));
      return { status: 200, body: { count: rows.length, distributions: rows } };
    },
    async create(body, user) {
      const familyId = v.familyId(body.familyId);
      const aidType = v.aidType(body.aidType);
      const cycle = v.cycle(body.cycle);
      const requestId = v.text(body.requestId, 'requestId', 60, false);
      await mustGet('FAMILY', familyId, 'Family');
      // The id is built from family + aid type + cycle. The database accepts an id
      // only once, so two workers saving at the same moment cannot both succeed.
      const id = `${familyId}_${aidType}_${cycle}`;
      const item = {
        pk: 'DIST', sk: id, id, familyId, aidType, cycle, requestId,
        quantity: v.whole(body.quantity ?? 1, 'quantity', 1, 1000),
        notes: v.text(body.notes, 'notes', 200, false),
        givenBy: user.username, givenAt: now().toISOString(),
      };
      if (!(await store.put(item, { ifAbsent: true }))) {
        const existing = await store.get('DIST', id);
        // The phone may resend a record after losing the reply. That is not a duplicate.
        if (existing && requestId && existing.requestId === requestId) {
          return { status: 200, body: strip(existing) };
        }
        throw new ApiError(409, 'duplicate_aid',
          `${familyId} already received ${aidType} in ${cycle}`,
          { existing: existing ? strip(existing) : null });
      }
      await audit(user, 'create_distribution', id, null, item);
      return { status: 201, body: strip(item) };
    },
    async update(id, body, user) {
      const before = await mustGet('DIST', v.distributionId(id), 'Distribution');
      const item = {
        ...before,
        quantity: v.whole(body.quantity, 'quantity', 1, 1000),
        notes: v.text(body.notes, 'notes', 200, false),
        updatedAt: now().toISOString(),
      };
      await store.put(item);
      await audit(user, 'update_distribution', id, before, item);
      return { status: 200, body: strip(item) };
    },
    async remove(id, user) {
      const before = await mustGet('DIST', v.distributionId(id), 'Distribution');
      await store.del('DIST', id);
      await audit(user, 'delete_distribution', id, before, null);
      return { status: 200, body: { deleted: id } };
    },
  };

  // Which families have NOT received this aid type in this cycle.
  async function summary(q) {
    const aidType = v.aidType(q.aidType);
    const cycle = v.cycle(q.cycle);
    const [all, given] = await Promise.all([store.list('FAMILY'), store.list('DIST')]);
    const served = new Set(given.filter((d) => d.aidType === aidType && d.cycle === cycle).map((d) => d.familyId));
    const missing = all.filter((f) => !served.has(f.id)).map(strip);
    return {
      status: 200,
      body: { aidType, cycle, families: all.length, served: all.length - missing.length, missing },
    };
  }

  // Backup: a full copy of families and aid records, kept in the same database.
  // Admins can also download a copy, so one exists outside the cloud.
  async function makeBackup(id, kind) {
    const items = (await Promise.all(BACKED_UP.map((pk) => store.list(pk)))).flat();
    const saved = await store.put({ pk: 'BACKUP', sk: id, id, kind, at: now().toISOString(), records: items.length, items },
      { ifAbsent: true });
    const all = await store.list('BACKUP');
    for (const old of all.slice(0, -BACKUPS_KEPT)) await store.del('BACKUP', old.sk);
    return { id, records: items.length, created: saved };
  }
  const backupInfo = ({ id, kind, at, records }) => ({ id, kind, at, records });
  const stamp = () => now().toISOString().replace(/[:.]/g, '-');

  const backups = {
    async list() { return { status: 200, body: { backups: (await store.list('BACKUP')).map(backupInfo).reverse() } }; },
    async get(id) { return { status: 200, body: strip(await mustGet('BACKUP', id, 'Backup')) }; },
    async create(user) {
      const made = await makeBackup(stamp(), 'manual');
      await audit(user, 'create_backup', made.id, null, null);
      return { status: 201, body: made };
    },
    async restore(id, user) {
      const backup = await mustGet('BACKUP', id, 'Backup');
      const safety = await makeBackup(stamp(), 'before_restore');
      await store.replaceAll(BACKED_UP, backup.items);
      await audit(user, 'restore_backup', id, null, null);
      return { status: 200, body: { restored: id, records: backup.records, previous: safety.id } };
    },
  };

  // Usage monitor: API requests per day, with a warning before our own limit.
  async function usage() {
    const days = (await store.list('USAGE')).slice(-14).reverse().map((d) => ({ day: d.sk, requests: d.count }));
    const day = now().toISOString().slice(0, 10);
    const today = days.find((d) => d.day === day)?.requests || 0;
    const percent = Math.round((today / dailyLimit) * 100);
    return { status: 200, body: { today, dailyLimit, percent, alert: percent >= 80, days } };
  }

  async function mustGet(pk, id, name) {
    const item = await store.get(pk, id);
    if (!item) throw new ApiError(404, 'not_found', `${name} ${id} was not found`);
    return item;
  }

  async function route({ method, path, query, body, token }) {
    const parts = path.replace(/^\/api\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
    const [resource, id, extra] = parts;
    if (extra !== undefined) throw new ApiError(404, 'not_found', 'No such endpoint');

    if (resource === 'health' && method === 'GET') return { status: 200, body: { ok: true } };
    // Called once a day by Vercel Cron. It needs no sign-in because it returns no data
    // and can only make one backup per day, whoever calls it.
    if (resource === 'cron' && id === 'backup' && method === 'GET') {
      const made = await makeBackup(now().toISOString().slice(0, 10), 'daily');
      return { status: 200, body: { ok: true, created: made.created } };
    }
    if (resource === 'login' && method === 'POST') return login(body);
    if (resource === 'logout' && method === 'POST') return { status: 200, body: { ok: true }, setToken: '' };

    // Everything below needs a signed-in user. Permissions are checked on every request.
    const user = auth.readToken(token, await getSecret(), now().getTime());
    if (!user) throw new ApiError(401, 'not_signed_in', 'Please sign in');
    await store.increment('USAGE', now().toISOString().slice(0, 10));
    const adminOnly = () => {
      if (user.role !== 'admin') throw new ApiError(403, 'forbidden', 'Only an admin can do this');
    };

    switch (`${method} ${resource}${id ? '/:id' : ''}`) {
      case 'GET me': return { status: 200, body: user };
      case 'GET families': return families.list(query);
      case 'GET families/:id': return families.get(id);
      case 'POST families': adminOnly(); return families.create(body, user);
      case 'PUT families/:id': adminOnly(); return families.update(id, body, user);
      case 'DELETE families/:id': adminOnly(); return families.remove(id, user);
      case 'GET distributions': return distributions.list(query);
      case 'POST distributions': return distributions.create(body, user);
      case 'PUT distributions/:id': adminOnly(); return distributions.update(id, body, user);
      case 'DELETE distributions/:id': adminOnly(); return distributions.remove(id, user);
      case 'GET summary': return summary(query);
      case 'GET audit': {
        adminOnly();
        const rows = (await store.list('AUDIT')).map(strip).reverse().slice(0, 100);
        return { status: 200, body: { entries: rows } };
      }
      case 'GET usage': adminOnly(); return usage();
      case 'GET backups': adminOnly(); return backups.list();
      case 'GET backups/:id': adminOnly(); return backups.get(id);
      case 'POST backups': adminOnly(); return backups.create(user);
      case 'POST restore/:id': adminOnly(); return backups.restore(id, user);
      default: throw new ApiError(404, 'not_found', 'No such endpoint');
    }
  }

  // request: { method, path, query, rawBody, token } -> { status, body, setToken? }
  return async function handle(request) {
    try {
      let body = {};
      if (request.rawBody) {
        if (request.rawBody.length > 10000) throw new ApiError(413, 'too_large', 'Request is too large');
        try { body = JSON.parse(request.rawBody); } catch { throw new ApiError(400, 'invalid_json', 'Body is not valid JSON'); }
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          throw new ApiError(400, 'invalid_json', 'Body must be a JSON object');
        }
      }
      return await route({ ...request, body });
    } catch (err) {
      if (err instanceof ApiError) {
        return { status: err.status, body: { error: err.code, message: err.message, ...err.extra } };
      }
      if (err instanceof URIError) return { status: 400, body: { error: 'invalid_input', message: 'Bad address' } };
      console.error(err);
      return { status: 500, body: { error: 'server_error', message: 'Something went wrong' } };
    }
  };
}

function familyFields(body) {
  return {
    label: v.text(body.label, 'label', 60),
    members: v.whole(body.members, 'members', 1, 40),
    area: v.text(body.area, 'area', 60),
  };
}

// Remove the storage keys before an item leaves the API.
function strip({ pk, sk, ...rest }) { return rest; }

const DUMMY_HASH = auth.hashPassword(crypto.randomBytes(16).toString('hex'));

module.exports = { createApp };
