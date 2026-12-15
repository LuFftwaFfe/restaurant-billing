const fs = require('fs');
const path = require('path');
const { app, BrowserWindow, dialog } = require('electron');
const { getDb } = require('./db/database');
const { seedMenuIfEmpty } = require('./db/seedData');
const authRepository = require('./db/authRepository');
const printerDiscovery = require('./printer/printerDiscovery');
const menuHandlers = require('./ipc/menuHandlers');
const orderHandlers = require('./ipc/orderHandlers');
const billsHandlers = require('./ipc/billsHandlers');
const settingsHandlers = require('./ipc/settingsHandlers');
const reportsHandlers = require('./ipc/reportsHandlers');
const categoryHandlers = require('./ipc/categoryHandlers');
const cashHandlers = require('./ipc/cashHandlers');
const authHandlers = require('./ipc/authHandlers');

let mainWindow = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    title: 'Restaurant Billing',
    icon: path.join(__dirname, '..', '..', 'assets', 'icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));

  // Guards against losing an in-progress order to a mis-click. Hooking the
  // window's own 'close' event (rather than the renderer) covers every route
  // out of the app in one place: the × button, Alt+F4, and the taskbar's
  // Close window command.
  mainWindow.on('close', (event) => {
    const choice = dialog.showMessageBoxSync(mainWindow, {
      type: 'question',
      buttons: ['Cancel', 'Close'],
      defaultId: 0,
      cancelId: 0, // Esc / dialog-dismiss counts as Cancel, never as Close
      title: 'Close Restaurant Billing',
      message: 'Are you sure you wish to close Restaurant Billing?',
    });
    if (choice === 0) event.preventDefault();
  });
}

function registerIpcHandlers() {
  menuHandlers.register();
  orderHandlers.register();
  billsHandlers.register();
  settingsHandlers.register();
  reportsHandlers.register();
  categoryHandlers.register();
  cashHandlers.register();
  authHandlers.register();
}

/**
 * `--selftest-print`: prove that THIS INSTALLED BUILD can print, and say so
 * with an exit code. The installer runs it as its last step.
 *
 * A slip printed by the setup tool only proves Windows can reach the printer.
 * This goes through the app's own path — discovery, then printerService — so a
 * queue the app cannot actually use fails here rather than at the counter with
 * a customer waiting.
 *
 * The result is written to a file as well as the exit code: a packaged Electron
 * app is a GUI subsystem binary, so anything it prints to stdout never reaches
 * the installer's log.
 *
 * Deliberately does NOT seed the menu — a self-test must not alter app data.
 * Returns the process exit code.
 */
async function runSelfTestPrint() {
  const printerService = require('./printer/printerService');
  const resultPath = path.join(app.getPath('userData'), 'selftest-result.txt');
  let line;
  let code;

  try {
    const resolved = await printerDiscovery.ensurePrinterConfigured();
    const result = await printerService.testConnection();
    code = result.success ? 0 : 1;
    line =
      `${new Date().toISOString()}  selftest=${result.success ? 'PASS' : 'FAIL'}` +
      `  queue=${resolved.interface || '(unresolved)'}  discovery=${resolved.status}` +
      (result.warning ? `  warning=${result.warning}` : '') +
      (result.error ? `  error=${result.error}` : '');
  } catch (err) {
    code = 1;
    line = `${new Date().toISOString()}  selftest=FAIL  error=${err.message || String(err)}`;
  }

  try {
    fs.writeFileSync(resultPath, `${line}\n`, 'utf8');
  } catch {
    // The exit code is the signal that matters; the file is for humans.
  }
  return code;
}

app.whenReady().then(async () => {
  getDb(); // opens the DB and runs migrations before any window/IPC use it

  if (process.argv.includes('--selftest-print')) {
    app.exit(await runSelfTestPrint()); // no window, no seeding, no IPC
    return;
  }

  seedMenuIfEmpty(); // pre-loads the bundled menu + photos into a fresh profile
  authRepository.ensureSeeded(); // seeds default owner/biller passwords on first run
  registerIpcHandlers();
  createWindow();

  // Deliberately not awaited: resolving the print queue shells out to
  // PowerShell, and the counter should never wait on that to see a window.
  // Nothing before the first print depends on the result.
  printerDiscovery.ensurePrinterConfigured();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
