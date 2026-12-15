-- v2 feedback: payment method classification, per-item price history, and
-- menu item images.

ALTER TABLE bills ADD COLUMN payment_method TEXT NOT NULL DEFAULT 'cash';
ALTER TABLE menu_items ADD COLUMN image_path TEXT;

-- Full price history per menu item. A row is inserted whenever an item is
-- created (its starting price) and whenever its price is changed, so the
-- full timeline of prices is always reconstructable.
CREATE TABLE IF NOT EXISTS menu_item_price_history (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  menu_item_id  INTEGER NOT NULL REFERENCES menu_items(id) ON DELETE CASCADE,
  price         INTEGER NOT NULL,          -- paise
  changed_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_price_history_item ON menu_item_price_history(menu_item_id);

-- Backfill a starting history row for any menu items that predate this
-- migration and don't have one yet.
INSERT INTO menu_item_price_history (menu_item_id, price, changed_at)
SELECT id, price, created_at
FROM menu_items
WHERE id NOT IN (SELECT menu_item_id FROM menu_item_price_history);
