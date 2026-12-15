-- Gives every menu item a hand-assigned, globally unique serial number.
--
-- The purpose is human, not technical: the owner numbers the printed menu
-- card, and the biller reaches an item by typing its number instead of
-- scrolling for its name. It is an identifier staff say out loud, so it must
-- never shift under them and must never be handed to a second item.
--
-- WHY NULLABLE + a unique INDEX, rather than NOT NULL + a table constraint:
--   * ALTER TABLE ADD COLUMN cannot add UNIQUE or PRIMARY KEY at all, and
--     cannot add NOT NULL without a *constant* default -- and any constant
--     collides with itself on every existing row. A real NOT NULL UNIQUE
--     column would need the full rebuild-and-copy dance of
--     006_lunch_meal_period.sql. That dance is not owed here: 006 needed it
--     because SQLite cannot alter a CHECK in place, whereas uniqueness has an
--     escape hatch -- CREATE UNIQUE INDEX enforces exactly what a table-level
--     UNIQUE would, on a populated table, with no rebuild and no window in
--     which category_id references go unenforced.
--   * SQLite's unique indexes treat every NULL as distinct, so several rows
--     may sit at NULL at once. That is not a hole, it is the useful half of a
--     deliberate split. NULL means "no number yet", a state a row can
--     legitimately pass through (a menu imported from a seed file built
--     before this column existed). "Every item has a number" is enforced in
--     menuRepository.validate(), where it can say something actionable.
--     "No two items share one" -- the half that corrupts data -- is enforced
--     here, by the database, where a second app instance on the same profile
--     cannot talk its way past it. main.js takes no single-instance lock.
--
-- The number deliberately spans soft-deleted rows. Nothing is ever hard
-- deleted (see menuRepository.setActive), so an item pulled off the New Order
-- screen in February can come back in June -- and if its number had been
-- reissued meanwhile, reactivating it would fail.

ALTER TABLE menu_items
  ADD COLUMN serial_no INTEGER CHECK (serial_no IS NULL OR serial_no > 0);

-- One-time backfill: 1..N across EVERY row, active and inactive.
--
-- Ordering, in priority order:
--   1. is_active DESC -- the live menu takes 1..M with no gaps, so the range
--      the biller reads daily runs consecutively; dormant items take
--      M+1..N. Interleaving would punch permanent holes into the working
--      range.
--   2. Meal period in SERVICE order via CASE, NOT the raw column. Sorting the
--      text gives breakfast, dinner, lunch -- which is what listActive()
--      happens to return, but that is ASCII, not intent. These numbers get
--      printed and read aloud for years and should not preserve a quirk of
--      string comparison.
--   3. Category name, then item name -- how the menu card actually reads.
--   4. mi.id last, so the result is deterministic even where two rows share a
--      category and a name.
--   ELSE 4 parks any category-less row at the end; without it SQLite's
--   NULLs-sort-first rule would hand it serial 1.
--
-- ROW_NUMBER() needs SQLite 3.25+. This app ships 3.49, and migration 004
-- already depends on DROP COLUMN (3.35+).
UPDATE menu_items
SET serial_no = (
  SELECT rn FROM (
    SELECT mi.id AS id,
           ROW_NUMBER() OVER (
             ORDER BY mi.is_active DESC,
                      CASE c.meal_period
                        WHEN 'breakfast' THEN 1
                        WHEN 'lunch'     THEN 2
                        WHEN 'dinner'    THEN 3
                        ELSE 4
                      END,
                      COALESCE(c.name, ''),
                      mi.name,
                      mi.id
           ) AS rn
    FROM menu_items mi
    LEFT JOIN categories c ON c.id = mi.category_id
  ) ordered
  WHERE ordered.id = menu_items.id
)
WHERE serial_no IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_menu_items_serial_no
  ON menu_items(serial_no)
  WHERE serial_no IS NOT NULL;
