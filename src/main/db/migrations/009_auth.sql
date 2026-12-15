-- Reserves the two settings keys used for Owner/Biller login credentials.
-- Left empty here since a real migration file (plain SQL) can't compute a
-- salted password hash; authRepository.ensureSeeded() fills these in with
-- hashed defaults on first launch after this migration runs (see main.js).

INSERT OR IGNORE INTO settings (key, value) VALUES
  ('owner_password_hash', ''),
  ('biller_password_hash', '');
