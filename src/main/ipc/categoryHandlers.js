const { ipcMain } = require('electron');
const categoryRepository = require('../db/categoryRepository');
const session = require('../auth/sessionState');

function register() {
  ipcMain.handle('category:list', (_event, { mealPeriod } = {}) => {
    session.requireOwner();
    return categoryRepository.listActive(mealPeriod);
  });

  ipcMain.handle('category:listAll', () => {
    session.requireOwner();
    return categoryRepository.listAll();
  });

  ipcMain.handle('category:add', (_event, payload) => {
    session.requireOwner();
    return categoryRepository.add(payload);
  });

  ipcMain.handle('category:update', (_event, payload) => {
    session.requireOwner();
    return categoryRepository.update(payload);
  });

  ipcMain.handle('category:delete', (_event, { id }) => {
    session.requireOwner();
    return categoryRepository.remove(id);
  });
}

module.exports = { register };
