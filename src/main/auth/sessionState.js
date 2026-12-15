// In-memory-only session state. Deliberately never persisted anywhere —
// that's what makes login required on every app launch.
let currentRole = null; // 'owner' | 'biller' | null

function getRole() {
  return currentRole;
}

function setRole(role) {
  currentRole = role;
}

function clearRole() {
  currentRole = null;
}

function requireLoggedIn() {
  if (!currentRole) {
    throw new Error('Not logged in.');
  }
}

function requireOwner() {
  if (currentRole !== 'owner') {
    throw new Error('Owner access required.');
  }
}

module.exports = { getRole, setRole, clearRole, requireLoggedIn, requireOwner };
