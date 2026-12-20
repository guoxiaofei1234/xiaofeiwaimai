'use strict';

const crypto = require('crypto');

const SECRET = process.env.APP_SECRET || 'xiaofeiwaimai-demo-secret-2026';
const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function sha256(text) {
  return crypto.createHash('sha256').update(String(text)).digest('hex');
}

function hashPassword(password, salt) {
  const realSalt = salt || crypto.randomBytes(8).toString('hex');
  return { salt: realSalt, passwordHash: sha256(realSalt + '::' + password) };
}

function verifyPassword(password, salt, passwordHash) {
  return sha256(salt + '::' + password) === passwordHash;
}

function base64url(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function signToken(payload) {
  const body = base64url(JSON.stringify(payload));
  const sig = base64url(crypto.createHmac('sha256', SECRET).update(body).digest());
  return body + '.' + sig;
}

function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const expected = base64url(crypto.createHmac('sha256', SECRET).update(parts[0]).digest());
  if (expected !== parts[1]) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[0], 'base64').toString('utf8'));
    if (!payload || typeof payload.uid !== 'number') return null;
    if (!payload.exp || payload.exp < Date.now()) return null;
    return payload;
  } catch (err) {
    return null;
  }
}

function createToken(userId) {
  return signToken({ uid: userId, exp: Date.now() + TOKEN_TTL_MS });
}

function nowIso() {
  return new Date().toISOString();
}

function clampInt(value, def, min, max) {
  const num = parseInt(value, 10);
  if (Number.isNaN(num)) return def;
  return Math.min(Math.max(num, min), max);
}

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

module.exports = {
  sha256,
  hashPassword,
  verifyPassword,
  signToken,
  verifyToken,
  createToken,
  nowIso,
  clampInt,
  escapeRegExp,
};
