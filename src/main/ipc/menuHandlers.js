const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { ipcMain, dialog, app } = require('electron');
const menuRepository = require('../db/menuRepository');
const cashRepository = require('../db/cashRepository');
const { importBundledMenu, readSeedManifest, resolveSeedDir } = require('../db/seedData');
const { createSuggester } = require('../tamil/tamilSuggester');
const session = require('../auth/sessionState');

/**
 * Opens a native "select image" file dialog and copies the chosen file into
 * this app's userData/images folder under a generated name, so menu item
 * images survive independently of wherever the original file lives.
 * Returns { canceled: true } if the user closes the dialog without picking
 * a file, or { canceled: false, imagePath } on success.
 */
/**
 * Bundled-menu name pairs, read once. The seed never changes while the app
 * runs, and reading it means opening menu-seed.db.
 */
let bundledPairs = null;
function getBundledPairs() {
  if (bundledPairs === null) {
    try {
      const manifest = readSeedManifest(resolveSeedDir());
      bundledPairs = manifest ? manifest.menuItems.map((i) => ({ name: i.name, nameTa: i.nameTa })) : [];
    } catch (err) {
      console.warn('Tamil suggestions: could not read the bundled menu:', err.message);
      bundledPairs = [];
    }
  }
  return bundledPairs;
}

/**
 * Builds the Tamil suggester fresh on each call, from this machine's menu
 * first (so the owner's corrections win) and then the bundled menu. A few
 * hundred names take a millisecond or two, and building fresh means an
 * item saved a moment ago is already part of what it has learned.
 */
function suggestTamilName(name) {
  const local = menuRepository
    .listAll()
    .map((i) => ({ name: i.name, nameTa: i.name_ta }));
  return createSuggester([...local, ...getBundledPairs()]).suggest(name);
}

async function pickAndStoreImage() {
  const result = await dialog.showOpenDialog({
    title: 'Select item image',
    properties: ['openFile'],
    filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp'] }],
  });

  if (result.canceled || result.filePaths.length === 0) {
    return { canceled: true };
  }

  const sourcePath = result.filePaths[0];
  const ext = path.extname(sourcePath);
  const imagesDir = path.join(app.getPath('userData'), 'images');
  fs.mkdirSync(imagesDir, { recursive: true });
  const destPath = path.join(imagesDir, `${crypto.randomUUID()}${ext}`);
  fs.copyFileSync(sourcePath, destPath);

  return { canceled: false, imagePath: destPath };
}

function register() {
  ipcMain.handle('menu:list', () => {
    session.requireLoggedIn();
    return menuRepository.listActive();
  });

  ipcMain.handle('menu:listAll', () => {
    session.requireOwner();
    return menuRepository.listAll();
  });

  ipcMain.handle('menu:add', (_event, payload) => {
    session.requireOwner();
    return menuRepository.add(payload);
  });

  ipcMain.handle('menu:update', (_event, payload) => {
    session.requireOwner();
    return menuRepository.update(payload);
  });

  ipcMain.handle('menu:suggestTamil', (_event, { name }) => {
    session.requireOwner();
    return suggestTamilName(name);
  });

  ipcMain.handle('menu:setActive', (_event, { id, isActive }) => {
    session.requireOwner();
    return menuRepository.setActive(id, isActive);
  });

  // Replaces this machine's menu with the one bundled in the installer. For a
  // counter machine that built its own menu and so never received the bundled
  // one — first-run seeding refuses to overwrite an existing menu.
  // Daily stock-outs are the biller's call — the chef tells them an item is
  // finished mid-service. Both directions (out, and back in) are equally open.
  ipcMain.handle('menu:listStockOuts', (_event, { businessDate } = {}) => {
    session.requireLoggedIn();
    return menuRepository.listStockOuts(businessDate || cashRepository.getBusinessDate());
  });

  ipcMain.handle('menu:setStockOut', (_event, { menuItemId, isOut, businessDate }) => {
    session.requireLoggedIn();
    return menuRepository.setStockOut(
      menuItemId,
      isOut,
      businessDate || cashRepository.getBusinessDate()
    );
  });

  ipcMain.handle('menu:importBundled', () => {
    session.requireOwner();
    const result = importBundledMenu({ replace: true });
    if (!result) throw new Error('This build has no bundled menu to import.');
    return result;
  });

  ipcMain.handle('menu:nextSerialNo', () => {
    session.requireOwner();
    return menuRepository.nextSerialNo();
  });

  ipcMain.handle('menu:findBySerial', (_event, { serialNo, excludeId } = {}) => {
    session.requireOwner();
    return menuRepository.findBySerial(serialNo, excludeId ?? null);
  });

  ipcMain.handle('menu:getPriceHistory', (_event, { id }) => {
    session.requireOwner();
    return menuRepository.getPriceHistory(id);
  });

  ipcMain.handle('menu:pickImage', () => {
    session.requireOwner();
    return pickAndStoreImage();
  });
}

module.exports = { register };
