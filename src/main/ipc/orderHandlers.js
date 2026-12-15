const { ipcMain } = require('electron');
const orderRepository = require('../db/orderRepository');
const printerService = require('../printer/printerService');
const session = require('../auth/sessionState');

function register() {
  // Save without printing — the dine-in path from the Billing screen. The
  // printer is deliberately never touched here: a dine-in customer eats at the
  // table and only wants paper on request, which they get from History.
  ipcMain.handle('order:create', (_event, { items, paymentMethod, orderType }) => {
    session.requireLoggedIn();
    return orderRepository.createBill(items, paymentMethod, orderType);
  });

  ipcMain.handle('order:nextBillNumber', () => {
    session.requireLoggedIn();
    return orderRepository.getNextBillNumber();
  });

  // Any logged-in user may print an existing bill: a Biller working the counter
  // has to be able to hand a dine-in customer their receipt on request. Voiding
  // below stays Owner-only — printing is not a destructive act, voiding is.
  ipcMain.handle('order:print', async (_event, { billId }) => {
    session.requireLoggedIn();
    const bill = orderRepository.getBillWithItems(billId);
    if (!bill) throw new Error(`Bill ${billId} not found.`);
    const result = await printerService.printBill(bill);
    if (result.success) {
      orderRepository.incrementPrintCount(billId);
    }
    return result;
  });

  ipcMain.handle('order:void', (_event, { billId, reason }) => {
    session.requireOwner();
    return orderRepository.voidBill(billId, reason);
  });

  ipcMain.handle('order:unvoid', (_event, { billId }) => {
    session.requireOwner();
    return orderRepository.unvoidBill(billId);
  });

  // Save + print in one step — the parcel path from the Billing screen's
  // "Generate & Print Bill" button. The bill is always saved first — a printer
  // failure never loses the sale record; the caller sees printError distinctly
  // from a save failure.
  ipcMain.handle('order:submitAndPrint', async (_event, { items, paymentMethod, orderType }) => {
    session.requireLoggedIn();
    const bill = orderRepository.createBill(items, paymentMethod, orderType);
    const printResult = await printerService.printBill(bill);
    if (printResult.success) {
      orderRepository.incrementPrintCount(bill.id);
    }
    return {
      ...bill,
      printError: printResult.success ? null : printResult.error,
    };
  });
}

module.exports = { register };
