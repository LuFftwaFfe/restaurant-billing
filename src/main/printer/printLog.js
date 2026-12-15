const fs = require('fs');
const path = require('path');
const { app } = require('electron');

/**
 * A one-line-per-attempt record of what the printer did.
 *
 * The fault this exists for is intermittent: the counter sees "Printer not
 * reachable", reboots, and by the time anyone can look the evidence is gone.
 * Without a log the next occurrence is guesswork all over again.
 *
 * Deliberately a flat text file in userData, never the database: this is
 * diagnostic noise with a retention policy, and it must never share a
 * transaction -- or a failure mode -- with the bill records.
 *
 * Best-effort throughout. A logging failure must never turn a successful print
 * into a failed one, so every path here swallows its errors.
 */

const MAX_BYTES = 256 * 1024; // a few months of counter traffic; trimmed in half when hit

function logPath() {
  return path.join(app.getPath('userData'), 'print-log.txt');
}

/**
 * Keeps the file bounded without a rotation scheme: once it grows past the cap,
 * drop the oldest half. Cutting at the first newline avoids leaving a torn
 * line at the top.
 */
function trimIfOversized(file) {
  try {
    if (!fs.existsSync(file) || fs.statSync(file).size <= MAX_BYTES) return;
    const kept = fs.readFileSync(file, 'utf8').slice(-Math.floor(MAX_BYTES / 2));
    const firstBreak = kept.indexOf('\n');
    fs.writeFileSync(file, firstBreak === -1 ? kept : kept.slice(firstBreak + 1), 'utf8');
  } catch {
    // A trim failure just means the file stays large. Not worth surfacing.
  }
}

/**
 * Appends one attempt. `fields` is free-form; whatever is present is written as
 * key=value, so a caller can add context without this needing to know about it.
 */
function record(fields) {
  try {
    const stamp = new Date().toISOString();
    const body = Object.entries(fields)
      .filter(([, value]) => value !== undefined && value !== null && value !== '')
      // Newlines in a Windows error message would otherwise break one attempt
      // into several apparent log lines.
      .map(([key, value]) => `${key}=${String(value).replace(/\s+/g, ' ').trim()}`)
      .join('  ');

    const file = logPath();
    trimIfOversized(file);
    fs.appendFileSync(file, `${stamp}  ${body}\n`, 'utf8');
  } catch {
    // No userData, read-only disk, file locked -- printing still matters more.
  }
}

module.exports = { record, logPath };
