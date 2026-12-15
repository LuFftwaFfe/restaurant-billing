-- Snapshots the Tamil item name at time of sale (same pattern as item_name),
-- so later menu edits never rewrite historical bills/receipts. NULL when the
-- menu item had no Tamil name set at sale time -- receiptFormatter falls back
-- to the English item_name in that case.
ALTER TABLE bill_items ADD COLUMN item_name_ta TEXT;

-- Target thermal-printer width in dots, for sizing the Tamil name image
-- (node-thermal-printer does not auto-scale images to the printer width).
-- 384 = 58mm paper (common default); 576 = 80mm paper.
INSERT OR IGNORE INTO settings (key, value) VALUES ('printer_dot_width', '384');
