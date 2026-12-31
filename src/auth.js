'use strict';
// Password hashing and signed session tokens, using only Node's built-in crypto.
const crypto = require('node:crypto');

const SESSION_HOURS = 12;

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(password, salt, 32).toString('hex');
  return `${salt}:${hash}`;
}

function checkPassword(password, stored) {
  const [salt, hash] = stored.split(':');
  const actual = crypto.scryptSync(password, salt, 32);
  return crypto.timingSafeEqual(actual, Buffer.from(hash, 'hex'));
}

function sign(text, secret) {
  return crypto.createHmac('sha256', secret).update(text).digest('base64url');
}

function createToken(user, secret, now = Date.now()) {
  const body = Buffer.from(JSON.stringify({
    username: user.username,
    role: user.role,
    exp: now + SESSION_HOURS * 3600 * 1000,
  })).toString('base64url');
  return `${body}.${sign(body, secret)}`;
}

// Returns { username, role } or null when the token is missing, changed or expired.
function readToken(token, secret, now = Date.now()) {
  if (typeof token !== 'string') return null;
  const [body, mac] = token.split('.');
  if (!body || !mac) return null;
  const expected = Buffer.from(sign(body, secret));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return null;
  const data = JSON.parse(Buffer.from(body, 'base64url').toString());
  if (data.exp < now) return null;
  return { username: data.username, role: data.role };
}

module.exports = { hashPassword, checkPassword, createToken, readToken, SESSION_HOURS };
