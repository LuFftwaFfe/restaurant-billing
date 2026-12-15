const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { getDbPath } = require('../config/appConfig');

let db = null;

/**
 * Opens (creating if needed) the SQLite database and runs migrations.
 * Safe to call multiple times — returns the same open connection.
 */
function getDb() {
  if (db) return db;

  const dbPath = getDbPath();
  db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  runMigrations(db);

  return db;
}

function runMigrations(database) {
  // Tracks which migration files have already been applied, so files that
  // aren't safely re-runnable (e.g. ALTER TABLE ADD COLUMN, which SQLite
  // errors on if the column already exists) only ever execute once.
  database.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename    TEXT PRIMARY KEY,
      applied_at  TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  const migrationsDir = path.join(__dirname, 'migrations');
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const applied = new Set(
    database
      .prepare('SELECT filename FROM schema_migrations')
      .all()
      .map((row) => row.filename)
  );
  const markApplied = database.prepare(
    'INSERT INTO schema_migrations (filename) VALUES (?)'
  );

  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    database.exec(sql);
    markApplied.run(file);
  }
}

module.exports = { getDb };
