const path = require('path');
const { app } = require('electron');

/** Absolute path to the SQLite database file inside the app's userData dir. */
function getDbPath() {
  return path.join(app.getPath('userData'), 'restaurant-billing.db');
}

module.exports = { getDbPath };
