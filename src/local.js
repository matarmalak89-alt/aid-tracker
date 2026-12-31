'use strict';
// Runs the whole system on a laptop: node src/local.js, then open http://localhost:3000
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { createApp } = require('./app');
const { createMemoryStore } = require('./store-memory');
const { setup } = require('./seed');
const { TYPES, SECURITY_HEADERS, sessionCookie, tokenFrom } = require('./http');

const PUBLIC = path.join(__dirname, '..', 'public');

function createServer(handle) {
  const files = new Set(fs.readdirSync(PUBLIC));
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api')) {
      let rawBody = '';
      for await (const chunk of req) {
        rawBody += chunk;
        if (rawBody.length > 20000) break;
      }
      const result = await handle({
        method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams),
        rawBody, token: tokenFrom((req.headers.cookie || '').split(';')),
      });
      const headers = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...SECURITY_HEADERS };
      if (result.setToken !== undefined) headers['set-cookie'] = sessionCookie(result.setToken, false);
      res.writeHead(result.status, headers).end(JSON.stringify(result.body));
      return;
    }
    const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    if (!files.has(name)) { res.writeHead(404).end('Not found'); return; }
    res.writeHead(200, { 'content-type': TYPES[name.split('.').pop()], 'cache-control': 'no-cache', ...SECURITY_HEADERS });
    res.end(fs.readFileSync(path.join(PUBLIC, name)));
  });
}

async function main() {
  const store = createMemoryStore(path.join(__dirname, '..', 'data', 'local.json'));
  // These two passwords are for the laptop only. In the cloud you choose your own.
  await setup(store, { adminPassword: 'admin-local-1', workerPassword: 'worker-local-1' });
  const port = Number(process.env.PORT) || 3000;
  createServer(createApp(store)).listen(port, '127.0.0.1', () => {
    console.log(`Open http://localhost:${port}`);
    console.log('admin / admin-local-1     worker / worker-local-1');
  });
}

if (require.main === module) main();
module.exports = { createServer };
