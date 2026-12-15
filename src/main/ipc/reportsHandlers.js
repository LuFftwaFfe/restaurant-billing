const path = require('path');
const { ipcMain, dialog, app } = require('electron');
const reportsRepository = require('../db/reportsRepository');
const settingsRepository = require('../db/settingsRepository');
const excelExportService = require('../reports/excelExportService');
const session = require('../auth/sessionState');

function register() {
  ipcMain.handle('reports:itemSales', (_event, filters) => {
    session.requireOwner();
    return reportsRepository.itemSales(filters);
  });

  // Revenue by payment method is open to the biller: they need to reconcile
  // the cash/UPI split for their own shift. itemSales, unpaidSummary and the
  // Excel export stay owner-only — per-item volumes and the unpaid list are
  // not the counter's business.
  ipcMain.handle('reports:revenue', (_event, filters) => {
    session.requireLoggedIn();
    return reportsRepository.revenue(filters);
  });

  ipcMain.handle('reports:unpaidSummary', (_event, filters) => {
    session.requireOwner();
    return reportsRepository.unpaidSummary(filters);
  });

  // Prompts for a save location, then writes a two-sheet .xlsx workbook
  // (Bill Items detail + Daily Summary) covering the given date range.
  // Response shape: { canceled: true } if the user backs out of the save
  // dialog, { canceled: false, filePath } on success, or
  // { canceled: false, error } if generation/writing fails.
  ipcMain.handle('reports:exportExcel', async (_event, { fromDate, toDate } = {}) => {
    session.requireOwner();

    if (!fromDate || !toDate) {
      return { canceled: false, error: 'From date and to date are required.' };
    }

    const defaultFileName = `restaurant-billing-report-${fromDate}-to-${toDate}.xlsx`;
    const result = await dialog.showSaveDialog({
      title: 'Export Reports to Excel',
      defaultPath: path.join(app.getPath('documents'), defaultFileName),
      filters: [{ name: 'Excel Workbook', extensions: ['xlsx'] }],
    });

    if (result.canceled || !result.filePath) {
      return { canceled: true };
    }

    try {
      const billItemRows = reportsRepository.exportBillItems({ fromDate, toDate });
      const dailySummaryRows = reportsRepository.exportDailySummary({ fromDate, toDate });
      const { currency_symbol: currencySymbol } = settingsRepository.getAll();
      const workbook = excelExportService.buildWorkbook({
        billItemRows,
        dailySummaryRows,
        currencySymbol: currencySymbol || 'Rs.',
      });
      await workbook.xlsx.writeFile(result.filePath);
      return { canceled: false, filePath: result.filePath };
    } catch (err) {
      return { canceled: false, error: err.message || 'Export failed.' };
    }
  });
}

module.exports = { register };
