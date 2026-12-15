const { execFile } = require('child_process');
const settingsRepository = require('../db/settingsRepository');

/**
 * Resolves the Windows print queue at startup instead of trusting the name
 * someone typed into Settings months ago.
 *
 * The interface used to be pure free text (README v1 listed automatic printer
 * discovery as out of scope), which meant a queue renamed by a Windows update,
 * a replaced printer, or a fresh profile with an empty setting all produced the
 * same dead end at the counter: "No printer configured", found only when a
 * customer was already waiting.
 *
 * Ranking is driven by which port a printer is PHYSICALLY attached to, not by
 * queue name. Replacing a printer leaves the old queue behind on its now-dead
 * port, so a name like "RestaurantPrinter" is often the stale one -- exactly
 * what happened when the 80mm unit arrived on USB002 and the old queue stayed
 * broken on USB001. Name is a tie-breaker, never the deciding vote.
 *
 * Deliberately conservative: it never clears a working setting, never selects a
 * virtual printer (silently routing receipts into Print to PDF is worse than
 * failing loudly), and only switches away from a configured queue when that
 * queue has no printer attached and another one demonstrably does.
 */

const PREFERRED_QUEUE_NAME = 'RestaurantPrinter';
const DISCOVERY_TIMEOUT_MS = 8000;

// Queues that accept a job and produce no paper. Never auto-selected.
const VIRTUAL_QUEUE_PATTERNS = [
  /onenote/i, /xps/i, /print to pdf/i, /pdf/i, /fax/i, /vnc/i, /^send to /i,
];

// Drivers that pass raw ESC/POS through to a thermal head. Generic / Text Only
// is the one the app is actually proven against.
const THERMAL_DRIVER_PATTERNS = [
  /generic \/ text only/i, /pos-?80/i, /thermal/i, /receipt/i, /escpos/i,
];

/**
 * Reports every queue, plus whether its port currently has a working USB
 * printer plugged into it. A USBPRINT device's PNPDeviceID ends in the port it
 * is bound to (...\6&35205E42&0&USB002), which is the only reliable way to
 * tell a live port from an abandoned one.
 *
 * WorkOffline is read from Win32_Printer because Get-Printer's PrinterStatus
 * does not reflect it: a queue flagged "Use Printer Offline" happily reports
 * Normal. Leaving it out is what let this picker hand back a queue that
 * windowsRawPrinter then refused to print to -- see isUsable below.
 */
const ENUMERATE_SCRIPT = `
$live = @(Get-CimInstance Win32_PnPEntity -ErrorAction SilentlyContinue |
  Where-Object { $_.PNPDeviceID -like 'USBPRINT\\*' -and $_.ConfigManagerErrorCode -eq 0 } |
  ForEach-Object { if ($_.PNPDeviceID -match '(USB\\d+)$') { $Matches[1] } })
$wmi = @(Get-CimInstance Win32_Printer -ErrorAction SilentlyContinue)
$default = ($wmi | Where-Object Default | Select-Object -First 1).Name
$offline = @($wmi | Where-Object WorkOffline | ForEach-Object { $_.Name })
Get-Printer -ErrorAction SilentlyContinue | ForEach-Object {
  [PSCustomObject]@{
    Name      = $_.Name
    Port      = [string]$_.PortName
    Driver    = [string]$_.DriverName
    Status    = [string]$_.PrinterStatus
    LivePort  = [bool]($live -contains $_.PortName)
    Offline   = [bool]($offline -contains $_.Name)
    IsDefault = [bool]($_.Name -eq $default)
  }
} | ConvertTo-Json -Compress
`;

function runPowerShell(command, timeoutMs) {
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', command],
      { timeout: timeoutMs, windowsHide: true },
      (err, stdout) => (err ? reject(err) : resolve((stdout || '').trim()))
    );
  });
}

/** Every print queue Windows knows about. Returns [] rather than throwing. */
async function listQueues() {
  try {
    const json = await runPowerShell(ENUMERATE_SCRIPT, DISCOVERY_TIMEOUT_MS);
    if (!json) return [];
    const parsed = JSON.parse(json);
    // ConvertTo-Json emits a bare object, not an array, for a single printer.
    return (Array.isArray(parsed) ? parsed : [parsed]).map((p) => ({
      name: p.Name || '',
      port: p.Port || '',
      driver: p.Driver || '',
      status: p.Status || '',
      livePort: Boolean(p.LivePort),
      workOffline: Boolean(p.Offline),
      isDefault: Boolean(p.IsDefault),
    }));
  } catch {
    return []; // no PowerShell, timeout, malformed JSON -- all mean "can't tell"
  }
}

const matchesAny = (text, patterns) => patterns.some((re) => re.test(text));
const isVirtual = (q) =>
  matchesAny(q.name, VIRTUAL_QUEUE_PATTERNS) || matchesAny(q.driver, VIRTUAL_QUEUE_PATTERNS);
// A queue Windows is already tearing down will disappear; never select one.
const isDoomed = (q) => /pendingdeletion/i.test(q.status);
// Error/Offline is what an abandoned queue on a dead port reports. Paper-out
// and similar are NOT counted: that is the right printer, simply out of paper.
const isHealthy = (q) => !/error|offline/i.test(q.status);
// Worth pointing the app at: either a printer is physically on the port, or the
// queue reports itself as working AND Windows has not flagged it offline.
//
// The offline flag only disqualifies a queue with nothing plugged into its
// port. On a live port it is stale Windows state -- set when the printer was
// once switched off, and never cleared by itself -- and windowsRawPrinter now
// prints through it rather than refusing.
const isUsable = (q) => q.livePort || (isHealthy(q) && !q.workOffline);

/** Higher is better; 0 means never pick this one. */
function score(queue) {
  if (isVirtual(queue) || isDoomed(queue)) return 0;

  let points = 1;
  if (queue.livePort) points += 100; // a printer is physically on this port
  // Ranks above driver/port/name so that, with nothing plugged in, a queue
  // reporting Normal beats a leftover one reporting Error. Without this the
  // name tie-breaker alone can select a long-dead queue.
  if (isHealthy(queue)) points += 30;
  // Outweighs the driver/port/name bonuses put together, so an abandoned queue
  // still carrying a stale offline flag can never beat the counter's real one.
  // Without this a queue reporting Normal-but-offline outranked the working
  // queue reporting Error whenever the printer was switched off at launch --
  // the app then wrote that dead queue to settings and every print failed
  // until the next reboot happened to re-enumerate the USB port.
  if (queue.workOffline && !queue.livePort) points -= 40;
  if (matchesAny(queue.driver, THERMAL_DRIVER_PATTERNS)) points += 20;
  if (/^USB\d+$/i.test(queue.port)) points += 10;
  if (queue.name === PREFERRED_QUEUE_NAME) points += 5; // tie-breaker only
  if (queue.isDefault) points += 2;
  return points;
}

function pickBest(queues) {
  const ranked = queues
    .map((queue) => ({ queue, points: score(queue) }))
    .filter((entry) => entry.points > 0)
    .sort((a, b) => b.points - a.points);
  return ranked.length ? ranked[0].queue : null;
}

/**
 * Ensures settings.printer_interface names a queue that exists and has a
 * printer attached. Never throws -- a failure here must not stop the app
 * starting, and must never leave the setting worse than it found it.
 *
 * Returns {status, interface?} where status is one of:
 *   'kept'        already usable, nothing changed
 *   'resolved'    repointed at a better queue
 *   'unresolved'  nothing suitable found, existing value left untouched
 */
async function ensurePrinterConfigured() {
  try {
    const current = (settingsRepository.getAll().printer_interface || '').trim();

    // A network printer can't be verified through Get-Printer, so leave any
    // tcp:// setting exactly as the owner configured it.
    if (current && !/^printer:/i.test(current)) return { status: 'kept', interface: current };

    const queues = await listQueues();
    if (!queues.length) return { status: 'unresolved' };

    const currentName = /^printer:(.+)$/i.exec(current)?.[1].trim();
    const currentQueue = currentName ? queues.find((q) => q.name === currentName) : null;
    const best = pickBest(queues);

    // Stay put unless the configured queue is gone, or is unusable while a
    // candidate is usable. When the printer is simply switched off every USB
    // queue looks equally bad, so nothing is usable and nothing moves -- which
    // is what stops this thrashing overnight onto the wrong queue.
    if (currentQueue) {
      const strictlyBetter = best && !isUsable(currentQueue) && isUsable(best);
      if (!strictlyBetter) return { status: 'kept', interface: current };
    }

    if (!best) return { status: 'unresolved' };

    const resolved = `printer:${best.name}`;
    if (resolved === current) return { status: 'kept', interface: current };

    settingsRepository.update({ printer_interface: resolved });
    return { status: 'resolved', interface: resolved };
  } catch {
    return { status: 'unresolved' };
  }
}

module.exports = { ensurePrinterConfigured, __test: { listQueues, pickBest, score } };
