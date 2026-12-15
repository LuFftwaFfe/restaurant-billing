const { ipcMain } = require('electron');
const authRepository = require('../db/authRepository');
const session = require('../auth/sessionState');

function register() {
  // Unguarded — must work before any login exists.
  ipcMain.handle('auth:login', (_event, { role, password }) => {
    if (role !== 'owner' && role !== 'biller') {
      return { success: false, error: 'Unknown role.' };
    }
    const ok = authRepository.verifyLogin(role, password);
    if (!ok) {
      return { success: false, error: 'Incorrect password.' };
    }
    session.setRole(role);
    return { success: true, role };
  });

  ipcMain.handle('auth:logout', () => {
    session.clearRole();
    return { success: true };
  });

  ipcMain.handle('auth:currentRole', () => session.getRole());

  // Only the Owner may change either account's password.
  ipcMain.handle('auth:changePassword', (_event, { targetRole, currentPassword, newPassword }) => {
    session.requireOwner();

    if (targetRole !== 'owner' && targetRole !== 'biller') {
      return { success: false, error: 'Unknown role.' };
    }
    if (!newPassword || newPassword.length < 4) {
      return { success: false, error: 'New password must be at least 4 characters.' };
    }
    if (targetRole === 'owner') {
      const ok = authRepository.verifyLogin('owner', currentPassword);
      if (!ok) {
        return { success: false, error: 'Current password is incorrect.' };
      }
    }

    authRepository.changePassword(targetRole, newPassword);
    return { success: true };
  });
}

module.exports = { register };
