const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');

/**
 * Sends raw ESC/POS bytes to a named Windows print queue.
 *
 * node-thermal-printer's own "printer:<name>" interface can't be used: it
 * requires a native printing module passed as `driver`
 * (lib/interfaces/printer.js throws "No driver set!" without one), and that
 * module needs a Visual Studio C++ toolchain to compile, which the counter
 * machines don't have. Its fallback File interface is no good either — its
 * isPrinterConnected() is just fs.existsSync(), which is false for a printer
 * name or a COM port, so printing was blocked before any bytes were sent.
 *
 * Instead we hand the bytes to the Windows spooler ourselves via winspool.drv
 * (OpenPrinter/StartDocPrinter/WritePrinter with datatype RAW), P/Invoked
 * from PowerShell. Add-Type compiles that with the in-box .NET compiler, so
 * there is nothing to build at install time and no native dependency.
 *
 * Returns an object matching node-thermal-printer's Interface contract;
 * core.js's getInterface() passes a non-string interface straight through
 * (lib/interfaces/index.js), so this can be handed to it directly.
 */

// Written to a temp file at runtime rather than shipped as a .ps1: inside the
// packaged app the source lives in app.asar, and PowerShell cannot execute a
// script from a virtual asar path.
const POWERSHELL_SCRIPT = `
param(
  [Parameter(Mandatory = $true)][string]$PrinterName,
  [Parameter(Mandatory = $true)][string]$DataFile
)
$ErrorActionPreference = 'Stop'

Add-Type @'
using System;
using System.Runtime.InteropServices;

public class RawPrinterHelper {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public class DOCINFO {
        [MarshalAs(UnmanagedType.LPWStr)] public string pDocName;
        [MarshalAs(UnmanagedType.LPWStr)] public string pOutputFile;
        [MarshalAs(UnmanagedType.LPWStr)] public string pDataType;
    }

    [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern bool OpenPrinter(string src, out IntPtr hPrinter, IntPtr pd);
    [DllImport("winspool.drv", SetLastError = true)]
    public static extern bool ClosePrinter(IntPtr hPrinter);
    [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern bool StartDocPrinter(IntPtr hPrinter, int level, [In, MarshalAs(UnmanagedType.LPStruct)] DOCINFO di);
    [DllImport("winspool.drv", SetLastError = true)]
    public static extern bool EndDocPrinter(IntPtr hPrinter);
    [DllImport("winspool.drv", SetLastError = true)]
    public static extern bool StartPagePrinter(IntPtr hPrinter);
    [DllImport("winspool.drv", SetLastError = true)]
    public static extern bool EndPagePrinter(IntPtr hPrinter);
    [DllImport("winspool.drv", SetLastError = true)]
    public static extern bool WritePrinter(IntPtr hPrinter, IntPtr pBytes, int dwCount, out int dwWritten);

    public static void SendBytes(string printerName, byte[] bytes) {
        IntPtr hPrinter;
        if (!OpenPrinter(printerName, out hPrinter, IntPtr.Zero))
            throw new Exception("Could not open printer '" + printerName + "' (error " + Marshal.GetLastWin32Error() + ")");
        try {
            DOCINFO di = new DOCINFO();
            di.pDocName = "Restaurant Billing Receipt";
            di.pDataType = "RAW";
            if (!StartDocPrinter(hPrinter, 1, di))
                throw new Exception("StartDocPrinter failed (error " + Marshal.GetLastWin32Error() + ")");
            try {
                if (!StartPagePrinter(hPrinter))
                    throw new Exception("StartPagePrinter failed (error " + Marshal.GetLastWin32Error() + ")");
                IntPtr buf = Marshal.AllocCoTaskMem(bytes.Length);
                try {
                    Marshal.Copy(bytes, 0, buf, bytes.Length);
                    int written;
                    if (!WritePrinter(hPrinter, buf, bytes.Length, out written))
                        throw new Exception("WritePrinter failed (error " + Marshal.GetLastWin32Error() + ")");
                    if (written != bytes.Length)
                        throw new Exception("Only " + written + " of " + bytes.Length + " bytes reached the printer");
                } finally { Marshal.FreeCoTaskMem(buf); }
                EndPagePrinter(hPrinter);
            } finally { EndDocPrinter(hPrinter); }
        } finally { ClosePrinter(hPrinter); }
    }
}
'@

[RawPrinterHelper]::SendBytes($PrinterName, [System.IO.File]::ReadAllBytes($DataFile))
Write-Output "OK"
`;

let cachedScriptPath = null;

function getScriptPath() {
  if (cachedScriptPath && fs.existsSync(cachedScriptPath)) return cachedScriptPath;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-print-'));
  cachedScriptPath = path.join(dir, 'rawprint.ps1');
  fs.writeFileSync(cachedScriptPath, POWERSHELL_SCRIPT, 'utf8');
  return cachedScriptPath;
}

function runPowerShell(args, timeoutMs) {
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', ...args],
      { timeout: timeoutMs, windowsHide: true },
      (err, stdout, stderr) => {
        if (err) {
          reject(new Error(extractErrorMessage(stderr, err)));
          return;
        }
        resolve((stdout || '').trim());
      }
    );
  });
}

/**
 * Digs the meaningful sentence out of a PowerShell failure. A terminating
 * error raised inside the Add-Type'd C# arrives wrapped in script-path and
 * "Exception calling ..." boilerplate; the part worth showing the billing
 * manager is the quoted inner message.
 */
function extractErrorMessage(stderr, err) {
  const text = (stderr || '').trim();
  if (!text) return err.message;

  const inner = /argument\(s\):\s*"([^"]+)"/.exec(text);
  if (inner) return inner[1];

  // Otherwise take the first non-empty line, minus any leading script path.
  const firstLine = text.split(/\r?\n/).find((l) => l.trim());
  return (firstLine || err.message).replace(/^.*\.ps1\s*:\s*/, '').trim();
}

/**
 * Escapes a queue name for embedding in the WQL filter, which sits inside a
 * PowerShell double-quoted string. Three layers bite, in this order:
 * backslash is WQL's escape character (a shared network queue is
 * \\server\queue), a single quote ends the WQL literal, and `$` would be
 * expanded by PowerShell before WQL ever saw it.
 */
function wqlLiteral(printerName) {
  return printerName
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "''")
    .replace(/\$/g, '`$');
}

/**
 * Asks Windows about the queue. One of:
 *   'OK'       exists, and not flagged offline
 *   'OFFLINE'  exists, but flagged "Use Printer Offline"
 *   'MISSING'  no queue by that exact name
 *   'UNKNOWN'  the query itself failed or timed out
 *
 * 'UNKNOWN' is deliberately distinct from 'MISSING'. Collapsing the two is
 * what turned a transient WMI hiccup into "Printer not reachable. Check it is
 * powered on" -- advice that sent the counter to look at a printer which was
 * never the problem.
 */
async function getQueueStatus(printerName) {
  const out = await runPowerShell(
    [
      '-Command',
      `$p = Get-CimInstance Win32_Printer -Filter "Name='${wqlLiteral(printerName)}'";` +
        ' if ($p) { if ($p.WorkOffline) { "OFFLINE" } else { "OK" } } else { "MISSING" }',
    ],
    10000
  ).catch(() => 'UNKNOWN');
  return ['OK', 'OFFLINE', 'MISSING'].includes(out) ? out : 'UNKNOWN';
}

/**
 * Builds an interface object for the given Windows printer queue name,
 * shaped the way node-thermal-printer expects.
 */
function createWindowsRawPrinter(printerName) {
  return {
    /** The raw verdict, for callers that want to explain the failure. */
    getQueueStatus() {
      return getQueueStatus(printerName);
    },

    /**
     * Boolean, because node-thermal-printer's Interface contract demands one.
     * Only a genuinely MISSING queue blocks the job: an offline flag is sticky
     * Windows state that outlives the condition that set it, and Windows holds
     * a job for such a queue and releases it on the next poll. UNKNOWN proceeds
     * too -- letting the spooler produce a real error beats guessing from a
     * failed status query.
     */
    async isPrinterConnected() {
      return (await getQueueStatus(printerName)) !== 'MISSING';
    },

    async execute(buffer) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-job-'));
      const dataPath = path.join(dir, `${crypto.randomUUID()}.bin`);
      fs.writeFileSync(dataPath, buffer);
      try {
        await runPowerShell(
          ['-File', getScriptPath(), '-PrinterName', printerName, '-DataFile', dataPath],
          20000
        );
        return 'Print done';
      } finally {
        // Receipts can contain rendered Tamil bitmaps, so don't leave these
        // lying around in temp.
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
  };
}

module.exports = { createWindowsRawPrinter };
