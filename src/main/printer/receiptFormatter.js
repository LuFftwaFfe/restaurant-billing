/**
 * Formats and sends a bill to the given ThermalPrinter instance.
 * Pure-ish: takes a printer builder + bill + settings, drives the builder,
 * and lets the caller decide when to actually execute()/connect.
 *
 * Currency is printed as "Rs." (settings.currency_symbol) rather than the
 * Rupee glyph "₹" — many cheap ESC/POS printers/codepages render "₹" as
 * garbage characters.
 *
 * Item names print in Tamil (via tamilRenderer, an image-based renderer —
 * see tamilImageRenderer.js, since thermal printers can't render Tamil as
 * text) when the item has one; everything else on the receipt stays in
 * English. tableCustom() builds one text-only line and can't hold an image in
 * one of its cells, so a Tamil row is rendered as a single image of the WHOLE
 * row — name and numeric columns together — laid out on the same
 * dots-per-character grid, and prints on one line like an English row does.
 * It used to print as two (a full-width name image, then a text row with a
 * blank Item cell), which wasted a line on every item, since every item on
 * this menu has a Tamil name. Items without one keep the plain text row.
 */
// The cutter blade sits roughly 10-15mm above the print head, so the last
// printed line needs a little feed to clear it before the cut. Fewer than
// this slices through the footer; more just wastes paper. Deliberately not
// using cut()'s own verticalTabAmount, whose CTL_VT is ESC d 4 — a fixed
// 4-line jump, so its minimum non-zero setting already feeds 4.
const FEED_LINES_BEFORE_CUT = 3;

/**
 * Column widths in whole characters.
 *
 * tableCustom's fractional `width` option is unusable: it computes
 * `cellWidth = config.width * width` without rounding and then pads with
 * `for (j = 0; j < spaces; j++)` on a fractional `spaces`, which rounds up —
 * so the old 0.45/0.15/0.2/0.2 split emitted 33 characters onto a 32-column
 * roll and wrapped every row. Worse, a 7-character amount like "1500.00"
 * exceeded its 6.4-wide cell and got sliced to "1500." with the remainder
 * pushed onto a second line. Integer `cols` avoids both.
 *
 * Item absorbs the remainder so the columns always total exactly the paper
 * width, on a 58mm (32 col) or 80mm (48 col) roll alike.
 */
function customerColumns(totalWidth) {
  const qty = 3;
  // Both numeric columns are one wider than the longest realistic value
  // ("9999.00" is 7 chars), so a right-aligned figure always keeps at least
  // one space from the column to its left instead of running into it.
  const rate = 8;
  const amount = 8;
  return { item: totalWidth - qty - rate - amount, qty, rate, amount };
}

function kitchenColumns(totalWidth) {
  const qty = 8;
  return { item: totalWidth - qty, qty };
}

/**
 * Font sizes (px) for the Tamil row images, per slip. Counter staff could not
 * read names at the renderer's 22px default. Names that would overflow their
 * column still shrink to stay on one line; on the 204-item menu 22 names do so
 * on the parcel slip and 6 on the kitchen slip, none ending smaller than 22px.
 * Numeric sizes are capped by the columns: "9999.00" at 22px monospace is
 * ~85px, leaving a visible gap inside the 96px Rate/Amt cells on 80mm paper.
 * At 24px adjacent amounts ran together.
 */
const CUSTOMER_ROW_SIZES = { name: 28, numeric: 22 };
// Kitchen has a 40-char name column and an 8-char Qty column, so both can go bigger.
const KITCHEN_ROW_SIZES = { name: 32, numeric: 28 };

/** Feeds just enough to clear the cutter, then cuts with no extra feed of its own. */
function feedAndCut(printer) {
  for (let i = 0; i < FEED_LINES_BEFORE_CUT; i++) {
    printer.newLine();
  }
  printer.cut({ verticalTabAmount: 0 });
}

function formatMoney(paise, currencySymbol) {
  const rupees = (paise / 100).toFixed(2);
  return `${currencySymbol} ${rupees}`;
}

function formatDateTime(isoLikeString) {
  // created_at is stored as SQLite 'datetime(now)' -> 'YYYY-MM-DD HH:MM:SS' (UTC)
  const d = new Date(isoLikeString.replace(' ', 'T') + 'Z');
  return d.toLocaleString('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

function formatBillNumber(billNumber) {
  return '#' + String(billNumber).padStart(5, '0');
}

/**
 * Bills predating the order_type column read as 'parcel' (migration 013
 * backfills them), so this never has an unknown case to render.
 */
function formatOrderType(orderType) {
  return orderType === 'dine_in' ? 'DINE-IN' : 'PARCEL';
}

/** Renders a whole row to a PNG buffer, or null on any failure/absence — callers fall back to the English text row so a render problem never aborts the whole print. */
async function renderTamilRowOrNull(tamilRenderer, itemNameTa, cells, sizes) {
  if (!itemNameTa) return null;
  try {
    return await tamilRenderer.renderRow(cells, sizes);
  } catch {
    return null;
  }
}

/**
 * Customer-facing copy: business header, bill meta, itemized table, GST
 * breakdown (when the bill has one — see orderRepository.createBill; GST-
 * disabled and pre-GST-migration bills fall back to a flat Subtotal/TOTAL),
 * and the total actually charged (grand_total, unchanged either way).
 */
async function buildCustomerCopy(printer, bill, settings, tamilRenderer) {
  const currencySymbol = settings.currency_symbol || 'Rs.';

  printer.alignCenter();
  printer.bold(true);
  printer.println(settings.business_name || 'Restaurant');
  printer.bold(false);
  if (settings.address_line) {
    printer.println(settings.address_line);
  }
  if (settings.phone) {
    printer.println(`Ph: ${settings.phone}`);
  }
  if (settings.gstin) {
    printer.println(`GSTIN: ${settings.gstin}`);
  }
  printer.drawLine();

  printer.alignLeft();
  printer.println(`Bill #: ${formatBillNumber(bill.bill_number)}`);
  printer.println(`Date: ${formatDateTime(bill.created_at)}`);
  printer.println(`Type: ${formatOrderType(bill.order_type)}`);
  printer.println(`Payment: ${bill.payment_method === 'upi' ? 'UPI' : 'Cash'}`);
  printer.drawLine();

  const cols = customerColumns(printer.getWidth());

  printer.tableCustom([
    { text: 'Item', align: 'LEFT', cols: cols.item },
    { text: 'Qty', align: 'CENTER', cols: cols.qty },
    { text: 'Rate', align: 'RIGHT', cols: cols.rate },
    { text: 'Amt', align: 'RIGHT', cols: cols.amount },
  ]);

  for (const item of bill.items) {
    const numericCells = [
      { text: String(item.quantity), align: 'CENTER', cols: cols.qty },
      { text: (item.unit_price / 100).toFixed(2), align: 'RIGHT', cols: cols.rate },
      { text: (item.line_total / 100).toFixed(2), align: 'RIGHT', cols: cols.amount },
    ];
    const tamilRowPng = await renderTamilRowOrNull(tamilRenderer, item.item_name_ta, [
      { text: item.item_name_ta, align: 'LEFT', cols: cols.item, tamil: true },
      ...numericCells,
    ], CUSTOMER_ROW_SIZES);
    if (tamilRowPng) {
      await printer.printImageBuffer(tamilRowPng);
      continue;
    }
    // No Tamil name, or the render failed — the English text row covers both.
    printer.tableCustom([
      { text: truncate(item.item_name, cols.item), align: 'LEFT', cols: cols.item },
      ...numericCells,
    ]);
  }

  printer.drawLine();
  if (bill.taxable_value != null) {
    printer.leftRight('Taxable Value', formatMoney(bill.taxable_value, currencySymbol));
    printer.leftRight(`CGST @ ${bill.cgst_rate}%`, formatMoney(bill.cgst_amount, currencySymbol));
    printer.leftRight(`SGST @ ${bill.sgst_rate}%`, formatMoney(bill.sgst_amount, currencySymbol));
  } else {
    printer.leftRight('Subtotal', formatMoney(bill.subtotal, currencySymbol));
  }
  printer.bold(true);
  printer.leftRight('TOTAL', formatMoney(bill.grand_total, currencySymbol));
  printer.bold(false);
  printer.drawLine();

  printer.alignCenter();
  if (settings.footer_message) {
    printer.println(settings.footer_message);
  }
  feedAndCut(printer);
}

/**
 * Owner/kitchen copy: no prices, no GST, no customer info — just enough to
 * match this slip back to the order (bill number + time) and track what's
 * been prepared (item name + qty).
 */
async function buildOwnerCopy(printer, bill, settings, tamilRenderer) {
  printer.alignCenter();
  printer.bold(true);
  printer.println('KITCHEN COPY');
  printer.bold(false);
  printer.drawLine();

  printer.alignLeft();
  printer.println(`Bill #: ${formatBillNumber(bill.bill_number)}`);
  printer.println(`Time: ${formatDateTime(bill.created_at)}`);
  // Bold: packed-vs-plated changes how the kitchen handles the order, so it
  // needs to survive a glance at a slip pinned to the pass.
  printer.bold(true);
  printer.println(formatOrderType(bill.order_type));
  printer.bold(false);
  printer.drawLine();

  const cols = kitchenColumns(printer.getWidth());

  printer.tableCustom([
    { text: 'Item', align: 'LEFT', cols: cols.item },
    { text: 'Qty', align: 'CENTER', cols: cols.qty },
  ]);
  for (const item of bill.items) {
    const qtyCell = { text: String(item.quantity), align: 'CENTER', cols: cols.qty };
    const tamilRowPng = await renderTamilRowOrNull(tamilRenderer, item.item_name_ta, [
      { text: item.item_name_ta, align: 'LEFT', cols: cols.item, tamil: true },
      qtyCell,
    ], KITCHEN_ROW_SIZES);
    if (tamilRowPng) {
      await printer.printImageBuffer(tamilRowPng);
      continue;
    }
    printer.tableCustom([
      { text: truncate(item.item_name, cols.item), align: 'LEFT', cols: cols.item },
      qtyCell,
    ]);
  }

  feedAndCut(printer);
}

/**
 * Clips a name to fit its column. Uses a plain '.' rather than the '…'
 * ellipsis, which has no representation in the ESC/POS code page and prints
 * as a stray character on the receipt.
 */
function truncate(text, maxLen) {
  if (!text) return '';
  return text.length > maxLen ? text.slice(0, maxLen - 1) + '.' : text;
}

module.exports = { buildCustomerCopy, buildOwnerCopy, formatMoney, formatDateTime, formatBillNumber, formatOrderType };
