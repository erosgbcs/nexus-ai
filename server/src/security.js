'use strict';

const crypto = require('node:crypto');
const { promisify } = require('node:util');
const scrypt = promisify(crypto.scrypt);

const ADMIN_EMAIL = 'gabrielagsamosam@gmail.com';
const TOKEN_TTL_SECONDS = 60 * 60 * 24 * 7;

function requiredSecret(name, minimum = 32) {
  const value = process.env[name];
  if (typeof value !== 'string' || Buffer.byteLength(value, 'utf8') < minimum) {
    throw Object.assign(new Error(`${name} must be configured with at least ${minimum} characters.`), { status: 503 });
  }
  return value;
}

async function makePasswordHash(password) {
  if (typeof password !== 'string' || password.length < 1) throw new Error('A password is required.');
  const salt = crypto.randomBytes(16);
  const derived = await scrypt(password, salt, 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return `scrypt$${salt.toString('base64url')}$${Buffer.from(derived).toString('base64url')}`;
}

async function verifyPassword(password, stored) {
  if (typeof password !== 'string' || typeof stored !== 'string') return false;
  const [scheme, saltText, hashText] = stored.split('$');
  if (scheme !== 'scrypt' || !saltText || !hashText) return false;
  try {
    const salt = Buffer.from(saltText, 'base64url');
    const expected = Buffer.from(hashText, 'base64url');
    if (salt.length !== 16 || expected.length !== 64) return false;
    const actual = Buffer.from(await scrypt(password, salt, expected.length, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }));
    return crypto.timingSafeEqual(actual, expected);
  } catch (_) { return false; }
}

function signToken(user) {
  const now = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(JSON.stringify({ sub: user.id, email: user.email, iat: now, ims: Date.now(), exp: now + TOKEN_TTL_SECONDS })).toString('base64url');
  const signature = crypto.createHmac('sha256', requiredSecret('SESSION_SECRET')).update(payload).digest('base64url');
  return `${payload}.${signature}`;
}

function verifyToken(token) {
  if (typeof token !== 'string' || token.length > 4096) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  try {
    const expected = crypto.createHmac('sha256', requiredSecret('SESSION_SECRET')).update(parts[0]).digest();
    const supplied = Buffer.from(parts[1], 'base64url');
    if (supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) return null;
    const payload = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    const now = Math.floor(Date.now() / 1000);
    if (!payload.sub || !payload.email || !Number.isInteger(payload.exp) || payload.exp <= now || payload.iat > now + 60) return null;
    return { sub: String(payload.sub), email: String(payload.email).toLowerCase(), iat: payload.iat, issuedAtMs: Number.isFinite(payload.ims) ? payload.ims : payload.iat * 1000 };
  } catch (_) { return null; }
}

function encryptionKey() {
  return crypto.createHash('sha256').update(requiredSecret('ENCRYPTION_KEY')).digest();
}

function encryptSecret(value) {
  if (typeof value !== 'string' || !value) throw new Error('A secret value is required.');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${iv.toString('base64url')}.${tag.toString('base64url')}.${ciphertext.toString('base64url')}`;
}

function decryptSecret(value) {
  if (typeof value !== 'string') throw new Error('Encrypted secret is invalid.');
  const [version, ivText, tagText, dataText] = value.split('.');
  if (version !== 'v1' || !ivText || !tagText || !dataText) throw new Error('Encrypted secret has an unsupported format.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(ivText, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagText, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(dataText, 'base64url')), decipher.final()]).toString('utf8');
}

// Verifying against a throwaway hash for unknown emails keeps login timing the same either way.
let dummyHash;
async function burnPasswordCheck(password) {
  dummyHash = dummyHash || await makePasswordHash(crypto.randomBytes(12).toString('hex'));
  await verifyPassword(password, dummyHash);
}

module.exports = { ADMIN_EMAIL, burnPasswordCheck, makePasswordHash, verifyPassword, signToken, verifyToken, encryptSecret, decryptSecret };
