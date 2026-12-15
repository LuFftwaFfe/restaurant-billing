-- Snapshots which meal period (breakfast/dinner) each bill line item was
-- sold under, at time of sale. This is needed because the same item name
-- (e.g. "Masala Dosai") can exist as two separate menu items — one under
-- Breakfast, one under Dinner — and item-sales reports need to be able to
-- tell those apart, not just sum them together by name.
--
-- Snapshotted rather than computed via a live join for the same reason
-- item_name/unit_price already are: a category's meal_period can be
-- reassigned later (via Manage Categories), and historical reports must
-- reflect what was true at the time of the sale, not today's assignment.

ALTER TABLE bill_items ADD COLUMN meal_period TEXT;

-- Backfill pre-existing rows using the best information available: the
-- current category of the menu item they reference. Rows whose menu item
-- was later removed (menu_item_id NULL) are left NULL and reported as
-- "Unknown" — there is no way to recover their meal period after the fact.
UPDATE bill_items
SET meal_period = (
  SELECT c.meal_period
  FROM menu_items mi
  JOIN categories c ON c.id = mi.category_id
  WHERE mi.id = bill_items.menu_item_id
)
WHERE meal_period IS NULL;
