-- Initial schema for Restaurant Billing app.
-- Money is stored as INTEGER minor units (paise) to avoid floating point
-- rounding drift when summing many line items into a grand total.

CREATE TABLE IF NOT EXISTS menu_items (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  price       INTEGER NOT NULL CHECK (price > 0),   -- paise
  category    TEXT,
  is_active   INTEGER NOT NULL DEFAULT 1,            -- soft delete flag
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS bills (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  bill_number   INTEGER NOT NULL UNIQUE,             -- human-facing sequential number
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  subtotal      INTEGER NOT NULL,                    -- paise, sum of line_total
  grand_total   INTEGER NOT NULL,                    -- paise; v1 == subtotal, kept
                                                       -- distinct for future tax/discount
  status        TEXT NOT NULL DEFAULT 'completed',
  print_count   INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS bill_items (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  bill_id       INTEGER NOT NULL REFERENCES bills(id) ON DELETE CASCADE,
  menu_item_id  INTEGER REFERENCES menu_items(id) ON DELETE SET NULL,
  item_name     TEXT NOT NULL,      -- snapshot at time of sale
  unit_price    INTEGER NOT NULL,   -- snapshot, paise
  quantity      INTEGER NOT NULL CHECK (quantity > 0),
  line_total    INTEGER NOT NULL    -- unit_price * quantity, frozen at insert time
);

CREATE INDEX IF NOT EXISTS idx_bill_items_bill_id ON bill_items(bill_id);
CREATE INDEX IF NOT EXISTS idx_bills_created_at ON bills(created_at);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT
);

INSERT OR IGNORE INTO settings (key, value) VALUES
  ('business_name', 'My Restaurant'),
  ('address_line', ''),
  ('footer_message', 'Thank you, visit again!'),
  ('currency_symbol', 'Rs.'),
  ('printer_interface', ''),
  ('printer_char_width', '42');

-- No sample menu items are seeded — the real menu is entered by the
-- billing manager (or imported) after setup, so a fresh install never
-- shows placeholder items that could be confused with real ones.
