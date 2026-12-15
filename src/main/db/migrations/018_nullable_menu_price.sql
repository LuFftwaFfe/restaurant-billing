-- Makes menu_items.price nullable. NULL means "the owner has not decided this
-- item's price yet" -- the item exists on the menu with its serial number and
-- name, is visible on New Order, and is refused at the point of billing (see
-- orderRepository.createBill). It is deliberately NOT is_active = 0: an
-- unpriced item must be VISIBLE, so the owner is reminded it is still owed a
-- price and the biller can tell a customer it exists.
--
-- SQLite cannot drop NOT NULL or alter a CHECK in place, so this is the full
-- rebuild-and-copy dance of 006_lunch_meal_period.sql -- with two additions
-- that 006 did not need.
--
-- ADDITION 1: PRAGMA foreign_keys = OFF is not a nicety here, it is the whole
-- migration. THREE tables point at menu_items(id):
--     bill_items.menu_item_id              ON DELETE SET NULL  (001_init.sql:29)
--     menu_item_price_history.menu_item_id ON DELETE CASCADE   (002:12)
--     menu_item_stock_outs.menu_item_id    ON DELETE CASCADE   (016:15)
-- DROP TABLE performs an implicit DELETE FROM, which fires those actions.
-- With foreign keys enabled -- which is exactly how database.js opens the
-- connection (database.js:18) -- this file DOES NOT ERROR. It reports success
-- and silently deletes every price-history row, empties every stock-out and
-- nulls menu_item_id on every past bill line. Measured against a copy of the
-- live database: price history 95 -> 0, linked bill lines 80 -> 0.
--
-- ADDITION 2: the rebuild runs inside an explicit transaction, so a failure
-- part-way cannot leave the profile with menu_items dropped and nothing put
-- back. PRAGMA foreign_keys is a silent NO-OP inside a transaction, so the
-- pragma MUST come before BEGIN -- moving it one line down reproduces the
-- full destruction above, with the migration still reporting success.
--
-- legacy_alter_table is deliberately NOT set. Its default (OFF) is what we
-- want: with foreign keys off, ALTER TABLE ... RENAME does not rewrite other
-- tables' REFERENCES clauses, so the three child tables keep saying
-- "REFERENCES menu_items(id)" and rebind to the new table.

PRAGMA foreign_keys = OFF;

BEGIN;

-- Makes the file re-runnable after a crash between COMMIT and the runner's
-- INSERT INTO schema_migrations -- database.js:55-56 are two separate
-- statements, not one transaction.
DROP TABLE IF EXISTS menu_items_new;

CREATE TABLE menu_items_new (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  price       INTEGER CHECK (price IS NULL OR price > 0),   -- paise; NULL = not set yet
  is_active   INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT NOT NULL DEFAULT (datetime('now')),
  image_path  TEXT,
  category_id INTEGER REFERENCES categories(id),
  name_ta     TEXT,
  serial_no   INTEGER CHECK (serial_no IS NULL OR serial_no > 0)
);

-- Both column lists written out rather than INSERT ... SELECT *: the physical
-- column order of the live table is the accreted order left by 002/004/008/017's
-- ADD COLUMNs, and getById() does SELECT *. Naming both sides keeps the copy
-- correct even if those orders ever diverge.
INSERT INTO menu_items_new
  (id, name, price, is_active, created_at, updated_at, image_path, category_id, name_ta, serial_no)
SELECT
   id, name, price, is_active, created_at, updated_at, image_path, category_id, name_ta, serial_no
FROM menu_items;

DROP TABLE menu_items;
ALTER TABLE menu_items_new RENAME TO menu_items;

-- A rebuild drops every index along with the old table. Both must come back,
-- and the partial WHERE clause on the second is load-bearing: without it
-- several rows could not sit at serial_no NULL at once, and update()'s swap
-- parks a row there mid-transaction (menuRepository.js).
CREATE INDEX IF NOT EXISTS idx_menu_items_category ON menu_items(category_id);

CREATE UNIQUE INDEX IF NOT EXISTS idx_menu_items_serial_no
  ON menu_items(serial_no)
  WHERE serial_no IS NOT NULL;

COMMIT;

PRAGMA foreign_keys = ON;
