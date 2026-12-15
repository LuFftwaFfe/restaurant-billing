-- 80mm printer build: forces the receipt geometry to match 80mm paper.
--
-- Unlike every other settings seed in this schema, this migration deliberately
-- UPDATEs rather than relying on INSERT OR IGNORE alone. On an upgraded counter
-- the rows already exist, so INSERT OR IGNORE is a no-op -- which is exactly how
-- a machine ended up with printer_char_width = 48 (80mm) while
-- printer_dot_width stayed at 384 (58mm), rendering every Tamil name bitmap at
-- two-thirds of the paper width. The two values are only meaningful together.
--
-- 80mm paper = 576 dots at 203 dpi, 48 characters in Font A (12 dots wide).
-- Migrations run once per profile (see schema_migrations), so the operator can
-- still change either value in Settings afterwards and it will stick.
INSERT OR IGNORE INTO settings (key, value) VALUES
  ('printer_char_width', '48'),
  ('printer_dot_width',  '576');

UPDATE settings SET value = '48'  WHERE key = 'printer_char_width';
UPDATE settings SET value = '576' WHERE key = 'printer_dot_width';

-- Only filled when blank: a counter already pointing at a working queue keeps
-- it. 'RestaurantPrinter' is the name PrinterSetup-80mm.exe creates.
UPDATE settings SET value = 'printer:RestaurantPrinter'
  WHERE key = 'printer_interface' AND (value IS NULL OR TRIM(value) = '');

-- Recorded so Diagnostics can show which printer build is installed. Two 3.5.0
-- builds differing only in paper geometry would otherwise be indistinguishable
-- on the counter machine.
INSERT OR IGNORE INTO settings (key, value) VALUES ('printer_build_tag', '80mm');
UPDATE settings SET value = '80mm' WHERE key = 'printer_build_tag';
