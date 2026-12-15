// Settings modal logic.
const SettingsScreen = (() => {
  // Every field whose value would be lost by closing without saving. Used
  // for the unsaved-changes check; the password boxes are included so a
  // typed-but-not-applied password change isn't silently discarded.
  const TRACKED_FIELD_IDS = [
    'setBusinessName', 'setAddressLine', 'setPhone', 'setGstin',
    'setFooterMessage', 'setCurrencySymbol', 'setCgstRate', 'setSgstRate',
    'setPrinterInterface', 'setPaperSize', 'setPrinterWidth', 'setPrinterDotWidth',
    'ownerCurrentPassword', 'ownerNewPassword', 'ownerConfirmPassword',
    'billerNewPassword', 'billerConfirmPassword',
  ];

  // Character width and dot width are two views of one physical fact: the
  // width of the paper. Left as independent boxes they drift -- a counter ran
  // for weeks on 48 characters with 384 dots, printing every Tamil name at
  // two-thirds width. The dropdown sets both together so that cannot recur.
  const PAPER_SIZES = {
    80: { chars: '48', dots: '576' },
    58: { chars: '32', dots: '384' },
  };

  /** Which preset (if any) a stored char/dot pair corresponds to. */
  function paperSizeFor(chars, dots) {
    const match = Object.keys(PAPER_SIZES).find(
      (mm) => PAPER_SIZES[mm].chars === String(chars) && PAPER_SIZES[mm].dots === String(dots)
    );
    return match || 'custom';
  }

  /**
   * Pushes the chosen preset into the two width fields and locks them.
   * Custom unlocks them for a non-standard roll, so this never becomes a
   * ceiling on what the owner can configure.
   */
  function applyPaperSize() {
    const preset = PAPER_SIZES[document.getElementById('setPaperSize').value];
    const widthEl = document.getElementById('setPrinterWidth');
    const dotsEl = document.getElementById('setPrinterDotWidth');
    if (preset) {
      widthEl.value = preset.chars;
      dotsEl.value = preset.dots;
    }
    widthEl.readOnly = Boolean(preset);
    dotsEl.readOnly = Boolean(preset);
  }

  function init() {
    document.getElementById('settingsBtn').addEventListener('click', open);
    document.getElementById('settingsSaveBtn').addEventListener('click', save);
    document.getElementById('testPrintBtn').addEventListener('click', testPrint);
    document.getElementById('setPaperSize').addEventListener('change', applyPaperSize);
    document.getElementById('changeOwnerPasswordBtn').addEventListener('click', changeOwnerPassword);
    document.getElementById('changeBillerPasswordBtn').addEventListener('click', changeBillerPassword);
    document.getElementById('runDiagnosticsBtn').addEventListener('click', runDiagnostics);
    document.getElementById('copyDiagnosticsBtn').addEventListener('click', copyDiagnostics);
    document.getElementById('importBundledMenuBtn').addEventListener('click', importBundledMenu);
    document.getElementById('clearHistoryBtn').addEventListener('click', askToClearHistory);

    // Typed confirmation: the proceed button unlocks only on an exact match.
    const dangerInput = document.getElementById('dangerConfirmInput');
    dangerInput.addEventListener('input', () => {
      document.getElementById('dangerConfirmProceedBtn').disabled = dangerInput.value.trim() !== 'DELETE';
    });
    document.getElementById('dangerConfirmProceedBtn').addEventListener('click', clearHistoryConfirmed);
    for (const btnId of ['dangerConfirmTopCancelBtn', 'dangerConfirmCancelBtn']) {
      document.getElementById(btnId).addEventListener('click', () => Modal.close('dangerConfirmModal'));
    }

    for (const btnId of ['settingsTopCancelBtn', 'settingsCloseBtn']) {
      document.getElementById(btnId).addEventListener('click', () => Modal.requestClose('settingsModal'));
    }

    Modal.register('settingsModal', {
      getState: () => ({
        fields: TRACKED_FIELD_IDS.map((id) => document.getElementById(id).value),
        gstEnabled: document.getElementById('setGstEnabled').checked,
      }),
    });
  }

  async function open() {
    const settings = await window.api.settings.get();
    document.getElementById('setBusinessName').value = settings.business_name || '';
    document.getElementById('setAddressLine').value = settings.address_line || '';
    document.getElementById('setPhone').value = settings.phone || '';
    document.getElementById('setGstin').value = settings.gstin || '';
    document.getElementById('setFooterMessage').value = settings.footer_message || '';
    document.getElementById('setCurrencySymbol').value = settings.currency_symbol || 'Rs.';
    document.getElementById('setGstEnabled').checked = settings.gst_enabled === '1';
    document.getElementById('setCgstRate').value = settings.cgst_rate || '2.5';
    document.getElementById('setSgstRate').value = settings.sgst_rate || '2.5';
    document.getElementById('setPrinterInterface').value = settings.printer_interface || '';
    const charWidth = settings.printer_char_width || '48';
    const dotWidth = settings.printer_dot_width || '576';
    document.getElementById('setPrinterWidth').value = charWidth;
    document.getElementById('setPrinterDotWidth').value = dotWidth;
    // Derived from the stored values rather than defaulted, so a machine on a
    // non-standard roll opens as Custom instead of being silently rewritten.
    document.getElementById('setPaperSize').value = paperSizeFor(charWidth, dotWidth);
    applyPaperSize();
    document.getElementById('settingsStatus').textContent = '';
    clearPasswordFields();
    PasswordToggle.reset(); // never reopen with a field still revealed
    // Opened last so Modal snapshots the freshly-loaded values, not the
    // previous session's — otherwise the form would look dirty immediately.
    Modal.open('settingsModal');
  }

  async function save() {
    const partial = {
      business_name: document.getElementById('setBusinessName').value.trim(),
      address_line: document.getElementById('setAddressLine').value.trim(),
      phone: document.getElementById('setPhone').value.trim(),
      gstin: document.getElementById('setGstin').value.trim().toUpperCase(),
      footer_message: document.getElementById('setFooterMessage').value.trim(),
      currency_symbol: document.getElementById('setCurrencySymbol').value.trim() || 'Rs.',
      gst_enabled: document.getElementById('setGstEnabled').checked ? '1' : '0',
      cgst_rate: document.getElementById('setCgstRate').value.trim() || '2.5',
      sgst_rate: document.getElementById('setSgstRate').value.trim() || '2.5',
      printer_interface: document.getElementById('setPrinterInterface').value.trim(),
      printer_char_width: document.getElementById('setPrinterWidth').value.trim() || '48',
      printer_dot_width: document.getElementById('setPrinterDotWidth').value.trim() || '576',
    };
    await window.api.settings.update(partial);
    Format.currencySymbol = partial.currency_symbol;
    document.getElementById('settingsStatus').textContent = 'Saved.';
    Modal.close('settingsModal'); // "Save and Exit" — no unsaved-changes prompt
  }

  /**
   * Reports what this installation actually contains. The Tamil check
   * measures real rendered text rather than trusting a font-name lookup:
   * a missing font silently falls back to a default face, which is exactly
   * how "Tamil isn't showing" happens on one machine and not another.
   */
  async function runDiagnostics() {
    const outputEl = document.getElementById('diagnosticsOutput');
    outputEl.classList.remove('hidden');
    outputEl.textContent = 'Checking…';

    const d = await window.api.settings.diagnostics();

    await document.fonts.load('16px "Noto Sans Tamil"');
    const measure = (family) => {
      const span = document.createElement('span');
      span.textContent = 'காபி தோசை';
      span.style.cssText = `position:absolute;visibility:hidden;font-size:40px;font-family:${family}`;
      document.body.appendChild(span);
      const width = span.getBoundingClientRect().width;
      span.remove();
      return width;
    };
    const bundledWidth = measure('"Noto Sans Tamil"');
    const fallbackWidth = measure('monospace');
    const actualWidth = measure('"Noto Sans Tamil",monospace');
    const tamilRendering = Math.abs(actualWidth - bundledWidth) < 0.5 && Math.abs(actualWidth - fallbackWidth) > 1;

    const lines = [
      `App version      : ${d.appVersion}${d.packaged ? '' : ' (dev)'}`,
      `Electron         : ${d.electronVersion}`,
      `Tamil font file  : ${d.tamilFontBundled ? `present (${d.tamilFontBytes} bytes)` : 'MISSING FROM BUILD'}`,
      `Tamil rendering  : ${tamilRendering ? 'OK - using bundled font' : 'NOT USING BUNDLED FONT'}`,
      `Menu items       : ${d.menuTotal}`,
      `  with Tamil name: ${d.menuWithTamil}`,
      `Item photos      : ${d.imageFiles}`,
      `Printer          : ${d.printerInterface}`,
      `Printer width    : ${d.printerCharWidth} chars / ${d.printerDotWidth} dots`,
      `Printer build    : ${d.printerBuildTag}`,
      `Display scaling  : ${Math.round(d.displayScaleFactor * 100)}%`,
      `Bundled menu data: ${d.seedPresent ? 'present' : 'MISSING'}`,
      `  seed location  : ${d.seedDir}`,
      `Data folder      : ${d.userDataPath}`,
    ];
    outputEl.textContent = lines.join('\n');
    document.getElementById('copyDiagnosticsBtn').classList.remove('hidden');
  }

  /**
   * Replaces this machine's menu with the bundled one. Quotes real numbers in
   * the confirmation, since the whole point is a machine whose menu differs
   * from the bundled one.
   */
  async function importBundledMenu() {
    const statusEl = document.getElementById('dangerZoneStatus');
    const current = await window.api.menu.listAll();

    const confirmed = await Modal.confirm(
      `Replace this computer's ${current.length} menu item(s) with the bundled menu? ` +
        'Existing photo files are kept, and past bills are not affected.'
    );
    if (!confirmed) return;

    statusEl.textContent = 'Importing…';
    try {
      const r = await window.api.menu.importBundled();
      statusEl.textContent =
        `Imported ${r.items} item(s) in ${r.categories} categories, ${r.imagesCopied} photo(s). ` +
        `Replaced ${r.replacedItems} previous item(s).`;
      await Billing.refreshMenu();
      await MenuScreen.refresh();
    } catch (err) {
      statusEl.textContent = err.message || String(err);
    }
  }

  async function askToClearHistory() {
    const { bills } = await window.api.settings.salesHistoryCounts();
    document.getElementById('dangerConfirmTitle').textContent = 'Clear Sales History';
    document.getElementById('dangerConfirmMessage').textContent =
      `This permanently deletes all ${bills} bill(s) and everything in History and Reports. It cannot be undone.`;
    document.getElementById('dangerConfirmKeeps').textContent =
      'Kept: the menu, categories, item photos, business details, printer settings and passwords. Bill numbering restarts at 1.';
    const input = document.getElementById('dangerConfirmInput');
    input.value = ''; // never carry a previous confirmation over
    document.getElementById('dangerConfirmProceedBtn').disabled = true;
    Modal.open('dangerConfirmModal');
    input.focus();
  }

  async function clearHistoryConfirmed() {
    const statusEl = document.getElementById('dangerZoneStatus');
    Modal.close('dangerConfirmModal');
    statusEl.textContent = 'Clearing…';
    try {
      const r = await window.api.settings.clearSalesHistory();
      statusEl.textContent = `Deleted ${r.deleted} bill(s). Bill numbering restarts at 1.`;
      await HistoryScreen.refresh();
      await ReportsScreen.refresh();
    } catch (err) {
      statusEl.textContent = err.message || String(err);
    }
  }

  async function copyDiagnostics() {
    await navigator.clipboard.writeText(document.getElementById('diagnosticsOutput').textContent);
    const btn = document.getElementById('copyDiagnosticsBtn');
    btn.textContent = 'Copied';
    setTimeout(() => { btn.textContent = 'Copy Result'; }, 1500);
  }

  async function testPrint() {
    const statusEl = document.getElementById('settingsStatus');
    statusEl.textContent = 'Sending test print…';
    const result = await window.api.settings.testPrinter();
    if (!result.success) {
      statusEl.textContent = `Failed: ${result.error}`;
      return;
    }
    // A job sent to a queue Windows still has flagged offline is accepted and
    // held, so "sent" alone would leave the operator watching for paper that
    // only appears on the next poll.
    statusEl.textContent = result.warning ? `Test print sent. ${result.warning}` : 'Test print sent.';
  }

  function clearPasswordFields() {
    ['ownerCurrentPassword', 'ownerNewPassword', 'ownerConfirmPassword',
      'billerNewPassword', 'billerConfirmPassword'].forEach((id) => {
      document.getElementById(id).value = '';
    });
    document.getElementById('passwordChangeStatus').textContent = '';
  }

  async function changeOwnerPassword() {
    const currentPassword = document.getElementById('ownerCurrentPassword').value;
    const newPassword = document.getElementById('ownerNewPassword').value;
    const confirmPassword = document.getElementById('ownerConfirmPassword').value;
    const statusEl = document.getElementById('passwordChangeStatus');

    if (!currentPassword || !newPassword || !confirmPassword) {
      statusEl.textContent = 'Fill in all owner password fields.';
      return;
    }
    if (newPassword !== confirmPassword) {
      statusEl.textContent = 'New owner passwords do not match.';
      return;
    }
    if (newPassword.length < 4) {
      statusEl.textContent = 'New owner password must be at least 4 characters.';
      return;
    }

    const result = await window.api.auth.changePassword({
      targetRole: 'owner',
      currentPassword,
      newPassword,
    });
    if (!result.success) {
      statusEl.textContent = result.error || 'Failed to change owner password.';
      return;
    }
    statusEl.textContent = 'Owner password changed.';
    document.getElementById('ownerCurrentPassword').value = '';
    document.getElementById('ownerNewPassword').value = '';
    document.getElementById('ownerConfirmPassword').value = '';
  }

  async function changeBillerPassword() {
    const newPassword = document.getElementById('billerNewPassword').value;
    const confirmPassword = document.getElementById('billerConfirmPassword').value;
    const statusEl = document.getElementById('passwordChangeStatus');

    if (!newPassword || !confirmPassword) {
      statusEl.textContent = 'Fill in both biller password fields.';
      return;
    }
    if (newPassword !== confirmPassword) {
      statusEl.textContent = 'New biller passwords do not match.';
      return;
    }
    if (newPassword.length < 4) {
      statusEl.textContent = 'New biller password must be at least 4 characters.';
      return;
    }

    const result = await window.api.auth.changePassword({
      targetRole: 'biller',
      newPassword,
    });
    if (!result.success) {
      statusEl.textContent = result.error || 'Failed to change biller password.';
      return;
    }
    statusEl.textContent = 'Biller password changed.';
    document.getElementById('billerNewPassword').value = '';
    document.getElementById('billerConfirmPassword').value = '';
  }

  return { init };
})();
