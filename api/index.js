'use strict';
// Starting point in the cloud. Vercel finds this function by its place in api/.
const { createApp } = require('../src/app');
const { setup } = require('../src/seed');
const { createPostgresStore } = require('../src/store-postgres');
const { SECURITY_HEADERS, sessionCookie, tokenFrom } = require('../src/http');

let ready;
function start() {
  ready ??= (async () => {
    if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is missing: connect the database to this project');
    const store = createPostgresStore(process.env.DATABASE_URL);
    await setup(store, { adminPassword: process.env.ADMIN_PASSWORD, workerPassword: process.env.WORKER_PASSWORD });
    return createApp(store);
  })().catch((err) => { ready = undefined; throw err; });
  return ready;
}

// Vercel may have read the body already; otherwise it is read here.
async function readBody(req) {
  let given;
  try { given = req.body; } catch { return '{'; } // Vercel throws when the JSON is broken
  if (Buffer.isBuffer(given) || typeof given === 'string') return given.toString();
  if (given !== undefined && given !== null) return JSON.stringify(given);
  let raw = '';
  for await (const chunk of req) { raw += chunk; if (raw.length > 20000) break; }
  return raw;
}

module.exports = async function main(req, res) {
  const url = new URL(req.url, 'http://localhost');
  // vercel.json passes the original address in ?route=
  const { route, ...query } = Object.fromEntries(url.searchParams);
  let result;
  try {
    const handle = await start();
    result = await handle({
      method: req.method, path: route === undefined ? url.pathname : `/api/${route}`, query,
      rawBody: await readBody(req), token: tokenFrom((req.headers.cookie || '').split(';')),
    });
  } catch (err) {
    console.error(err);
    result = { status: 500, body: { error: 'server_error', message: 'The server is not set up correctly' } };
  }
  const headers = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...SECURITY_HEADERS };
  if (result.setToken !== undefined) headers['set-cookie'] = sessionCookie(result.setToken, true);
  res.writeHead(result.status, headers).end(JSON.stringify(result.body));
};
