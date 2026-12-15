const fs = require('fs');
const path = require('path');
const { ipcMain, app, screen } = require('electron');
const settingsRepository = require('../db/settingsRepository');
const printerService = require('../printer/printerService');
const session = require('../auth/sessionState');
const { getDb } = require('../db/database');
const { resolveSeedDir } = require('../db/seedData');
const billRepository = require('../db/billRepository');

// Never sent to the renderer, for either role — settings:get is called by
// both Owner and Biller (e.g. to load the currency symbol on login).
const PRIVATE_KEYS = ['owner_password_hash', 'biller_password_hash'];

function register() {
  ipcMain.handle('settings:get', () => {
    session.requireLoggedIn();
    const all = settingsRepository.getAll();
    for (const key of PRIVATE_KEYS) delete all[key];
    return all;
  });

  ipcMain.handle('settings:update', (_event, partialSettings) => {
    session.requireOwner();
    return settingsRepository.update(partialSettings);
  });

  ipcMain.handle('printer:testConnection', () => {
    session.requireOwner();
    return printerService.testConnection();
  });

  ipcMain.handle('settings:salesHistoryCounts', () => {
    session.requireOwner();
    return { bills: billRepository.count() };
  });

  // Irreversible. Owner-only is enforced here, not just by hiding the button:
  // the Biller never sees Settings, but that is presentation only.
  ipcMain.handle('settings:clearSalesHistory', () => {
    session.requireOwner();
    return billRepository.clearSalesHistory();
  });

  /**
   * Facts about THIS installation, for troubleshooting a machine we can't
   * inspect directly — version, whether the bundled Tamil font shipped, and
   * whether the menu actually carries Tamil names. Diagnosing "Tamil isn't
   * showing" by correspondence is otherwise guesswork.
   */
  ipcMain.handle('settings:diagnostics', () => {
    session.requireOwner();
    const db = getDb();

    const settings = settingsRepository.getAll();
    const menuTotal = db.prepare('SELECT COUNT(*) AS c FROM menu_items').get().c;
    const menuWithTamil = db
      .prepare("SELECT COUNT(*) AS c FROM menu_items WHERE name_ta IS NOT NULL AND TRIM(name_ta) <> ''")
      .get().c;
    const imagesDir = path.join(app.getPath('userData'), 'images');

    const fontPath = path.join(__dirname, '..', '..', '..', 'assets', 'fonts', 'NotoSansTamil-Regular.woff2');
    let fontBytes = 0;
    try {
      fontBytes = fs.statSync(fontPath).size;
    } catch {
      fontBytes = 0; // missing from this build
    }

    return {
      appVersion: app.getVersion(),
      electronVersion: process.versions.electron,
      packaged: app.isPackaged,
      userDataPath: app.getPath('userData'),
      seedDir: resolveSeedDir(),
      seedPresent: fs.existsSync(resolveSeedDir()),
      tamilFontBundled: fontBytes > 0,
      tamilFontBytes: fontBytes,
      menuTotal,
      menuWithTamil,
      imageFiles: fs.existsSync(imagesDir) ? fs.readdirSync(imagesDir).length : 0,
      printerInterface: settings.printer_interface || '(not set)',
      // Paper geometry, so a "receipts look wrong" report can be diagnosed
      // without asking the owner to read values out of the Settings modal.
      printerCharWidth: settings.printer_char_width || '(not set)',
      printerDotWidth: settings.printer_dot_width || '(not set)',
      printerBuildTag: settings.printer_build_tag || '(none)',
      // Windows display scaling. Receipt images used to be produced by
      // screenshotting a hidden window, which made their size depend on this;
      // when a counter reported clipped Tamil names there was no way to ask
      // the machine what it was set to.
      displayScaleFactor: screen.getPrimaryDisplay().scaleFactor,
    };
  });
}

module.exports = { register };
