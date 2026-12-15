const { printer: ThermalPrinter, types: PrinterTypes } = require('node-thermal-printer');
const settingsRepository = require('../db/settingsRepository');
const printerDiscovery = require('./printerDiscovery');
const printLog = require('./printLog');
const { buildCustomerCopy, buildOwnerCopy } = require('./receiptFormatter');
const { createTamilRenderer } = require('./tamilImageRenderer');
const { createWindowsRawPrinter } = require('./windowsRawPrinter');

/**
 * Builds a fresh ThermalPrinter instance from current settings.
 * Interface is expected to be one of:
 *   - "printer:<Windows Printer Name>"  (recommended: add the printer in
 *      Windows first, then reference the queue name exactly)
 *   - "tcp://<host>:<port>" for a network/Ethernet printer
 *
 * "printer:" is handled by our own windowsRawPrinter rather than
 * node-thermal-printer's built-in one, which needs a native module that
 * requires a C++ toolchain to compile — see windowsRawPrinter.js.
 *
 * The raw interface is handed back alongside the printer so callers can ask it
 * WHY it is unhappy; ThermalPrinter only re-exposes a bare boolean.
 *
 * Not cached across calls — settings can change between prints (discovery
 * rewrites the interface on recovery), and re-constructing is negligible.
 */
function buildPrinter(settings) {
  const iface = (settings.printer_interface || '').trim();
  if (!iface) {
    throw new Error(
      'No printer configured. Set the printer interface in Settings first.'
    );
  }

  const windowsQueue = /^printer:(.+)$/i.exec(iface);
  const queueName = windowsQueue ? windowsQueue[1].trim() : null;
  const rawInterface = queueName ? createWindowsRawPrinter(queueName) : null;

  const printer = new ThermalPrinter({
    type: PrinterTypes.EPSON, // most ESC/POS thermal printers speak the Epson dialect
    // getInterface() passes a non-string interface straight through, which is
    // how our raw-spooler implementation gets substituted in.
    interface: rawInterface || iface,
    width: parseInt(settings.printer_char_width, 10) || 48,
    removeSpecialCharacters: false,
    options: { timeout: 5000 },
  });

  return { printer, rawInterface, queueName, iface };
}

/**
 * Asks the interface whether it is ready, normalised to the same vocabulary for
 * a Windows queue and a network printer: 'OK' | 'OFFLINE' | 'MISSING' |
 * 'UNKNOWN'. Only 'MISSING' means "do not even try".
 */
async function resolveStatus({ printer, rawInterface }) {
  if (rawInterface) return rawInterface.getQueueStatus();
  // A tcp:// printer has no queue to inspect; the socket probe is the whole test.
  const reachable = await printer.isPrinterConnected().catch(() => false);
  return reachable ? 'OK' : 'MISSING';
}

/**
 * Whether a failure happened before any byte could have reached the paper, and
 * is therefore safe to retry.
 *
 * A whitelist, never a blacklist. Retrying a job that may have already printed
 * hands the customer two receipts for one sale, which is worse than the error
 * we are recovering from — so anything unrecognised, a partial write and a
 * spooler timeout included, is treated as "may have printed" and left alone.
 */
function isPreWriteFailure(message) {
  const text = String(message || '');
  if (/WritePrinter failed|Only \d+ of \d+ bytes/i.test(text)) return false;
  return /Could not open printer|StartDocPrinter failed|StartPagePrinter failed|error (?:5|1801)\)/i.test(
    text
  );
}

/** Operator-facing wording for a queue that Windows does not have. */
function missingQueueMessage(queueName, iface) {
  return queueName
    ? `No printer queue named "${queueName}" exists on this PC. Open Settings to ` +
        'choose the right one, or run the 80mm printer setup tool to create it.'
    : `Could not reach the printer at ${iface}. Check the address in Settings.`;
}

/**
 * One end-to-end print attempt. Returns
 * {success, status, error?, retryable} and never throws.
 */
async function attemptPrint(bill) {
  let tamilRenderer;
  try {
    const settings = settingsRepository.getAll();
    const context = buildPrinter(settings);
    const { printer, queueName, iface } = context;

    const status = await resolveStatus(context);
    if (status === 'MISSING') {
      return {
        success: false,
        status,
        retryable: true, // nothing was sent, so re-resolving and retrying is safe
        error: missingQueueMessage(queueName, iface),
      };
    }

    const dotWidth = parseInt(settings.printer_dot_width, 10) || 576;
    // Both widths: the renderer lays its columns out on the same
    // dots-per-character grid the text rows use, so the two line up.
    tamilRenderer = createTamilRenderer(dotWidth, printer.getWidth());

    await buildCustomerCopy(printer, bill, settings, tamilRenderer); // customer copy first
    if (bill.order_type !== 'dine_in') {
      await buildOwnerCopy(printer, bill, settings, tamilRenderer); // kitchen copy, parcel only
    }
    await printer.execute();
    return { success: true, status };
  } catch (err) {
    const error = err.message || String(err);
    return { success: false, status: 'ERROR', error, retryable: isPreWriteFailure(error) };
  } finally {
    if (tamilRenderer) tamilRenderer.close();
  }
}

/**
 * Prints the given bill (with .items already loaded).
 *
 * A parcel order prints a customer copy followed by a kitchen copy; a dine-in
 * order prints the customer copy alone, since the food is plated at the table
 * and the kitchen token is just wasted paper. Dine-in never reaches here when
 * the bill is generated — that path saves only (see ipc/orderHandlers.js) — so
 * this branch exists for the History reprint a dine-in customer asks for, which
 * wants the customer copy and nothing else.
 * node-thermal-printer's cut() only appends to an internal buffer and
 * execute() flushes it once, so queuing both receipts (two cut()s) before a
 * single execute() is safe and prints them as one job.
 *
 * On a safe-to-retry failure it re-runs queue discovery and tries once more.
 * That is the same repair a reboot was performing by hand: discovery otherwise
 * runs only at startup (main.js), so a counter whose printer was switched on
 * after the app opened stayed pointed at the wrong queue all day.
 *
 * Never throws — returns {success, error?}.
 */
async function printBill(bill) {
  const first = await attemptPrint(bill);
  if (first.success) {
    printLog.record({ bill: bill.id, event: 'print', status: first.status, result: 'ok' });
    return { success: true };
  }

  if (!first.retryable) {
    printLog.record({
      bill: bill.id,
      event: 'print',
      status: first.status,
      result: 'failed',
      retried: 'no',
      error: first.error,
    });
    return { success: false, error: first.error };
  }

  // Only worth a second attempt if discovery actually moved us somewhere new;
  // retrying against the identical configuration just fails identically.
  const recovery = await printerDiscovery.ensurePrinterConfigured();
  if (recovery.status !== 'resolved') {
    printLog.record({
      bill: bill.id,
      event: 'print',
      status: first.status,
      result: 'failed',
      recovery: recovery.status,
      error: first.error,
    });
    return { success: false, error: first.error };
  }

  const second = await attemptPrint(bill);
  printLog.record({
    bill: bill.id,
    event: 'print-retry',
    status: second.status,
    result: second.success ? 'ok' : 'failed',
    recovered_to: recovery.interface,
    error: second.error,
  });
  return second.success ? { success: true } : { success: false, error: second.error };
}

/**
 * A '1234567890' ruler of exactly `width` characters. Printed by the test
 * slip so the operator can see at a glance whether the configured character
 * width matches the roll: if the ruler wraps onto a second line the width is
 * too high, and if it stops short of the paper edge it is too low. Cheaper to
 * read than measuring the paper.
 */
function buildRuler(width) {
  return '1234567890'.repeat(Math.ceil(width / 10)).slice(0, width);
}

/** Sends a short test slip to validate the current printer configuration. */
async function testConnection() {
  try {
    const settings = settingsRepository.getAll();
    const context = buildPrinter(settings);
    const { printer, queueName, iface } = context;

    const status = await resolveStatus(context);
    if (status === 'MISSING') {
      printLog.record({ event: 'test', status, result: 'failed' });
      return { success: false, error: missingQueueMessage(queueName, iface) };
    }

    const width = printer.getWidth();

    printer.alignCenter();
    printer.println('Test Print - Restaurant Billing');
    printer.println(new Date().toLocaleString('en-IN'));
    printer.newLine();

    printer.alignLeft();
    printer.println(buildRuler(width));
    printer.println('-'.repeat(width));
    printer.println(`Width: ${width} characters`);
    printer.newLine();
    printer.println('Both lines above must reach the paper edge');
    printer.println('without wrapping.');
    printer.cut();
    await printer.execute();

    printLog.record({ event: 'test', queue: queueName || iface, status, result: 'ok' });
    // A queue Windows still has flagged offline accepts the job and holds it,
    // so say so rather than letting the operator wait for paper that is only
    // released on the next poll.
    return status === 'OFFLINE'
      ? {
          success: true,
          warning:
            'Sent, but Windows still has this printer marked "Use Printer Offline". ' +
            'If nothing prints, clear that flag in Printers & scanners.',
        }
      : { success: true };
  } catch (err) {
    const error = err.message || String(err);
    printLog.record({ event: 'test', result: 'failed', error });
    return { success: false, error };
  }
}

// __test mirrors the convention in printerDiscovery.js: the retry gate decides
// whether a customer can be handed two receipts for one sale, so it needs to be
// exercisable without a printer attached.
module.exports = { printBill, testConnection, __test: { isPreWriteFailure, buildRuler } };
