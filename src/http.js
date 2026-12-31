'use strict';
// Things shared by the laptop server and the cloud function.
const { SESSION_HOURS } = require('./auth');

const TYPES = {
  html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8', svg: 'image/svg+xml', webmanifest: 'application/manifest+json',
};

const SECURITY_HEADERS = {
  'content-security-policy': "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
};

function sessionCookie(token, secure) {
  const age = token ? SESSION_HOURS * 3600 : 0;
  return `session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${secure ? '; Secure' : ''}`;
}

function tokenFrom(cookies) {
  const found = cookies.map((c) => c.trim()).find((c) => c.startsWith('session='));
  return found ? found.slice('session='.length) : undefined;
}

module.exports = { TYPES, SECURITY_HEADERS, sessionCookie, tokenFrom };
