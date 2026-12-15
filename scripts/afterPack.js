// electron-builder afterPack hook: deletes Electron's bundled Chromium
// license text file (~9MB), which the app never reads and isn't needed at
// runtime. Purely a size trim — no functional effect.
const fs = require('fs');
const path = require('path');

module.exports = async function afterPack(context) {
  const licenseFile = path.join(context.appOutDir, 'LICENSES.chromium.html');
  if (fs.existsSync(licenseFile)) {
    fs.unlinkSync(licenseFile);
  }
};
