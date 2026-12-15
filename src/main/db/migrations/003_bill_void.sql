-- Bill voiding: bills.status already exists (default 'completed'); this adds
-- the audit fields for when/why a bill was voided. Voided bills are never
-- deleted — they stay in history for audit purposes but are excluded from
-- revenue/item-sales reports and cannot be reprinted or re-voided.

ALTER TABLE bills ADD COLUMN void_reason TEXT;
ALTER TABLE bills ADD COLUMN voided_at TEXT;
