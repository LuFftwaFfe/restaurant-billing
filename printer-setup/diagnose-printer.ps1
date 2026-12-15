<#
  Restaurant Billing - "Printer not reachable" diagnostic.

  That message is produced BEFORE a single byte is sent to the printer. It
  comes from the pre-flight check in src/main/printer/windowsRawPrinter.js
  (isQueueAvailable), which asks Windows exactly one question:

      Get-CimInstance Win32_Printer -Filter "Name='<configured queue>'"
        no row            -> MISSING  -> "not reachable"
        row, WorkOffline  -> OFFLINE  -> "not reachable"
        row, online       -> OK       -> printing proceeds

  So the printer can be powered on, plugged in, and printing fine from Notepad,
  and the app will still refuse - if the queue NAME it was told to use is not
  the queue that exists, or if Windows has latched "Use Printer Offline" on it.

  This script reproduces that exact check and reports which of the two it is.
  Read-only: it changes nothing, and needs no administrator rights.
#>

$ErrorActionPreference = 'Continue'

function Head ($m) { Write-Output ''; Write-Output "=== $m ===" }
function OK   ($m) { Write-Output "  OK      - $m" }
function Warn ($m) { Write-Output "  WARNING - $m" }
function Bad  ($m) { Write-Output "  PROBLEM - $m" }
function Say  ($m) { Write-Output "            $m" }

Write-Output '============================================================'
Write-Output ' Restaurant Billing - printer diagnostic'
Write-Output (' ' + (Get-Date).ToString('dd-MM-yyyy HH:mm') + '   PC: ' + $env:COMPUTERNAME)
Write-Output '============================================================'

# --- 1. What queue is the app actually configured to use? -------------------
# Pulled out of the app's SQLite file by byte-scan rather than a SQL query, so
# this needs no sqlite tooling on the counter machine. The settings table
# stores "printer:<Queue Name>" as plain text, so it survives the raw read.
Head '1. Configured printer interface'

# Electron names userData from package.json's "name", NOT build.productName, so
# the folder is "restaurant-billing" and not "Restaurant Billing". Getting this
# wrong makes the script silently report "no database" on a machine that has one
# and then diagnose the DEFAULT queue name instead of the configured one.
$dbPath = Join-Path $env:APPDATA 'restaurant-billing\restaurant-billing.db'
$configured = $null

if (-not (Test-Path $dbPath)) {
  Warn "app database not found at: $dbPath"
  Say  'Has the app been launched on this PC yet? Falling back to the default name.'
  $configured = 'RestaurantPrinter'
} else {
  try {
    $bytes = [System.IO.File]::ReadAllBytes($dbPath)
    # Latin-1 maps one byte to one char, so string offsets stay byte offsets.
    # UTF-8 would not: the menu holds Tamil names, whose multi-byte characters
    # shift every later index and made the header bytes below read as garbage.
    $text = [System.Text.Encoding]::GetEncoding(28591).GetString($bytes)

    # The value is decoded from the SQLite record rather than pattern-matched.
    # A stored string carries no terminator -- it runs straight into the next
    # field -- so scanning for printable characters silently absorbs whatever
    # follows and reports 'RestaurantPrinter1' as 'RestaurantPrinter13'.
    #
    # A settings row is (key TEXT, value TEXT), serialised as:
    #   [header size][serial type of key][serial type of value][key][value]
    # and a TEXT serial type is 2*length + 13. So the byte immediately before
    # the key gives the value's exact length.
    $key = 'printer_interface'
    $keyType = 2 * $key.Length + 13
    $from = 0
    while (($i = $text.IndexOf($key, $from)) -ge 2) {
      $from = $i + 1
      $valueType = $bytes[$i - 1]
      # 1-byte varints only; a queue name long enough to need two is not real.
      if ($bytes[$i - 2] -eq $keyType -and $valueType -ge 13 -and $valueType -lt 128) {
        $len = [int](($valueType - 13) / 2)
        if ($len -gt 0 -and ($i + $key.Length + $len) -le $bytes.Length) {
          # Decoded as UTF-8 from the raw bytes, not sliced out of the Latin-1
          # view, so a non-ASCII queue name survives.
          $candidate = [System.Text.Encoding]::UTF8.GetString($bytes, $i + $key.Length, $len)
          # Later pages hold newer writes, so keep scanning and keep the last
          # well-formed one.
          if ($candidate -match '^(printer:|tcp://)') { $configured = $candidate }
        }
      }
    }

    if ($configured -like 'printer:*') {
      $configured = $configured.Substring(8).Trim()
      OK "app is configured for queue: '$configured'"
      Say "(read from $dbPath)"
    } elseif ($configured) {
      Warn "a network printer is configured: $configured"
      Say  'This script checks Windows print queues; a tcp:// printer is not one.'
      $configured = $null
    } else {
      Warn 'could not read the printer setting out of the database.'
      Say  'Falling back to the default queue name.'
      $configured = 'RestaurantPrinter'
    }
  } catch {
    Warn "could not read the app database: $($_.Exception.Message)"
  }
}

# --- 2. Every print queue Windows knows about -------------------------------
Head '2. Print queues on this PC'

$live = @(Get-CimInstance Win32_PnPEntity -ErrorAction SilentlyContinue |
  Where-Object { $_.PNPDeviceID -like 'USBPRINT\*' -and $_.ConfigManagerErrorCode -eq 0 } |
  ForEach-Object { if ($_.PNPDeviceID -match '(USB\d+)$') { $Matches[1] } })

if ($live.Count -gt 0) { OK ('USB printer physically detected on port: ' + ($live -join ', ')) }
else { Bad 'NO USB printer is physically detected. Check power and the USB cable.' }

$queues = @(Get-Printer -ErrorAction SilentlyContinue)
if ($queues.Count -eq 0) {
  Bad 'Windows reports no print queues at all. Run PrinterSetup-80mm.exe as administrator.'
} else {
  foreach ($q in $queues) {
    $wmi = Get-CimInstance Win32_Printer -Filter "Name='$($q.Name.Replace("'","''"))'" -ErrorAction SilentlyContinue
    $offline = if ($wmi) { [string]$wmi.WorkOffline } else { '?' }
    $onLive  = if ($live -contains $q.PortName) { 'YES' } else { 'no ' }
    $mark    = if ($q.Name -eq $configured) { '>>' } else { '  ' }
    Write-Output ("  $mark {0,-28} port={1,-8} live={2} offline={3,-5} status={4} driver={5}" -f `
      $q.Name, $q.PortName, $onLive, $offline, $q.PrinterStatus, $q.DriverName)
  }
  Say ''
  Say '">>" marks the queue the app is configured to use.'
  Say 'live=YES means a printer is physically plugged into that port.'
}

# --- 3. The app's own check, run verbatim -----------------------------------
# This is the line that decides between printing and the error dialog.
Head '3. The exact check the app performs'

$verdict = 'SKIPPED'
if (-not $configured) {
  Warn 'skipped - no queue name was resolved in step 1.'
} else {
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  $safe = $configured.Replace("'", "''")
  $p = Get-CimInstance Win32_Printer -Filter "Name='$safe'" -ErrorAction SilentlyContinue
  $sw.Stop()

  if (-not $p) { $verdict = 'MISSING' }
  elseif ($p.WorkOffline) { $verdict = 'OFFLINE' }
  else { $verdict = 'OK' }

  Say "query took $($sw.ElapsedMilliseconds) ms (the app gives up after 10000 ms)"

  switch ($verdict) {
    'OK' {
      OK "the queue '$configured' exists and Windows reports it online."
      Say 'The app should be able to print. If it still fails, the failure is'
      Say 'later in the job - see step 4.'
    }
    'OFFLINE' {
      Bad "'$configured' exists but Windows has it marked USE PRINTER OFFLINE."
      Say 'This is a sticky flag. Windows sets it when the printer was switched'
      Say 'off or unplugged once, and it does NOT clear itself when the printer'
      Say 'comes back. The app refuses to print while it is set.'
      Say ''
      Say 'FIX - Settings > Bluetooth & devices > Printers & scanners >'
      Say "      $configured > Printer settings, and untick 'Use Printer Offline'."
      Say '      Then clear any stuck jobs still sitting in the queue.'
      Say ''
      Say '      Or, from an elevated PowerShell:  Restart-Service Spooler'
    }
    'MISSING' {
      Bad "there is NO print queue on this PC named exactly '$configured'."
      Say 'The app is pointed at a queue that does not exist. The name must match'
      Say 'character for character, spaces included.'
      Say ''
      Say 'FIX - either run PrinterSetup-80mm.exe as administrator (it creates the'
      Say "      'RestaurantPrinter' queue on whichever USB port is live), or open"
      Say '      the app Settings (gear icon) and set Printer Interface to'
      Say '      printer:<one of the queue names listed in step 2 above>.'
      Say ''
      Say '      The app also re-resolves the queue by itself, but only at'
      Say '      STARTUP - so if the printer was set up after the app was already'
      Say '      open, closing and reopening the app may fix it on its own.'
    }
  }
}

# --- 4. Can the spooler actually be opened? ---------------------------------
# Passing step 3 and failing here means the queue exists but the job is being
# rejected: a permissions or driver problem rather than a naming one.
Head '4. Raw spooler handle (same path the app uses)'

if ($verdict -ne 'OK') {
  Warn 'skipped - step 3 must pass first.'
} else {
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class RbDiag {
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern bool OpenPrinter(string src, out IntPtr hPrinter, IntPtr pd);
  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool ClosePrinter(IntPtr hPrinter);
  public static int TryOpen(string name) {
    IntPtr h;
    if (!OpenPrinter(name, out h, IntPtr.Zero)) return Marshal.GetLastWin32Error();
    ClosePrinter(h);
    return 0;
  }
}
'@ -ErrorAction SilentlyContinue

  try {
    $code = [RbDiag]::TryOpen($configured)
    if ($code -eq 0) {
      OK 'the spooler accepted a handle to the queue. Printing should work.'
      Say 'For a real test slip, run PrinterSetup-80mm.exe (it prints a ruler), or'
      Say 'use Test Print in the app Settings.'
    } else {
      Bad "OpenPrinter failed with Windows error $code."
      if ($code -eq 5)    { Say 'Error 5 = access denied. Try running this script as administrator.' }
      if ($code -eq 1801) { Say 'Error 1801 = invalid printer name - it does not match a queue.' }
    }
  } catch {
    Warn "could not test the spooler: $($_.Exception.Message)"
    Say  'If this says Add-Type is blocked, PowerShell is in Constrained Language'
    Say  'mode on this PC (AppLocker / security policy). The app cannot print at'
    Say  'all in that state, because it prints through the same mechanism.'
  }
}

Write-Output ''
Write-Output '============================================================'
Write-Output ' Send this whole output back to whoever maintains the app.'
Write-Output '============================================================'
