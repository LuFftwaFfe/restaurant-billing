const { getDb } = require('./database');

function getAll() {
  const db = getDb();
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const settings = {};
  for (const row of rows) settings[row.key] = row.value;
  return settings;
}

/** Merges the given partial settings object into the settings table. */
function update(partialSettings) {
  const db = getDb();
  const upsert = db.prepare(
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  );
  const run = db.transaction((entries) => {
    for (const [key, value] of entries) {
      upsert.run(key, value === null || value === undefined ? '' : String(value));
    }
  });
  run(Object.entries(partialSettings));
  return getAll();
}

module.exports = { getAll, update };
