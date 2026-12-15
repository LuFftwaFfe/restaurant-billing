const { getDb } = require('./database');

// Whitelisted period expressions — never interpolate a raw granularity
// string into SQL; only these fixed, known-safe expressions are allowed.
const PERIOD_EXPR = {
  day: "date(b.created_at)",
  week: "strftime('%Y-W%W', b.created_at)",
  month: "strftime('%Y-%m', b.created_at)",
  year: "strftime('%Y', b.created_at)",
};

function periodExprFor(granularity) {
  const expr = PERIOD_EXPR[granularity];
  if (!expr) {
    throw new Error(`Invalid granularity "${granularity}". Use day, week, month, or year.`);
  }
  return expr;
}

function dateOnlyClauses(fromDate, toDate, params) {
  const clauses = [];
  if (fromDate) {
    clauses.push('date(b.created_at) >= date(:fromDate)');
    params.fromDate = fromDate;
  }
  if (toDate) {
    clauses.push('date(b.created_at) <= date(:toDate)');
    params.toDate = toDate;
  }
  return clauses;
}

function dateRangeClause(fromDate, toDate, params) {
  // Voided bills are soft-deleted (status='voided') and must never appear in
  // reports/totals — excluded unconditionally, independent of date filters.
  const clauses = ["b.status != 'voided'", ...dateOnlyClauses(fromDate, toDate, params)];
  return `WHERE ${clauses.join(' AND ')}`;
}

/**
 * Units sold and revenue per menu item, grouped by period AND meal period.
 * Split by meal period because the same item name (e.g. "Masala Dosai") can
 * exist as two separate menu items — one under Breakfast, one under Dinner —
 * and would otherwise be summed together indistinguishably.
 * Returns rows: { period, item_name, meal_period, total_qty, total_revenue }
 * meal_period is 'unknown' for bills predating meal-period tracking.
 */
function itemSales({ granularity = 'day', fromDate, toDate } = {}) {
  const db = getDb();
  const periodExpr = periodExprFor(granularity);
  const params = {};
  const where = dateRangeClause(fromDate, toDate, params);

  return db
    .prepare(
      `SELECT ${periodExpr} AS period, bi.item_name,
              COALESCE(bi.meal_period, 'unknown') AS meal_period,
              SUM(bi.quantity) AS total_qty,
              SUM(bi.line_total) AS total_revenue
       FROM bill_items bi
       JOIN bills b ON b.id = bi.bill_id
       ${where}
       GROUP BY period, bi.item_name, bi.meal_period
       ORDER BY period DESC, total_qty DESC`
    )
    .all(params);
}

/**
 * Revenue per period, split by payment method AND meal period — a bill can
 * only contain items from one meal period, so this is unambiguous.
 * Returns rows: { period, payment_method, meal_period, total_revenue, bill_count }
 * meal_period is 'unknown' for bills predating meal-period tracking.
 */
function revenue({ granularity = 'day', fromDate, toDate } = {}) {
  const db = getDb();
  const periodExpr = periodExprFor(granularity);
  const params = {};
  const where = dateRangeClause(fromDate, toDate, params);

  return db
    .prepare(
      `SELECT ${periodExpr} AS period, b.payment_method,
              COALESCE(b.meal_period, 'unknown') AS meal_period,
              SUM(b.grand_total) AS total_revenue,
              COUNT(*) AS bill_count
       FROM bills b
       ${where}
       GROUP BY period, b.payment_method, meal_period
       ORDER BY period DESC`
    )
    .all(params);
}

/**
 * Rupee total of bills voided with reason 'Unpaid' (order served but never
 * paid for), grouped by period AND meal period — same shape as revenue()
 * minus the payment_method dimension, since an unpaid bill has no payment
 * method. Bills voided for other reasons (e.g. 'Wrong order') are excluded.
 * Returns rows: { period, meal_period, total_amount }
 * meal_period is 'unknown' for bills predating meal-period tracking.
 */
function unpaidSummary({ granularity = 'day', fromDate, toDate } = {}) {
  const db = getDb();
  const periodExpr = periodExprFor(granularity);
  const params = {};
  const clauses = [
    "b.status = 'voided'",
    "b.void_reason = 'Unpaid'",
    ...dateOnlyClauses(fromDate, toDate, params),
  ];
  const where = `WHERE ${clauses.join(' AND ')}`;

  return db
    .prepare(
      `SELECT ${periodExpr} AS period,
              COALESCE(b.meal_period, 'unknown') AS meal_period,
              SUM(b.grand_total) AS total_amount
       FROM bills b
       ${where}
       GROUP BY period, meal_period
       ORDER BY period DESC`
    )
    .all(params);
}

/**
 * Bill-item-level rows for the Excel export's detail sheet, joined up to
 * the parent bill and (nullable) menu item/category. UNLIKE itemSales/
 * revenue/unpaidSummary, this intentionally does NOT exclude voided bills
 * — the export shows everything, with Status/Void Reason columns, even
 * though voided bills are hidden from the on-screen Reports tables.
 * menu_item_id can be NULL (ON DELETE SET NULL when a menu item is
 * removed), so menu_items/categories are LEFT JOINed — category_name will
 * be blank for items whose menu item no longer resolves.
 * Returns raw rows: { bill_number, created_at, payment_method, status,
 * void_reason, voided_at, print_count, bill_subtotal, bill_grand_total,
 * item_name, meal_period, quantity, unit_price, line_total, category_name }
 */
function exportBillItems({ fromDate, toDate } = {}) {
  const db = getDb();
  const params = {};
  const clauses = dateOnlyClauses(fromDate, toDate, params);
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

  return db
    .prepare(
      `SELECT b.bill_number, b.created_at, b.payment_method, b.status,
              b.void_reason, b.voided_at, b.print_count,
              b.subtotal AS bill_subtotal, b.grand_total AS bill_grand_total,
              bi.item_name, COALESCE(bi.meal_period, b.meal_period) AS meal_period,
              bi.quantity, bi.unit_price, bi.line_total,
              c.name AS category_name
       FROM bill_items bi
       JOIN bills b ON b.id = bi.bill_id
       LEFT JOIN menu_items mi ON mi.id = bi.menu_item_id
       LEFT JOIN categories c ON c.id = mi.category_id
       ${where}
       ORDER BY b.created_at ASC, b.id ASC, bi.id ASC`
    )
    .all(params);
}

/**
 * Per-day rollup for the Excel export's summary sheet. Cash/UPI/Total
 * Revenue and Bill Count are computed from ACTIVE (non-voided) bills only —
 * same semantics as the on-screen revenue() report, so "Total Revenue"
 * here means the same thing it means everywhere else in the app. Voided
 * activity is NOT folded into Total Revenue (would misleadingly inflate
 * it); instead it's surfaced separately via voided_bill_count/voided_amount
 * so it's visible without corrupting the "real revenue" figure.
 * Returns rows: { day, cash_revenue, upi_revenue, total_revenue,
 * bill_count, voided_bill_count, voided_amount }
 */
function exportDailySummary({ fromDate, toDate } = {}) {
  const db = getDb();
  const params = {};
  const clauses = dateOnlyClauses(fromDate, toDate, params);
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

  return db
    .prepare(
      `SELECT date(b.created_at) AS day,
              SUM(CASE WHEN b.status != 'voided' AND b.payment_method = 'cash' THEN b.grand_total ELSE 0 END) AS cash_revenue,
              SUM(CASE WHEN b.status != 'voided' AND b.payment_method = 'upi' THEN b.grand_total ELSE 0 END) AS upi_revenue,
              SUM(CASE WHEN b.status != 'voided' THEN b.grand_total ELSE 0 END) AS total_revenue,
              COUNT(CASE WHEN b.status != 'voided' THEN 1 END) AS bill_count,
              COUNT(CASE WHEN b.status = 'voided' THEN 1 END) AS voided_bill_count,
              SUM(CASE WHEN b.status = 'voided' THEN b.grand_total ELSE 0 END) AS voided_amount
       FROM bills b
       ${where}
       GROUP BY day
       ORDER BY day ASC`
    )
    .all(params);
}

module.exports = { itemSales, revenue, unpaidSummary, exportBillItems, exportDailySummary };
