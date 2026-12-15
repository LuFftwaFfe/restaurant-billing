-- End-of-day closing denomination count.
--
-- A single count for the whole day, taken when the shutters come down. This is
-- an AUDIT RECORD, not a control: it is entered by hand and deliberately
-- compared against nothing — not the dinner closing, not the session chain,
-- not sales. Whoever audits the books compares the figures themselves.
--
-- That independence is why it lives here rather than as a fourth row in
-- cash_sessions: that table's meal_period CHECK and the chain logic in
-- cashRepository.expectedOpeningFor both assume every row reconciles into the
-- next. This one must never enter that path.

CREATE TABLE IF NOT EXISTS cash_day_closings (
  business_date TEXT PRIMARY KEY,             -- one count per day, enforced by the PK
  note_500      INTEGER NOT NULL DEFAULT 0,
  note_200      INTEGER NOT NULL DEFAULT 0,
  note_100      INTEGER NOT NULL DEFAULT 0,
  note_50       INTEGER NOT NULL DEFAULT 0,
  note_20       INTEGER NOT NULL DEFAULT 0,
  note_10       INTEGER NOT NULL DEFAULT 0,
  coins_amount  INTEGER NOT NULL DEFAULT 0,   -- paise
  counted_total INTEGER NOT NULL,             -- paise, recomputed server-side from the counts
  recorded_by   TEXT,                         -- 'owner' | 'biller'
  recorded_at   TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT
);

-- The count stays freely editable, so the edit log is what makes it worth
-- anything as an audit record: a figure that can be overwritten without trace
-- proves nothing after the fact.
CREATE TABLE IF NOT EXISTS cash_day_closing_edits (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  business_date TEXT NOT NULL REFERENCES cash_day_closings(business_date) ON DELETE CASCADE,
  edited_by     TEXT NOT NULL,
  field         TEXT NOT NULL,
  old_value     INTEGER,
  new_value     INTEGER,
  edited_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_cash_day_closing_edits_date
  ON cash_day_closing_edits(business_date);
