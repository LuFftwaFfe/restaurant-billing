const { getDb } = require('./database');

const SELECT_FIELDS = `
  mi.id, mi.serial_no, mi.name, mi.name_ta, mi.price, mi.image_path, mi.category_id,
  c.name AS category_name, c.meal_period
`;
const FROM_JOIN = 'FROM menu_items mi LEFT JOIN categories c ON c.id = mi.category_id';

function listActive() {
  const db = getDb();
  return db
    .prepare(
      `SELECT ${SELECT_FIELDS} ${FROM_JOIN}
       WHERE mi.is_active = 1
       ORDER BY c.meal_period, c.name, mi.name`
    )
    .all();
}

function listAll() {
  const db = getDb();
  return db
    .prepare(
      `SELECT ${SELECT_FIELDS}, mi.is_active ${FROM_JOIN}
       ORDER BY c.meal_period, c.name, mi.name`
    )
    .all();
}

/**
 * The Tamil name as stored: trimmed, and null rather than '' when there is
 * none, so "no Tamil name" has one spelling in the database. The receipt
 * printer falls back to the English name on null.
 */
function cleanNameTa(nameTa) {
  if (nameTa === undefined || nameTa === null) return null;
  const trimmed = String(nameTa).trim();
  return trimmed === '' ? null : trimmed;
}

function add({ name, nameTa, price, categoryId, imagePath, serialNo }) {
  const db = getDb();
  validate({ name, price, categoryId, serialNo });

  const run = db.transaction(() => {
    // Inside the transaction so the check and the insert cannot be split by
    // another connection slipping in between them.
    assertSerialAvailable(serialNo, null);
    const result = db
      .prepare(
        'INSERT INTO menu_items (name, name_ta, price, category_id, image_path, serial_no) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(name.trim(), cleanNameTa(nameTa), price, categoryId, imagePath || null, serialNo);
    const id = result.lastInsertRowid;
    // No history row for a price that does not exist yet.
    // menu_item_price_history.price is NOT NULL, so a null here would not be
    // recorded as "unpriced" -- it would abort the insert and take the whole
    // add() with it. The timeline is meant to read as "what this item has
    // cost", which an unpriced item has not yet joined; its first real price
    // becomes its first history row, written by update().
    if (price !== null) {
      db.prepare(
        'INSERT INTO menu_item_price_history (menu_item_id, price) VALUES (?, ?)'
      ).run(id, price);
    }
    return id;
  });

  let id;
  try {
    id = run();
  } catch (err) {
    throw translateSerialConflict(err, serialNo);
  }
  return db
    .prepare(`SELECT ${SELECT_FIELDS} ${FROM_JOIN} WHERE mi.id = ?`)
    .get(id);
}

/**
 * swapWith is the id of the item the owner has already been shown and agreed
 * to trade numbers with. It is an id rather than a boolean on purpose: a
 * boolean would mean "swap with whoever holds it at write time", and under a
 * race that could be an item the confirmation dialog never named. The
 * re-check below makes the dialog and the write agree on the same row.
 */
function update({ id, name, nameTa, price, categoryId, imagePath, serialNo, swapWith }) {
  const db = getDb();
  // Read before validating: an undefined serialNo means "this caller isn't
  // touching the number", so validate() has to see the existing one.
  const existing = getById(id);
  if (!existing) throw new Error(`Menu item ${id} not found.`);

  const nextSerial = serialNo !== undefined ? serialNo : existing.serial_no;
  validate({ name, price, categoryId, serialNo: nextSerial });

  const run = db.transaction(() => {
    const clash = findSerialHolder(nextSerial, id);

    if (clash) {
      // Not the row the owner agreed to, or no agreement at all — refuse with
      // the same sentence as before. This is also what catches a stale dialog.
      if (swapWith !== clash.id) throw serialConflictError(nextSerial, clash);

      // A swap is an exchange, and an unnumbered row has nothing to give.
      // Going ahead would write this row's NULL onto the other item and leave
      // it silently unnumbered — legal in SQLite, invisible in the UI, and
      // destructive to a number staff say out loud.
      if (existing.serial_no == null) {
        throw new Error(
          `"${existing.name}" has no serial number of its own, so there is nothing ` +
            `to give "${clash.name}" in exchange for ${nextSerial}. Give this item a ` +
            `free number first, then swap.`
        );
      }

      // Three statements, not two: SQLite has no deferred unique constraints,
      // so whichever row moves first collides with the one still sitting on
      // the number. Parking the other row at NULL is the only legal
      // intermediate state — the partial index skips NULLs and the CHECK
      // admits them (migrations/017_menu_item_serial.sql). The park never
      // escapes this transaction.
      db.prepare('UPDATE menu_items SET serial_no = NULL WHERE id = ?').run(clash.id);
    }

    db.prepare(
      `UPDATE menu_items
       SET name = ?, name_ta = ?, price = ?, category_id = ?, image_path = ?, serial_no = ?,
           updated_at = datetime('now')
       WHERE id = ?`
    ).run(
      name.trim(),
      // undefined = this caller is not touching the Tamil name; keep it.
      nameTa !== undefined ? cleanNameTa(nameTa) : existing.name_ta,
      price,
      categoryId,
      imagePath !== undefined ? imagePath : existing.image_path,
      nextSerial,
      id
    );

    if (clash) {
      db.prepare(
        `UPDATE menu_items SET serial_no = ?, updated_at = datetime('now') WHERE id = ?`
      ).run(existing.serial_no, clash.id);
    }

    // Two conditions, not one. `price !== existing.price` alone would fire on
    // a real -> null transition (the owner blanking a price to rethink it) and
    // try to write a null into a NOT NULL column, failing the save with raw
    // SQLite text. Clearing a price simply adds nothing to the timeline;
    // setting one for the first time (null -> real) IS a price event and is
    // recorded, because `null !== 2500` is true.
    if (price !== null && price !== existing.price) {
      db.prepare(
        'INSERT INTO menu_item_price_history (menu_item_id, price) VALUES (?, ?)'
      ).run(id, price);
    }

    return clash ? clash.id : null;
  });

  let swappedId;
  try {
    swappedId = run();
  } catch (err) {
    throw translateSerialConflict(err, nextSerial);
  }
  const saved = db
    .prepare(`SELECT ${SELECT_FIELDS} ${FROM_JOIN} WHERE mi.id = ?`)
    .get(id);
  // swappedWith is present only when a trade actually happened, so the caller
  // can tell "saved" from "saved, and something else moved too".
  return swappedId ? { ...saved, swappedWith: getByIdWithCategory(swappedId) } : saved;
}

/**
 * Takes an item off the New Order screen without destroying it, or puts it
 * back. Nothing is ever deleted — the row (and its price history, and its
 * link from past bills) is kept intact, so a seasonal or out-of-stock item
 * can be brought back later with its history unbroken.
 *
 * Reactivation can never collide on serial_no: uniqueness spans inactive rows
 * too (see migrations/017_menu_item_serial.sql), so a dormant item's number
 * was never available to be reissued while it was away.
 */
function setActive(id, isActive) {
  const db = getDb();
  const existing = getById(id);
  if (!existing) throw new Error(`Menu item ${id} not found.`);

  db.prepare(
    `UPDATE menu_items SET is_active = ?, updated_at = datetime('now') WHERE id = ?`
  ).run(isActive ? 1 : 0, id);

  return getByIdWithCategory(id);
}

function getById(id) {
  const db = getDb();
  return db.prepare('SELECT * FROM menu_items WHERE id = ?').get(id);
}

/** Same as getById, but also includes the item's current meal_period via its category. */
function getByIdWithCategory(id) {
  const db = getDb();
  return db
    .prepare(`SELECT ${SELECT_FIELDS}, mi.is_active ${FROM_JOIN} WHERE mi.id = ?`)
    .get(id);
}

/** Full price timeline for a menu item, oldest first. */
function getPriceHistory(id) {
  const db = getDb();
  return db
    .prepare(
      'SELECT price, changed_at FROM menu_item_price_history WHERE menu_item_id = ? ORDER BY changed_at ASC'
    )
    .all(id);
}

function validate({ name, price, categoryId, serialNo }) {
  if (!name || !name.trim()) {
    throw new Error('Item name is required.');
  }
  // null is a real, storable value here: the item is on the menu with its
  // number and name, but the owner has not decided what it costs. Every other
  // shape is still refused, including undefined -- unlike serialNo, price has
  // no "caller isn't touching this" convention, so an undefined price is a
  // caller bug and must not be mistaken for a deliberate "not set yet".
  if (price !== null && (!Number.isInteger(price) || price <= 0)) {
    throw new Error(
      'Price must be a positive whole number of paise, or left empty to mean "not set yet".'
    );
  }
  if (!Number.isInteger(categoryId)) {
    throw new Error('Category is required.');
  }
  // Shape only. Uniqueness needs the database and needs to know which row is
  // being saved, so it lives in assertSerialAvailable() rather than here —
  // validate() stays pure, synchronous argument checking.
  if (!Number.isInteger(serialNo) || serialNo <= 0) {
    throw new Error('Serial number is required and must be a whole number above 0.');
  }
}

/**
 * The one row, if any, that already owns this number.
 *
 * Checks EVERY row including is_active = 0. A dormant item still owns its
 * number — setActive() can bring it back at any moment, and it must find its
 * number waiting. Handing that number to something else in the meantime is
 * precisely the failure this exists to prevent.
 *
 * excludeId is the row being edited, so re-saving an item without changing
 * its number never reports it conflicting with itself. `id IS NOT ?` rather
 * than a built-up WHERE clause: SQLite's IS NOT is null-safe, so passing null
 * for an insert leaves every row in scope with no string surgery.
 */
function findSerialHolder(serialNo, excludeId) {
  const db = getDb();
  return db
    .prepare(
      'SELECT id, name, is_active FROM menu_items WHERE serial_no = ? AND id IS NOT ?'
    )
    .get(serialNo, excludeId === undefined ? null : excludeId);
}

function serialConflictError(serialNo, clash) {
  // Naming an inactive item is not enough — it is hidden in Menu Management
  // until the filter is ticked, so the owner would be told the number is
  // taken by something they cannot find on screen.
  const hint = clash.is_active
    ? ''
    : ' — an inactive item; tick "Show inactive items" to see it';
  return new Error(
    `Serial number ${serialNo} is already used by "${clash.name}"${hint}. Pick a different number.`
  );
}

/**
 * Guards the only thing a serial number promises: that saying "number 42"
 * picks out exactly one item. Used by add(), which has no swap path — see
 * update() for why only an existing item can trade numbers.
 */
function assertSerialAvailable(serialNo, excludeId) {
  const clash = findSerialHolder(serialNo, excludeId);
  if (clash) throw serialConflictError(serialNo, clash);
}

/**
 * Which item, if any, already owns a number — asked BEFORE saving, so the
 * renderer can offer a swap instead of just reporting a refusal.
 *
 * Deliberately not authoritative: by the time the save lands the answer may
 * have changed, which is why update() re-checks inside its transaction rather
 * than trusting this. Returns null rather than throwing for a malformed
 * number, because "nothing holds it" is the honest answer to "is 0 taken?"
 * and the renderer validates shape before it ever gets here.
 */
function findBySerial(serialNo, excludeId) {
  if (!Number.isInteger(serialNo) || serialNo <= 0) return null;
  return findSerialHolder(serialNo, excludeId === undefined ? null : excludeId) || null;
}

/**
 * Turns the unique index's error into the same sentence assertSerialAvailable
 * produces. Only reachable if a *second app instance* on the same profile
 * takes the number between our check and our write — main.js takes no
 * single-instance lock, so that is possible, if rare. Without this the owner
 * would see raw SQLite text.
 */
function translateSerialConflict(err, serialNo) {
  if (
    err &&
    err.code === 'SQLITE_CONSTRAINT_UNIQUE' &&
    String(err.message).includes('menu_items.serial_no')
  ) {
    return new Error(
      `Serial number ${serialNo} was just taken by another item. Pick a different number.`
    );
  }
  return err;
}

/**
 * The number the add/edit modal pre-fills with. MAX + 1, never the lowest
 * unused number.
 *
 * Gaps in the sequence exist only where the owner deliberately skipped ahead
 * — leaving 50-99 free for tiffin items not added yet — and silently filling
 * one would fight that intent. MAX + 1 is also the only answer that is
 * stable: it does not change because some unrelated item was edited, so the
 * number the modal offered is still the number the owner gets on Save.
 *
 * Counts inactive rows, since they still own their numbers. Returns 1 on an
 * empty menu.
 */
function nextSerialNo() {
  const db = getDb();
  return db
    .prepare('SELECT COALESCE(MAX(serial_no), 0) + 1 AS next FROM menu_items')
    .get().next;
}

/* ------------------------------------------------------------------ *
 * Daily stock-outs — "the kitchen has run out of this today".
 *
 * Deliberately separate from is_active, which is the permanent soft delete
 * managed in the Menu tab. This one is set by the biller during service and
 * clears by itself tomorrow, because tomorrow is a different business_date
 * with no rows. See migrations/016_menu_stock_outs.sql.
 * ------------------------------------------------------------------ */

/** Ids of the items marked out of stock on the given business date. */
function listStockOuts(businessDate) {
  const db = getDb();
  return db
    .prepare('SELECT menu_item_id FROM menu_item_stock_outs WHERE business_date = ?')
    .all(businessDate)
    .map((row) => row.menu_item_id);
}

/**
 * Marks an item out of stock for the day, or puts it back.
 *
 * Both directions are equally available at any time: deleting the row is the
 * manual re-enable, and it is not gated on anything. The end-of-day reset is a
 * separate mechanism that needs no code — the two never depend on each other.
 */
function setStockOut(menuItemId, isOut, businessDate) {
  const db = getDb();
  if (!getById(menuItemId)) {
    throw new Error(`Menu item ${menuItemId} not found.`);
  }

  if (isOut) {
    db.prepare(
      `INSERT INTO menu_item_stock_outs (business_date, menu_item_id)
       VALUES (?, ?)
       ON CONFLICT (business_date, menu_item_id) DO NOTHING`
    ).run(businessDate, menuItemId);
  } else {
    db.prepare(
      'DELETE FROM menu_item_stock_outs WHERE business_date = ? AND menu_item_id = ?'
    ).run(businessDate, menuItemId);
  }

  return { menuItemId, isOut: Boolean(isOut), businessDate };
}

/** Whether one item is currently marked out of stock on the given date. */
function isStockedOut(menuItemId, businessDate) {
  const db = getDb();
  const row = db
    .prepare(
      'SELECT 1 AS hit FROM menu_item_stock_outs WHERE business_date = ? AND menu_item_id = ?'
    )
    .get(businessDate, menuItemId);
  return Boolean(row);
}

module.exports = {
  listActive,
  listAll,
  add,
  update,
  setActive,
  getById,
  getByIdWithCategory,
  getPriceHistory,
  nextSerialNo,
  findBySerial,
  listStockOuts,
  setStockOut,
  isStockedOut,
};
