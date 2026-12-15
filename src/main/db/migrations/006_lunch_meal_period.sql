-- Adds "lunch" as a third meal period alongside breakfast/dinner.
-- SQLite can't ALTER a CHECK constraint in place, so this rebuilds the
-- categories table with the widened constraint and copies data across,
-- preserving ids (menu_items.category_id references stay valid).

PRAGMA foreign_keys = OFF;

CREATE TABLE categories_new (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL,
  meal_period   TEXT NOT NULL CHECK (meal_period IN ('breakfast', 'lunch', 'dinner')),
  is_active     INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT INTO categories_new (id, name, meal_period, is_active, created_at)
SELECT id, name, meal_period, is_active, created_at FROM categories;

DROP TABLE categories;
ALTER TABLE categories_new RENAME TO categories;

CREATE INDEX IF NOT EXISTS idx_categories_meal_period ON categories(meal_period);

PRAGMA foreign_keys = ON;
