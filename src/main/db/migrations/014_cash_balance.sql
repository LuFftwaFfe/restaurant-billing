-- Physical cash reconciliation, per meal session.
--
-- The app already records what was sold; this records what is actually in the
-- drawer, so the two can be compared. Each session's counted opening must
-- equal the previous session's computed closing:
--
--   closing = opening + cash_collected - handed_over
--
-- A gap between the counted opening and that expected figure is the signal
-- this table exists to preserve. It is stored, not just displayed.
--
-- Breakfast deliberately has no expected_opening: days are independent, so
-- yesterday's dinner closing is never compared against today's breakfast.
--
-- All money is INTEGER paise, matching bills/menu_items.

CREATE TABLE IF NOT EXISTS cash_sessions (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  business_date    TEXT NOT NULL,                 -- 'YYYY-MM-DD' in IST, not UTC
  meal_period      TEXT NOT NULL CHECK (meal_period IN ('breakfast', 'lunch', 'dinner')),

  -- Counted denominations making up the opening float.
  note_500         INTEGER NOT NULL DEFAULT 0,
  note_200         INTEGER NOT NULL DEFAULT 0,
  note_100         INTEGER NOT NULL DEFAULT 0,
  note_50          INTEGER NOT NULL DEFAULT 0,
  note_20          INTEGER NOT NULL DEFAULT 0,
  note_10          INTEGER NOT NULL DEFAULT 0,
  coins_amount     INTEGER NOT NULL DEFAULT 0,    -- paise; coins are entered as one amount

  opening_amount   INTEGER NOT NULL,              -- paise, recomputed server-side from the above
  expected_opening INTEGER,                       -- previous session's closing; NULL for breakfast
  opening_variance INTEGER NOT NULL DEFAULT 0,    -- opening_amount - expected_opening

  -- Snapshotted when the session is closed, so a later void or menu edit can
  -- never rewrite a reconciliation that was already signed off.
  cash_collected   INTEGER,
  upi_collected    INTEGER,                       -- reference only; never enters the arithmetic
  handed_over      INTEGER,
  closing_amount   INTEGER,

  status           TEXT NOT NULL DEFAULT 'open',  -- 'open' | 'closed'
  opened_at        TEXT NOT NULL DEFAULT (datetime('now')),
  closed_at        TEXT,

  -- One drawer count per session per day.
  UNIQUE (business_date, meal_period)
);

CREATE INDEX IF NOT EXISTS idx_cash_sessions_date ON cash_sessions(business_date);

-- Audit trail for every change made after a session's first save.
--
-- This is load-bearing rather than bookkeeping: without it, an owner could
-- edit a variance away and the discrepancy this feature exists to surface
-- would disappear with it. Rows are append-only and never deleted except by
-- cascade when their session is.
CREATE TABLE IF NOT EXISTS cash_session_edits (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id  INTEGER NOT NULL REFERENCES cash_sessions(id) ON DELETE CASCADE,
  edited_by   TEXT NOT NULL,                      -- 'owner' | 'biller'
  field       TEXT NOT NULL,
  old_value   INTEGER,
  new_value   INTEGER,
  edited_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_cash_session_edits_session ON cash_session_edits(session_id);
