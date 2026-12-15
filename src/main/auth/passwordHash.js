const crypto = require('crypto');

const SALT_BYTES = 16;
const KEY_LENGTH = 64;

/** Hashes a plaintext password into a "<saltHex>:<hashHex>" string. */
function hashPassword(plain) {
  const salt = crypto.randomBytes(SALT_BYTES).toString('hex');
  const hash = crypto.scryptSync(plain, salt, KEY_LENGTH).toString('hex');
  return `${salt}:${hash}`;
}

/**
 * Verifies a plaintext password against a "<saltHex>:<hashHex>" string
 * produced by hashPassword(). Never throws — returns false for any
 * malformed/missing stored value instead.
 */
function verifyPassword(plain, stored) {
  if (typeof stored !== 'string' || !stored.includes(':')) return false;

  const [salt, hashHex] = stored.split(':');
  if (!salt || !hashHex) return false;

  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(plain, salt, expected.length);

  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

module.exports = { hashPassword, verifyPassword };
