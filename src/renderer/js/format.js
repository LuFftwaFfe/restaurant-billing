// Shared formatting helpers for the renderer. Money is stored/transmitted as
// integer paise everywhere; only the UI converts to/from rupee decimals.
const Format = {
  currencySymbol: 'Rs.',

  /**
   * A null price is not zero and must never render as a money amount: an item
   * whose price the owner has not decided yet would otherwise read as
   * "Rs. 0.00" -- free -- on the New Order tile and in the Menu table.
   */
  formatMoney(paise) {
    if (paise == null) return 'Price not set';
    const rupees = (paise / 100).toFixed(2);
    return `${Format.currencySymbol} ${rupees}`;
  },

  toPaise(rupeeString) {
    const rupees = parseFloat(rupeeString);
    if (Number.isNaN(rupees)) return NaN;
    return Math.round(rupees * 100);
  },

  /** '' for a price that is not set, so the edit box starts genuinely empty. */
  fromPaise(paise) {
    if (paise == null) return '';
    return (paise / 100).toFixed(2);
  },

  formatDateTime(sqliteDateTime) {
    // stored as 'YYYY-MM-DD HH:MM:SS' (UTC, via SQLite datetime('now'))
    const d = new Date(sqliteDateTime.replace(' ', 'T') + 'Z');
    return d.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
  },

  /**
   * Converts an absolute local filesystem path (as stored for menu item
   * images) into a file:// URL usable in <img src>.
   *
   * Each path segment is encoded separately with encodeURIComponent, which
   * — unlike a single encodeURI over the whole path — also escapes the
   * reserved characters # % & + ? that are legal in a Windows account name
   * and would otherwise truncate or corrupt the URL, leaving the image
   * silently blank (the <img> tags use alt="", so Chromium renders nothing
   * at all for a failed load).
   *
   * Node's url.pathToFileURL would be the obvious thing to delegate to, but
   * it is NOT available here: the preload script runs sandboxed, where
   * require('url') yields a small polyfill without it.
   */
  toFileUrl(absolutePath) {
    if (!absolutePath) return '';
    const segments = absolutePath.replace(/\\/g, '/').split('/');
    const encoded = segments.map((segment, i) =>
      // Leave the drive letter's colon alone — file:///C:/… is the correct
      // form, and encoding it to C%3A/ breaks the URL.
      i === 0 && /^[A-Za-z]:$/.test(segment) ? segment : encodeURIComponent(segment)
    );
    return `file:///${encoded.join('/').replace(/^\/+/, '')}`;
  },

  capitalize(str) {
    if (!str) return '';
    return str.charAt(0).toUpperCase() + str.slice(1);
  },

  formatBillNumber(billNumber) {
    return '#' + String(billNumber).padStart(5, '0');
  },
};
