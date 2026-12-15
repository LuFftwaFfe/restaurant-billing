const { getDb } = require('./database');
const menuRepository = require('./menuRepository');
const settingsRepository = require('./settingsRepository');
const { getBusinessDate } = require('./cashRepository');

const VALID_PAYMENT_METHODS = ['cash', 'upi'];
const VALID_ORDER_TYPES = ['dine_in', 'parcel'];

/**
 * Indian financial year (Apr 1 - Mar 31) for a given moment, computed
 * against IST (not UTC) so a bill made shortly after UTC midnight (still
 * the previous day/FY in India) is classified correctly. Mirrors the CASE
 * expression in migrations/011_bill_financial_year.sql exactly — the two
 * must always agree on FY boundaries.
 */
function getFinancialYear(date) {
  const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
  const ist = new Date(date.getTime() + IST_OFFSET_MS);
  const year = ist.getUTCFullYear();
  const month = ist.getUTCMonth(); // 0 = Jan ... 3 = Apr
  const startYear = month >= 3 ? year : year - 1;
  const endYearShort = String((startYear + 1) % 100).padStart(2, '0');
  return `${startYear}-${endYearShort}`;
}

/**
 * Back-calculates the pre-GST taxable value and CGST/SGST amounts OUT OF an
 * existing tax-inclusive grandTotal (paise) — grandTotal itself never
 * changes. Rates are percentage strings, e.g. "2.5". All math is done in
 * scaled integers (rate * 1000) so results are exact, and the three outputs
 * are guaranteed to add back up to grandTotal exactly:
 *   taxableValue + cgstAmount + sgstAmount === grandTotal
 */
function computeGstBreakdown(grandTotal, cgstRateStr, sgstRateStr) {
  const cgstRateScaled = Math.round(parseFloat(cgstRateStr || '0') * 1000) || 0;
  const sgstRateScaled = Math.round(parseFloat(sgstRateStr || '0') * 1000) || 0;
  const combinedRateScaled = cgstRateScaled + sgstRateScaled;

  if (combinedRateScaled <= 0) {
    return { taxableValue: grandTotal, cgstAmount: 0, sgstAmount: 0 };
  }

  const taxableValue = Math.round((grandTotal * 100000) / (100000 + combinedRateScaled));
  const totalTax = grandTotal - taxableValue;
  const cgstAmount = Math.round((totalTax * cgstRateScaled) / combinedRateScaled);
  const sgstAmount = totalTax - cgstAmount;

  return { taxableValue, cgstAmount, sgstAmount };
}

/**
 * Creates a bill from a cart of {menuItemId, quantity}.
 * Prices are always re-looked-up from the current menu_items table (never
 * trusted from the renderer) and snapshotted onto bill_items so later menu
 * edits never rewrite historical bills. Bill number + inserts happen inside
 * one transaction. Bill numbers reset each financial year (see
 * getFinancialYear) and are unique per (financial_year, bill_number).
 *
 * orderType ('dine_in' | 'parcel') only records what kind of sale this was —
 * it has no effect on the bill itself. Whether a receipt is printed is the
 * caller's decision (see ipc/orderHandlers.js): parcel orders go through
 * order:submitAndPrint, dine-in orders through order:create, which saves
 * without touching the printer.
 */
function createBill(items, paymentMethod, orderType) {
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error('Cannot create a bill with an empty order.');
  }
  if (!VALID_PAYMENT_METHODS.includes(paymentMethod)) {
    throw new Error('Select a payment method (Cash or UPI) before generating the bill.');
  }
  if (!VALID_ORDER_TYPES.includes(orderType)) {
    throw new Error('Select an order type (Dine-In or Parcel) before generating the bill.');
  }

  const db = getDb();
  const businessDate = getBusinessDate();
  const settings = settingsRepository.getAll();
  const gstEnabled = settings.gst_enabled === '1';
  const cgstRateStr = settings.cgst_rate || '0';
  const sgstRateStr = settings.sgst_rate || '0';

  const run = db.transaction((cartItems) => {
    const financialYear = getFinancialYear(new Date());
    const nextBillNumberRow = db
      .prepare('SELECT COALESCE(MAX(bill_number), 0) + 1 AS next FROM bills WHERE financial_year = ?')
      .get(financialYear);
    const billNumber = nextBillNumberRow.next;

    let subtotal = 0;
    const resolvedItems = cartItems.map(({ menuItemId, quantity }) => {
      if (!Number.isInteger(quantity) || quantity <= 0) {
        throw new Error('Quantity must be a positive integer.');
      }
      const menuItem = menuRepository.getByIdWithCategory(menuItemId);
      if (!menuItem || !menuItem.is_active) {
        throw new Error(`Menu item ${menuItemId} is not available.`);
      }
      // Re-checked here rather than trusted from the renderer: a screen left
      // open since before the item was marked exhausted would otherwise still
      // bill it.
      if (menuRepository.isStockedOut(menuItemId, businessDate)) {
        throw new Error(`"${menuItem.name}" is marked out of stock for today.`);
      }
      // The last line of defence for an unpriced item, and the only one that
      // counts. The renderer refuses to put one in the cart, but the renderer
      // is not trusted here for the same reason prices are re-looked-up rather
      // than accepted from it: the cart travels as {menuItemId, quantity} and
      // carries no price at all, so a screen left open since before the owner
      // blanked a price would otherwise reach this line with price null.
      //
      // Without this, `null * quantity` is 0 in JavaScript -- the item lands
      // in the subtotal for nothing, and only bill_items.unit_price NOT NULL
      // stops the bill, with raw SQLite text on the counter screen.
      if (menuItem.price == null) {
        throw new Error(
          `"${menuItem.name}" has no price set yet, so it cannot be billed. ` +
            `Set its price in the Menu tab, then add it to the order again.`
        );
      }
      const lineTotal = menuItem.price * quantity;
      subtotal += lineTotal;
      return {
        menuItemId: menuItem.id,
        itemName: menuItem.name,
        itemNameTa: menuItem.name_ta || null,
        unitPrice: menuItem.price,
        quantity,
        lineTotal,
        mealPeriod: menuItem.meal_period,
      };
    });

    // A bill can only contain items from one meal period — never a mix of
    // breakfast/lunch/dinner items. The renderer already prevents this at
    // the point of adding to the cart, but this is re-validated here since
    // the backend never trusts renderer-submitted data.
    const distinctMealPeriods = new Set(resolvedItems.map((i) => i.mealPeriod));
    if (distinctMealPeriods.size > 1) {
      const found = [...distinctMealPeriods].map((p) => p || 'unknown').join(', ');
      throw new Error(`A bill can only contain items from one meal period. Found: ${found}.`);
    }
    const billMealPeriod = resolvedItems[0].mealPeriod;

    const grandTotal = subtotal; // tax-inclusive; never changed by GST breakdown below

    const gstBreakdown = gstEnabled
      ? computeGstBreakdown(grandTotal, cgstRateStr, sgstRateStr)
      : { taxableValue: null, cgstAmount: null, sgstAmount: null };
    const cgstRateToStore = gstEnabled ? cgstRateStr : null;
    const sgstRateToStore = gstEnabled ? sgstRateStr : null;

    const billResult = db
      .prepare(
        `INSERT INTO bills (bill_number, financial_year, subtotal, grand_total, payment_method, meal_period,
                             order_type, cgst_rate, sgst_rate, taxable_value, cgst_amount, sgst_amount)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        billNumber,
        financialYear,
        subtotal,
        grandTotal,
        paymentMethod,
        billMealPeriod,
        orderType,
        cgstRateToStore,
        sgstRateToStore,
        gstBreakdown.taxableValue,
        gstBreakdown.cgstAmount,
        gstBreakdown.sgstAmount
      );
    const billId = billResult.lastInsertRowid;

    const insertItem = db.prepare(
      `INSERT INTO bill_items (bill_id, menu_item_id, item_name, item_name_ta, unit_price, quantity, line_total, meal_period)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const item of resolvedItems) {
      insertItem.run(
        billId,
        item.menuItemId,
        item.itemName,
        item.itemNameTa,
        item.unitPrice,
        item.quantity,
        item.lineTotal,
        item.mealPeriod
      );
    }

    return billId;
  });

  const billId = run(items);
  return getBillWithItems(billId);
}

function getBillWithItems(billId) {
  const db = getDb();
  const bill = db.prepare('SELECT * FROM bills WHERE id = ?').get(billId);
  if (!bill) return null;
  const lineItems = db
    .prepare('SELECT * FROM bill_items WHERE bill_id = ? ORDER BY id')
    .all(billId);
  return { ...bill, items: lineItems };
}

/** Read-only peek at the bill number the next createBill() call will assign, for display before checkout. */
function getNextBillNumber() {
  const db = getDb();
  const financialYear = getFinancialYear(new Date());
  const row = db
    .prepare('SELECT COALESCE(MAX(bill_number), 0) + 1 AS next FROM bills WHERE financial_year = ?')
    .get(financialYear);
  return row.next;
}

function incrementPrintCount(billId) {
  const db = getDb();
  db.prepare('UPDATE bills SET print_count = print_count + 1 WHERE id = ?').run(
    billId
  );
}

/**
 * Voids a bill (order mistake, wrong items, etc) by marking it status
 * 'voided' and recording why/when — the bill and its line items are never
 * deleted, so it stays in history for audit. Voided bills are excluded from
 * reports (see reportsRepository.dateRangeClause) and cannot be reprinted or
 * re-voided (guarded below); use unvoidBill to reverse a mistaken void.
 * bill_number is never reused for a later bill (computed fresh via MAX+1).
 */
function voidBill(billId, reason) {
  const db = getDb();
  const bill = getBillWithItems(billId);
  if (!bill) throw new Error(`Bill ${billId} not found.`);
  if (bill.status === 'voided') {
    throw new Error(`Bill ${billId} is already voided.`);
  }
  if (!reason || !String(reason).trim()) {
    throw new Error('A void reason is required.');
  }
  db.prepare(
    `UPDATE bills SET status = 'voided', void_reason = ?, voided_at = datetime('now') WHERE id = ?`
  ).run(reason, billId);
  return { success: true, billNumber: bill.bill_number };
}

/**
 * Reverses a mistaken void: restores the bill to 'completed' so it counts
 * again in history/reports and can be reprinted. void_reason/voided_at are
 * deliberately left in place as an audit trail of the past void — whether a
 * bill is *currently* voided is always determined by status, not by the
 * presence of these fields. Only valid on a currently-voided bill.
 */
function unvoidBill(billId) {
  const db = getDb();
  const bill = getBillWithItems(billId);
  if (!bill) throw new Error(`Bill ${billId} not found.`);
  if (bill.status !== 'voided') {
    throw new Error(`Bill ${billId} is not voided.`);
  }
  db.prepare(`UPDATE bills SET status = 'completed' WHERE id = ?`).run(billId);
  return { success: true, billNumber: bill.bill_number };
}

module.exports = {
  createBill,
  getBillWithItems,
  getNextBillNumber,
  incrementPrintCount,
  voidBill,
  unvoidBill,
};
