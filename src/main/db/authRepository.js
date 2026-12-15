const settingsRepository = require('./settingsRepository');
const { hashPassword, verifyPassword } = require('../auth/passwordHash');

const DEFAULT_PASSWORDS = {
  owner: 'change-me-owner',
  biller: 'change-me-biller',
};

function keyFor(role) {
  return role === 'owner' ? 'owner_password_hash' : 'biller_password_hash';
}

/**
 * Seeds default owner/biller password hashes the first time the app runs.
 * Idempotent — a no-op on every subsequent launch once both keys exist.
 */
function ensureSeeded() {
  const settings = settingsRepository.getAll();
  const toSeed = {};

  for (const role of ['owner', 'biller']) {
    const key = keyFor(role);
    if (!settings[key]) {
      toSeed[key] = hashPassword(DEFAULT_PASSWORDS[role]);
    }
  }

  if (Object.keys(toSeed).length > 0) {
    settingsRepository.update(toSeed);
  }
}

/** Verifies a login attempt for the given role. Returns true/false. */
function verifyLogin(role, password) {
  const settings = settingsRepository.getAll();
  const stored = settings[keyFor(role)];
  return verifyPassword(password, stored);
}

/** Overwrites the stored password hash for the given role. */
function changePassword(role, newPassword) {
  settingsRepository.update({ [keyFor(role)]: hashPassword(newPassword) });
}

module.exports = { ensureSeeded, verifyLogin, changePassword };
