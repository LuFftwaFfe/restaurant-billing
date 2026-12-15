-- Per-day item availability: "the kitchen has run out of this".
--
-- Deliberately NOT menu_items.is_active. That flag is the permanent soft
-- delete managed from the Menu tab; this is a temporary daily state set by the
-- biller when the chef says an item is finished. Conflating the two would
-- leave an item switched off permanently after a busy evening.
--
-- A row's presence means "out of stock on this business date". Deleting it is
-- the manual re-enable, available at any time. The end-of-day reset needs no
-- scheduled job at all: tomorrow is simply a different business_date with no
-- rows, which keeps the two routes back to available fully independent.

CREATE TABLE IF NOT EXISTS menu_item_stock_outs (
  business_date TEXT NOT NULL,                -- IST, matches cashRepository.getBusinessDate()
  menu_item_id  INTEGER NOT NULL REFERENCES menu_items(id) ON DELETE CASCADE,
  marked_at     TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (business_date, menu_item_id)
);

CREATE INDEX IF NOT EXISTS idx_menu_item_stock_outs_date
  ON menu_item_stock_outs(business_date);
