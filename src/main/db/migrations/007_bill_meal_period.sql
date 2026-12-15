-- A bill can now only contain items from a single meal period (enforced in
-- application code at creation time). Snapshotting it directly on the bill
-- avoids a join to bill_items for every revenue-by-meal-period report query,
-- and makes the single-meal-period invariant explicit at the bill level.

ALTER TABLE bills ADD COLUMN meal_period TEXT;

-- Backfill from existing bills' line items (best effort: bills created
-- before this constraint existed could theoretically have been mixed, in
-- which case this takes the first item's meal period as an approximation).
UPDATE bills
SET meal_period = (
  SELECT bi.meal_period FROM bill_items bi WHERE bi.bill_id = bills.id ORDER BY bi.id LIMIT 1
)
WHERE meal_period IS NULL;
