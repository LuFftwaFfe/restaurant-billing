-- Dine-in vs parcel. Parcel orders are printed at the counter the moment the
-- bill is generated; dine-in orders are saved only, and print on demand from
-- History. Snapshotting the choice on the bill (rather than inferring it from
-- print_count) keeps it a deliberate, auditable property of the sale — a
-- reprinted dine-in bill is still a dine-in bill.

-- NOT NULL DEFAULT backfills every existing row in the same statement. 'parcel'
-- is the factually correct value for them: before this column existed, the only
-- path from the New Order screen was order:submitAndPrint, so every bill already
-- in this table was printed at generation time — exactly parcel behaviour. There
-- is therefore no 'unknown' state to represent here, unlike meal_period in 007.
ALTER TABLE bills ADD COLUMN order_type TEXT NOT NULL DEFAULT 'parcel';

-- Allowed values ('dine_in', 'parcel') are enforced in application code —
-- see VALID_ORDER_TYPES in db/orderRepository.js — matching how payment_method
-- is validated. SQLite cannot add a CHECK constraint via ALTER TABLE ADD COLUMN.
