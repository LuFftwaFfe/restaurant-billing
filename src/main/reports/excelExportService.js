const ExcelJS = require('exceljs');

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const MONEY_FMT = '#,##0.00'; // symbol-agnostic — the currency symbol lives in the header text instead
const DATE_FMT = 'dd-mmm-yyyy';
const TIME_FMT = 'hh:mm AM/PM';
const DATETIME_FMT = 'dd-mmm-yyyy hh:mm AM/PM';
const HEADER_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9E1F2' } };

/**
 * Converts a 'YYYY-MM-DD HH:MM:SS' UTC string (SQLite datetime('now')
 * format) into a JS Date whose UTC-getter fields equal the IST wall-clock
 * time. ExcelJS reads a cell's Date value via its UTC getters (it has no
 * concept of timezone) — so to display IST time in Excel, the Date object
 * handed to ExcelJS must already have its UTC fields shifted to IST. This
 * mirrors what the renderer's Format.formatDateTime does via
 * toLocaleString('en-IN', ...), reimplemented here since the main process
 * can't call renderer code.
 */
function toIstDate(sqliteUtcDateTime) {
  const utcMs = Date.parse(`${sqliteUtcDateTime.replace(' ', 'T')}Z`);
  return new Date(utcMs + IST_OFFSET_MS);
}

function capitalize(s) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function styleHeaderRow(sheet) {
  const row = sheet.getRow(1);
  row.font = { bold: true };
  row.eachCell((cell) => {
    cell.fill = HEADER_FILL;
  });
  sheet.views = [{ state: 'frozen', ySplit: 1 }];
  sheet.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: 1, column: sheet.columns.length },
  };
}

function buildBillItemsSheet(workbook, rows, currencySymbol) {
  const sheet = workbook.addWorksheet('Bill Items');
  sheet.columns = [
    { header: 'Bill Number', key: 'billNumber', width: 14 },
    { header: 'Date', key: 'date', width: 14, style: { numFmt: DATE_FMT } },
    { header: 'Time', key: 'time', width: 12, style: { numFmt: TIME_FMT } },
    { header: 'Meal Period', key: 'mealPeriod', width: 13 },
    { header: 'Item Name', key: 'itemName', width: 28 },
    { header: 'Category', key: 'category', width: 20 },
    { header: 'Quantity', key: 'quantity', width: 10, style: { numFmt: '#,##0' } },
    { header: `Unit Price (${currencySymbol})`, key: 'unitPrice', width: 15, style: { numFmt: MONEY_FMT } },
    { header: `Line Total (${currencySymbol})`, key: 'lineTotal', width: 15, style: { numFmt: MONEY_FMT } },
    { header: 'Payment Method', key: 'paymentMethod', width: 15 },
    // Status/Void Reason/Voided At sit here, right after Payment Method —
    // near the front of the row rather than buried at the end — so the
    // Status column's autofilter dropdown (check/uncheck "Voided") is easy
    // to find when the user wants to include or exclude voided bills.
    { header: 'Status', key: 'status', width: 12 },
    { header: 'Void Reason', key: 'voidReason', width: 16 },
    { header: 'Voided At', key: 'voidedAt', width: 20, style: { numFmt: DATETIME_FMT } },
    { header: `Bill Subtotal (${currencySymbol})`, key: 'billSubtotal', width: 16, style: { numFmt: MONEY_FMT } },
    { header: `Bill Grand Total (${currencySymbol})`, key: 'billGrandTotal', width: 18, style: { numFmt: MONEY_FMT } },
    { header: 'Print Count', key: 'printCount', width: 12, style: { numFmt: '#,##0' } },
  ];

  for (const r of rows) {
    const istDate = toIstDate(r.created_at);
    sheet.addRow({
      billNumber: r.bill_number,
      date: istDate,
      time: istDate,
      mealPeriod: r.meal_period ? capitalize(r.meal_period) : 'Unknown',
      itemName: r.item_name,
      category: r.category_name || '',
      quantity: r.quantity,
      unitPrice: r.unit_price / 100,
      lineTotal: r.line_total / 100,
      paymentMethod: r.payment_method === 'upi' ? 'UPI' : 'Cash',
      status: r.status === 'voided' ? 'Voided' : 'Completed',
      voidReason: r.void_reason || '',
      voidedAt: r.voided_at ? toIstDate(r.voided_at) : '',
      billSubtotal: r.bill_subtotal / 100,
      billGrandTotal: r.bill_grand_total / 100,
      printCount: r.print_count,
    });
  }

  styleHeaderRow(sheet);
  return sheet;
}

function buildDailySummarySheet(workbook, rows, currencySymbol) {
  const sheet = workbook.addWorksheet('Daily Summary');
  sheet.columns = [
    { header: 'Date', key: 'date', width: 14, style: { numFmt: DATE_FMT } },
    { header: `Cash Revenue (${currencySymbol})`, key: 'cash', width: 18, style: { numFmt: MONEY_FMT } },
    { header: `UPI Revenue (${currencySymbol})`, key: 'upi', width: 18, style: { numFmt: MONEY_FMT } },
    { header: `Total Revenue (${currencySymbol})`, key: 'total', width: 18, style: { numFmt: MONEY_FMT } },
    { header: 'Bill Count', key: 'billCount', width: 12, style: { numFmt: '#,##0' } },
    { header: 'Voided Bill Count', key: 'voidedBillCount', width: 16, style: { numFmt: '#,##0' } },
    { header: `Voided Amount (${currencySymbol})`, key: 'voidedAmount', width: 18, style: { numFmt: MONEY_FMT } },
  ];

  for (const r of rows) {
    // r.day is a plain 'YYYY-MM-DD' string (SQLite date()); anchoring at
    // midday UTC avoids any timezone edge nudging the calendar date when
    // ExcelJS reads it back via UTC getters.
    sheet.addRow({
      date: new Date(`${r.day}T12:00:00Z`),
      cash: r.cash_revenue / 100,
      upi: r.upi_revenue / 100,
      total: r.total_revenue / 100,
      billCount: r.bill_count,
      voidedBillCount: r.voided_bill_count,
      voidedAmount: r.voided_amount / 100,
    });
  }

  styleHeaderRow(sheet);
  sheet.getCell('D1').note =
    'Total Revenue excludes voided bills (matches the on-screen Reports tab). See Voided Bill Count / Voided Amount for voided activity in this period.';
  return sheet;
}

/** Builds a formatted ExcelJS workbook from already-fetched row data. Pure formatting — no DB or filesystem access. */
function buildWorkbook({ billItemRows, dailySummaryRows, currencySymbol }) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Restaurant Billing App';
  workbook.created = new Date();
  buildBillItemsSheet(workbook, billItemRows, currencySymbol);
  buildDailySummarySheet(workbook, dailySummaryRows, currencySymbol);
  return workbook;
}

module.exports = { buildWorkbook };
