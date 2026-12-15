-- Introduces a proper two-level category system:
--   meal_period (fixed: 'breakfast' | 'dinner', not editable/addable)
--     -> categories (name, manageable by the billing manager)
--       -> menu_items
--
-- Replaces the old free-text menu_items.category column with a category_id
-- foreign key. Existing free-text categories are migrated into real
-- category rows; since the old data had no meal-period concept, everything
-- is migrated under 'breakfast' by default and can be reassigned to
-- 'dinner' afterwards via Manage Categories. Items with no prior category
-- land in an 'Uncategorized' category so nothing goes missing.

CREATE TABLE IF NOT EXISTS categories (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL,
  meal_period   TEXT NOT NULL CHECK (meal_period IN ('breakfast', 'dinner')),
  is_active     INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_categories_meal_period ON categories(meal_period);

INSERT INTO categories (name, meal_period)
SELECT DISTINCT COALESCE(NULLIF(TRIM(category), ''), 'Uncategorized'), 'breakfast'
FROM menu_items
WHERE COALESCE(NULLIF(TRIM(category), ''), 'Uncategorized') NOT IN (
  SELECT name FROM categories WHERE meal_period = 'breakfast'
);

ALTER TABLE menu_items ADD COLUMN category_id INTEGER REFERENCES categories(id);

UPDATE menu_items
SET category_id = (
  SELECT id FROM categories
  WHERE categories.name = COALESCE(NULLIF(TRIM(menu_items.category), ''), 'Uncategorized')
    AND categories.meal_period = 'breakfast'
  LIMIT 1
)
WHERE category_id IS NULL;

ALTER TABLE menu_items DROP COLUMN category;

CREATE INDEX IF NOT EXISTS idx_menu_items_category ON menu_items(category_id);
