const { getDb } = require('./database');

/**
 * Lists past bills, most recent first, with optional filters.
 * filters: { fromDate, toDate (YYYY-MM-DD), billNumber, status, orderType, limit, offset }
 * status: 'active' (default — excludes voided bills, i.e. current behavior),
 * 'voided' (only voided bills), or 'all' (no status filtering — both).
 * Voided bills are soft-deleted (see orderRepository.voidBill/unvoidBill)
 * and remain in this table forever; status controls whether they show here.
 * orderType: 'dine_in' or 'parcel' to narrow to one kind of sale; omitted
 * (or any falsy value) means both, which is the default.
 */
function list(filters = {}) {
  const db = getDb();
  const { fromDate, toDate, billNumber, status = 'active', orderType, limit = 100, offset = 0 } = filters;

  const clauses = [];
  const params = {};

  if (fromDate) {
    clauses.push("date(b.created_at) >= date(:fromDate)");
    params.fromDate = fromDate;
  }
  if (toDate) {
    clauses.push("date(b.created_at) <= date(:toDate)");
    params.toDate = toDate;
  }
  if (billNumber) {
    clauses.push('b.bill_number = :billNumber');
    params.billNumber = billNumber;
  }
  if (orderType) {
    clauses.push('b.order_type = :orderType');
    params.orderType = orderType;
  }

  if (status === 'active') {
    clauses.push("b.status != 'voided'");
  } else if (status === 'voided') {
    clauses.push("b.status = 'voided'");
  } else if (status !== 'all') {
    throw new Error(`Invalid status filter "${status}". Use active, voided, or all.`);
  }

  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

  const rows = db
    .prepare(
      `SELECT b.id, b.bill_number, b.created_at, b.grand_total, b.print_count, b.payment_method, b.status,
              b.void_reason, b.voided_at, b.order_type,
              (SELECT COUNT(*) FROM bill_items bi WHERE bi.bill_id = b.id) AS item_count
       FROM bills b
       ${where}
       ORDER BY b.created_at DESC, b.id DESC
       LIMIT :limit OFFSET :offset`
    )
    .all({ ...params, limit, offset });

  return rows;
}

function getWithItems(billId) {
  const db = getDb();
  const bill = db.prepare('SELECT * FROM bills WHERE id = ?').get(billId);
  if (!bill) return null;
  const items = db
    .prepare('SELECT * FROM bill_items WHERE bill_id = ? ORDER BY id')
    .all(billId);
  return { ...bill, items };
}

/** How many bills exist — shown in the wipe confirmation so it names a real figure. */
function count() {
  const db = getDb();
  return db.prepare('SELECT COUNT(*) AS c FROM bills').get().c;
}

/**
 * Permanently deletes all sales history. bill_items go with them via
 * ON DELETE CASCADE. Nothing else is touched: the menu, categories, item
 * photos, price history, business/printer settings and both passwords all
 * survive.
 *
 * Bill numbering needs no reset — orderRepository derives the next number as
 * COALESCE(MAX(bill_number), 0) + 1 within the financial year, so an empty
 * bills table restarts at 1 by itself.
 */
function clearSalesHistory() {
  const db = getDb();
  const deleted = count();
  db.transaction(() => {
    db.prepare('DELETE FROM bills').run();
  })();
  return { deleted };
}

module.exports = { list, getWithItems, count, clearSalesHistory };
