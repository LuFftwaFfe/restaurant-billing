const { ipcMain } = require('electron');
const cashRepository = require('../db/cashRepository');
const session = require('../auth/sessionState');

// Reading and recording the drawer is open to both roles — the biller counts
// the cash, so they must be able to enter it. Correcting a session after it
// has been closed is owner-only (cash:edit below): that is the boundary that
// stops a recorded discrepancy being quietly recounted away after handover.
function register() {
  ipcMain.handle('cash:getDay', (_event, { businessDate } = {}) => {
    session.requireLoggedIn();
    return cashRepository.getDay(businessDate || cashRepository.getBusinessDate());
  });

  ipcMain.handle('cash:saveOpening', (_event, { businessDate, mealPeriod, denominations }) => {
    session.requireLoggedIn();
    cashRepository.saveOpening({ businessDate, mealPeriod, denominations });
    return cashRepository.getDay(businessDate || cashRepository.getBusinessDate());
  });

  ipcMain.handle('cash:close', (_event, { businessDate, mealPeriod, handedOver }) => {
    session.requireLoggedIn();
    cashRepository.closeSession({ businessDate, mealPeriod, handedOver });
    return cashRepository.getDay(businessDate || cashRepository.getBusinessDate());
  });

  ipcMain.handle('cash:edit', (_event, { sessionId, fields, businessDate }) => {
    session.requireOwner();
    cashRepository.editSession({ sessionId, fields, editedBy: session.getRole() });
    return cashRepository.getDay(businessDate || cashRepository.getBusinessDate());
  });

  // The end-of-day count is an audit record, open to whoever is on the
  // counter at close. It validates nothing against the sessions by design.
  ipcMain.handle('cash:saveDayClosing', (_event, { businessDate, denominations }) => {
    session.requireLoggedIn();
    cashRepository.saveDayClosing({ businessDate, denominations, recordedBy: session.getRole() });
    return cashRepository.getDay(businessDate || cashRepository.getBusinessDate());
  });

  ipcMain.handle('cash:listEdits', (_event, { sessionId }) => {
    session.requireLoggedIn();
    return cashRepository.listEdits(sessionId);
  });
}

module.exports = { register };
