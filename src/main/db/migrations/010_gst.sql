-- GST support: (1) settings keys for the business's phone/GSTIN (printed on
-- the customer receipt), whether GST is enabled at all, and the CGST/SGST
-- rates applied at billing time; (2) bills columns that snapshot the rate
-- and the reverse-calculated tax breakdown used on each bill, so historical
-- receipts never change if rates (or the enabled flag) are edited later in
-- Settings — same snapshot pattern as bill_items' item_name/unit_price (see
-- orderRepository.createBill).
--
-- IMPORTANT: grand_total remains the tax-INCLUSIVE amount actually charged
-- to the customer and is NOT changed by this migration. taxable_value /
-- cgst_amount / sgst_amount are the pre-GST value and tax amounts
-- back-calculated OUT of the existing grand_total, purely for the printed
-- compliance breakdown — see orderRepository.createBill.
--
-- GST is OFF by default (gst_enabled = '0'). Bills created before this
-- migration, and bills created while GST is disabled, have NULL in these
-- new columns; receiptFormatter falls back to a plain (no-breakdown) total
-- when taxable_value is NULL (see buildCustomerCopy).

ALTER TABLE bills ADD COLUMN cgst_rate TEXT;        -- snapshot, e.g. "2.5"
ALTER TABLE bills ADD COLUMN sgst_rate TEXT;        -- snapshot, e.g. "2.5"
ALTER TABLE bills ADD COLUMN taxable_value INTEGER; -- paise, back-calculated
ALTER TABLE bills ADD COLUMN cgst_amount INTEGER;   -- paise, back-calculated
ALTER TABLE bills ADD COLUMN sgst_amount INTEGER;   -- paise, back-calculated

INSERT OR IGNORE INTO settings (key, value) VALUES
  ('phone', ''),
  ('gstin', ''),
  ('cgst_rate', '2.5'),
  ('sgst_rate', '2.5'),
  ('gst_enabled', '0');
