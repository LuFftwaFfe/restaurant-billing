-- Bill numbering must reset each Indian financial year (Apr 1 - Mar 31)
-- rather than running as one continuous all-time sequence. SQLite can't
-- alter a UNIQUE constraint in place, so this rebuilds `bills` with a new
-- financial_year column and swaps the old global UNIQUE(bill_number) for a
-- composite UNIQUE(financial_year, bill_number) — same rebuild pattern as
-- 006_lunch_meal_period.sql. bill_number is recomputed per financial_year
-- (chronological rank via ROW_NUMBER, not just carried over) so every FY
-- present in existing data cleanly starts at 1, even if old bills already
-- span more than one FY.
--
-- The '+5 hours','+30 minutes' modifiers below convert the stored UTC
-- created_at to IST before extracting year/month, so a bill made shortly
-- after UTC midnight (still the previous day/FY in India) is classified
-- correctly. This exact formula is mirrored by orderRepository.js's
-- getFinancialYear() so new bills and this backfill always agree.

PRAGMA foreign_keys = OFF;

CREATE TABLE bills_new (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  bill_number     INTEGER NOT NULL,
  financial_year  TEXT NOT NULL,             -- e.g. "2025-26", IST-based Apr-Mar year
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  subtotal        INTEGER NOT NULL,
  grand_total     INTEGER NOT NULL,
  status          TEXT NOT NULL DEFAULT 'completed',
  print_count     INTEGER NOT NULL DEFAULT 0,
  payment_method  TEXT NOT NULL DEFAULT 'cash',
  void_reason     TEXT,
  voided_at       TEXT,
  meal_period     TEXT,
  cgst_rate       TEXT,
  sgst_rate       TEXT,
  taxable_value   INTEGER,
  cgst_amount     INTEGER,
  sgst_amount     INTEGER,
  UNIQUE (financial_year, bill_number)
);

INSERT INTO bills_new (
  id, bill_number, financial_year, created_at, subtotal, grand_total, status,
  print_count, payment_method, void_reason, voided_at, meal_period,
  cgst_rate, sgst_rate, taxable_value, cgst_amount, sgst_amount
)
SELECT
  id,
  ROW_NUMBER() OVER (PARTITION BY financial_year ORDER BY created_at, id),
  financial_year,
  created_at, subtotal, grand_total, status, print_count, payment_method,
  void_reason, voided_at, meal_period, cgst_rate, sgst_rate, taxable_value,
  cgst_amount, sgst_amount
FROM (
  SELECT *,
    CASE
      WHEN CAST(strftime('%m', created_at, '+5 hours', '+30 minutes') AS INTEGER) >= 4
      THEN strftime('%Y', created_at, '+5 hours', '+30 minutes') || '-' ||
           substr(CAST(CAST(strftime('%Y', created_at, '+5 hours', '+30 minutes') AS INTEGER) + 1 AS TEXT), 3, 2)
      ELSE CAST(CAST(strftime('%Y', created_at, '+5 hours', '+30 minutes') AS INTEGER) - 1 AS TEXT) || '-' ||
           substr(strftime('%Y', created_at, '+5 hours', '+30 minutes'), 3, 2)
    END AS financial_year
  FROM bills
);

DROP TABLE bills;
ALTER TABLE bills_new RENAME TO bills;

CREATE INDEX IF NOT EXISTS idx_bills_created_at ON bills(created_at);
CREATE INDEX IF NOT EXISTS idx_bills_financial_year ON bills(financial_year);

PRAGMA foreign_keys = ON;
