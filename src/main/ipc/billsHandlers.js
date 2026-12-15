const { ipcMain } = require('electron');
const billRepository = require('../db/billRepository');
const session = require('../auth/sessionState');

// Reading bill history is open to any logged-in user — a Biller needs to find
// a dine-in bill to print it (see order:print). The destructive actions on a
// bill, order:void and order:unvoid, remain Owner-only in orderHandlers.js.
function register() {
  ipcMain.handle('bills:list', (_event, filters) => {
    session.requireLoggedIn();
    return billRepository.list(filters);
  });

  ipcMain.handle('bills:get', (_event, { billId }) => {
    session.requireLoggedIn();
    return billRepository.getWithItems(billId);
  });
}

module.exports = { register };
