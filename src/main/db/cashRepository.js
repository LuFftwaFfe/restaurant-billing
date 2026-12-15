const { getDb } = require('./database');

/**
 * Physical cash reconciliation, per meal session. See migrations/014_cash_balance.sql
 * for the model. In short, for each session of a day:
 *
 *   opening = counted denominations
 *   closing = opening + cash_collected - handed_over
 *
 * and the next session's counted opening is expected to equal that closing.
 * Breakfast is exempt: days do not chain into one another.
 */

const MEAL_PERIODS = ['breakfast', 'lunch', 'dinner'];

/** Denomination columns and their rupee face value. Coins are handled separately. */
const NOTE_COLUMNS = [
  { column: 'note_500', value: 500 },
  { column: 'note_200', value: 200 },
  { column: 'note_100', value: 100 },
  { column: 'note_50', value: 50 },
  { column: 'note_20', value: 20 },
  { column: 'note_10', value: 10 },
];

/**
 * IST offset applied inside SQLite. bills.created_at is stored UTC
 * (datetime('now')), so the business date has to be shifted before being
 * compared against a 'YYYY-MM-DD' the counter thinks in.
 *
 * This must agree with getBusinessDate() below, and with the IST offset
 * orderRepository.getFinancialYear applies in JS — all three describe the
 * same day boundary. (reportsRepository still groups on the raw UTC date;
 * the two only diverge between 00:00 and 05:29 IST, when the shop is shut.)
 */
const IST_DATE_EXPR = "date(created_at, '+5 hours', '+30 minutes')";

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/** Today's business date in IST as 'YYYY-MM-DD'. */
function getBusinessDate(now = new Date()) {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  return ist.toISOString().slice(0, 10);
}

function assertMealPeriod(mealPeriod) {
  if (!MEAL_PERIODS.includes(mealPeriod)) {
    throw new Error(`Invalid meal period "${mealPeriod}". Use breakfast, lunch, or dinner.`);
  }
}

function assertBusinessDate(businessDate) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(businessDate || ''))) {
    throw new Error(`Invalid business date "${businessDate}". Expected YYYY-MM-DD.`);
  }
}

/** The session that must reconcile into this one, or null for breakfast. */
function previousMealPeriod(mealPeriod) {
  const index = MEAL_PERIODS.indexOf(mealPeriod);
  return index > 0 ? MEAL_PERIODS[index - 1] : null;
}

function toWholeCount(value, label) {
  const count = Number(value ?? 0);
  if (!Number.isInteger(count) || count < 0) {
    throw new Error(`${label} must be a whole number of notes, not "${value}".`);
  }
  return count;
}

function toPaiseAmount(value, label) {
  const paise = Number(value ?? 0);
  if (!Number.isInteger(paise) || paise < 0) {
    throw new Error(`${label} must be a positive whole amount.`);
  }
  return paise;
}

/**
 * Recomputes the opening float from counted denominations. The renderer sends
 * counts, never a total — the same reason orderRepository re-looks-up prices
 * rather than trusting a cart's arithmetic.
 */
function normaliseDenominations(denominations = {}) {
  const counts = {};
  let openingAmount = 0;

  for (const { column, value } of NOTE_COLUMNS) {
    const count = toWholeCount(denominations[column], `Rs. ${value} note count`);
    counts[column] = count;
    openingAmount += count * value * 100; // face value is rupees; store paise
  }

  counts.coins_amount = toPaiseAmount(denominations.coins_amount, 'Coins amount');
  openingAmount += counts.coins_amount;

  return { counts, openingAmount };
}

/** Cash and UPI taken during one session, excluding voided bills. */
function getCollected(businessDate, mealPeriod) {
  assertBusinessDate(businessDate);
  assertMealPeriod(mealPeriod);
  const db = getDb();

  const rows = db
    .prepare(
      `SELECT payment_method, COALESCE(SUM(grand_total), 0) AS total
         FROM bills
        WHERE status != 'voided'
          AND meal_period = :mealPeriod
          AND ${IST_DATE_EXPR} = :businessDate
        GROUP BY payment_method`
    )
    .all({ businessDate, mealPeriod });

  const collected = { cash: 0, upi: 0 };
  for (const row of rows) {
    if (row.payment_method === 'cash') collected.cash = row.total;
    if (row.payment_method === 'upi') collected.upi = row.total;
  }
  return collected;
}

function getSession(businessDate, mealPeriod) {
  const db = getDb();
  return db
    .prepare('SELECT * FROM cash_sessions WHERE business_date = ? AND meal_period = ?')
    .get(businessDate, mealPeriod);
}

/**
 * Everything the Cash Balance screen renders for one day: each session's saved
 * row (or null), plus live collected figures.
 *
 * A closed session reports the cash_collected snapshotted at close time, not
 * the live figure — a bill voided afterwards must not silently rewrite a
 * reconciliation that was already signed off. `liveCash` is still returned
 * alongside so a later divergence stays visible rather than hidden.
 */
function getDay(businessDate = getBusinessDate()) {
  assertBusinessDate(businessDate);

  const sessions = MEAL_PERIODS.map((mealPeriod) => {
    const session = getSession(businessDate, mealPeriod) || null;
    const live = getCollected(businessDate, mealPeriod);
    const isClosed = session && session.status === 'closed';

    return {
      mealPeriod,
      session,
      cashCollected: isClosed ? session.cash_collected : live.cash,
      upiCollected: isClosed ? session.upi_collected : live.upi,
      liveCash: live.cash,
      liveUpi: live.upi,
      expectedOpening: expectedOpeningFor(businessDate, mealPeriod),
    };
  });

  return {
    businessDate,
    sessions,
    dayClosing: {
      row: getDayClosing(businessDate),
      edits: listDayClosingEdits(businessDate),
    },
  };
}

/**
 * The closing this session's counted opening should match, or null when there
 * is nothing to reconcile against — breakfast, or a previous session that was
 * never closed.
 */
function expectedOpeningFor(businessDate, mealPeriod) {
  const previous = previousMealPeriod(mealPeriod);
  if (!previous) return null;
  const previousSession = getSession(businessDate, previous);
  if (!previousSession || previousSession.status !== 'closed') return null;
  return previousSession.closing_amount;
}

/**
 * Records (or corrects) the counted opening float for a session.
 *
 * Saving is allowed while the session is open. Once it has been closed the
 * figures lock, and only the owner may change them via editSession — that is
 * what stops a discrepancy being quietly recounted away after handover.
 */
function saveOpening({ businessDate = getBusinessDate(), mealPeriod, denominations }) {
  assertBusinessDate(businessDate);
  assertMealPeriod(mealPeriod);

  const db = getDb();
  const existing = getSession(businessDate, mealPeriod);
  if (existing && existing.status === 'closed') {
    throw new Error(
      `${capitalize(mealPeriod)} is already closed. Only the owner can change a closed session.`
    );
  }

  const { counts, openingAmount } = normaliseDenominations(denominations);
  const expectedOpening = expectedOpeningFor(businessDate, mealPeriod);
  const openingVariance = expectedOpening == null ? 0 : openingAmount - expectedOpening;

  const columns = [...NOTE_COLUMNS.map((n) => n.column), 'coins_amount'];
  const values = columns.map((column) => counts[column]);

  if (existing) {
    db.prepare(
      `UPDATE cash_sessions
          SET ${columns.map((c) => `${c} = ?`).join(', ')},
              opening_amount = ?, expected_opening = ?, opening_variance = ?
        WHERE id = ?`
    ).run(...values, openingAmount, expectedOpening, openingVariance, existing.id);
  } else {
    db.prepare(
      `INSERT INTO cash_sessions
         (business_date, meal_period, ${columns.join(', ')},
          opening_amount, expected_opening, opening_variance)
       VALUES (?, ?, ${columns.map(() => '?').join(', ')}, ?, ?, ?)`
    ).run(businessDate, mealPeriod, ...values, openingAmount, expectedOpening, openingVariance);
  }

  return getSession(businessDate, mealPeriod);
}

/**
 * Records the handover to the owner and closes the session, freezing its
 * collected figures and computing the closing float the next session must
 * count up to.
 */
function closeSession({ businessDate = getBusinessDate(), mealPeriod, handedOver }) {
  assertBusinessDate(businessDate);
  assertMealPeriod(mealPeriod);

  const db = getDb();
  const session = getSession(businessDate, mealPeriod);
  if (!session) {
    throw new Error(`Count the opening cash for ${capitalize(mealPeriod)} before closing it.`);
  }
  if (session.status === 'closed') {
    throw new Error(`${capitalize(mealPeriod)} is already closed.`);
  }

  const handedOverPaise = toPaiseAmount(handedOver, 'Handed over amount');
  const collected = getCollected(businessDate, mealPeriod);
  const inDrawer = session.opening_amount + collected.cash;

  if (handedOverPaise > inDrawer) {
    throw new Error(
      `Cannot hand over more than the drawer holds (${formatPaise(inDrawer)}).`
    );
  }

  const closingAmount = inDrawer - handedOverPaise;

  db.prepare(
    `UPDATE cash_sessions
        SET cash_collected = ?, upi_collected = ?, handed_over = ?, closing_amount = ?,
            status = 'closed', closed_at = datetime('now')
      WHERE id = ?`
  ).run(collected.cash, collected.upi, handedOverPaise, closingAmount, session.id);

  return getSession(businessDate, mealPeriod);
}

/** Fields an owner may correct after a session has closed. */
const EDITABLE_FIELDS = [
  ...NOTE_COLUMNS.map((n) => n.column),
  'coins_amount',
  'handed_over',
];

/**
 * Owner-only correction of a session, recording every changed field in
 * cash_session_edits first. Derived amounts (opening, variance, closing) are
 * always recomputed here rather than accepted from the caller.
 *
 * Sessions downstream of this one are NOT recomputed: their expected_opening
 * was the figure actually in force when they were counted, and rewriting it
 * would erase the very discrepancy that was recorded. The screen surfaces the
 * resulting chain mismatch instead.
 */
function editSession({ sessionId, fields = {}, editedBy }) {
  const db = getDb();
  const session = db.prepare('SELECT * FROM cash_sessions WHERE id = ?').get(sessionId);
  if (!session) throw new Error(`Cash session ${sessionId} not found.`);

  const changes = [];
  for (const [field, rawValue] of Object.entries(fields)) {
    if (!EDITABLE_FIELDS.includes(field)) {
      throw new Error(`Field "${field}" cannot be edited.`);
    }
    const value =
      field === 'coins_amount' || field === 'handed_over'
        ? toPaiseAmount(rawValue, field)
        : toWholeCount(rawValue, field);
    if (value !== session[field]) {
      changes.push({ field, oldValue: session[field], newValue: value });
    }
  }

  if (changes.length === 0) return session;

  const insertEdit = db.prepare(
    `INSERT INTO cash_session_edits (session_id, edited_by, field, old_value, new_value)
     VALUES (?, ?, ?, ?, ?)`
  );

  const run = db.transaction(() => {
    for (const change of changes) {
      insertEdit.run(sessionId, editedBy, change.field, change.oldValue, change.newValue);
      db.prepare(`UPDATE cash_sessions SET ${change.field} = ? WHERE id = ?`).run(
        change.newValue,
        sessionId
      );
    }

    const updated = db.prepare('SELECT * FROM cash_sessions WHERE id = ?').get(sessionId);

    let openingAmount = updated.coins_amount;
    for (const { column, value } of NOTE_COLUMNS) {
      openingAmount += updated[column] * value * 100;
    }
    const openingVariance =
      updated.expected_opening == null ? 0 : openingAmount - updated.expected_opening;

    // Only a closed session has the collected/handed-over figures needed for a
    // closing amount; an open one keeps it null until it is closed.
    const closingAmount =
      updated.status === 'closed'
        ? openingAmount + updated.cash_collected - updated.handed_over
        : null;

    db.prepare(
      `UPDATE cash_sessions
          SET opening_amount = ?, opening_variance = ?, closing_amount = ?
        WHERE id = ?`
    ).run(openingAmount, openingVariance, closingAmount, sessionId);
  });

  run();
  return db.prepare('SELECT * FROM cash_sessions WHERE id = ?').get(sessionId);
}

/* ------------------------------------------------------------------ *
 * End-of-day closing count
 *
 * A single denomination count for the whole day, taken at close. Purely an
 * audit record: nothing here is compared against the session chain, the
 * dinner closing, or sales, and no function above reads this table. Keeping
 * it isolated is the requirement, not an implementation detail.
 * ------------------------------------------------------------------ */

/** Denomination fields of a day closing, in the order they are diffed for the edit log. */
const DAY_CLOSING_FIELDS = [...NOTE_COLUMNS.map((n) => n.column), 'coins_amount'];

function getDayClosing(businessDate = getBusinessDate()) {
  assertBusinessDate(businessDate);
  const db = getDb();
  return (
    db.prepare('SELECT * FROM cash_day_closings WHERE business_date = ?').get(businessDate) || null
  );
}

/**
 * Records or corrects the end-of-day count. Deliberately performs no
 * validation beyond the counts themselves being whole numbers — there is
 * nothing to reconcile against by design.
 *
 * The count stays freely editable, so every change after the first save is
 * written to cash_day_closing_edits. Without that trail a figure that can be
 * silently overwritten would prove nothing later, which is the whole point of
 * keeping it.
 */
function saveDayClosing({ businessDate = getBusinessDate(), denominations, recordedBy }) {
  assertBusinessDate(businessDate);
  const db = getDb();

  const { counts, openingAmount: countedTotal } = normaliseDenominations(denominations);
  const existing = getDayClosing(businessDate);

  if (!existing) {
    db.prepare(
      `INSERT INTO cash_day_closings
         (business_date, ${DAY_CLOSING_FIELDS.join(', ')}, counted_total, recorded_by)
       VALUES (?, ${DAY_CLOSING_FIELDS.map(() => '?').join(', ')}, ?, ?)`
    ).run(businessDate, ...DAY_CLOSING_FIELDS.map((f) => counts[f]), countedTotal, recordedBy);
    return getDayClosing(businessDate);
  }

  const changes = DAY_CLOSING_FIELDS.filter((f) => counts[f] !== existing[f]).map((f) => ({
    field: f,
    oldValue: existing[f],
    newValue: counts[f],
  }));

  if (changes.length === 0) return existing;

  const insertEdit = db.prepare(
    `INSERT INTO cash_day_closing_edits (business_date, edited_by, field, old_value, new_value)
     VALUES (?, ?, ?, ?, ?)`
  );

  db.transaction(() => {
    for (const change of changes) {
      insertEdit.run(businessDate, recordedBy, change.field, change.oldValue, change.newValue);
    }
    db.prepare(
      `UPDATE cash_day_closings
          SET ${DAY_CLOSING_FIELDS.map((f) => `${f} = ?`).join(', ')},
              counted_total = ?, updated_at = datetime('now')
        WHERE business_date = ?`
    ).run(...DAY_CLOSING_FIELDS.map((f) => counts[f]), countedTotal, businessDate);
  })();

  return getDayClosing(businessDate);
}

/** Edit history for a day's closing count, newest first. */
function listDayClosingEdits(businessDate) {
  const db = getDb();
  return db
    .prepare('SELECT * FROM cash_day_closing_edits WHERE business_date = ? ORDER BY id DESC')
    .all(businessDate);
}

/** Edit history for a session, newest first — the owner-facing audit view. */
function listEdits(sessionId) {
  const db = getDb();
  return db
    .prepare('SELECT * FROM cash_session_edits WHERE session_id = ? ORDER BY id DESC')
    .all(sessionId);
}

function capitalize(str) {
  return str ? str.charAt(0).toUpperCase() + str.slice(1) : '';
}

/** Local rupee rendering for error messages only; the UI uses Format.formatMoney. */
function formatPaise(paise) {
  return `Rs. ${(paise / 100).toFixed(2)}`;
}

module.exports = {
  MEAL_PERIODS,
  NOTE_COLUMNS,
  getBusinessDate,
  getCollected,
  getSession,
  getDay,
  saveOpening,
  closeSession,
  editSession,
  listEdits,
  getDayClosing,
  saveDayClosing,
  listDayClosingEdits,
};
