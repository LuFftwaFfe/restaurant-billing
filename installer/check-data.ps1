<#
  Restaurant Billing - what is on this computer right now.

  Run it BEFORE installing and AGAIN afterwards, then compare the two. If the
  numbers match, the upgrade kept everything.

  Read-only: it opens the database read-only and changes no setting. Close the
  app first if you can, so nothing is mid-write.

  Exact row counts come from the app's OWN bundled SQLite module, driven through
  the installed Restaurant Billing.exe with ELECTRON_RUN_AS_NODE. That works
  with any version already on the machine, so the "before" run needs nothing
  installed but the old app. With no app installed there is no data either, and
  the file-level facts below are still reported.
#>

$ErrorActionPreference = 'Continue'

function Say ($m) { Write-Output $m }
function Row ($k, $v) { Write-Output ("  {0,-22} {1}" -f $k, $v) }

Say '============================================================'
Say ' Restaurant Billing - data check'
Say (' ' + (Get-Date).ToString('dd-MM-yyyy HH:mm') + '   PC: ' + $env:COMPUTERNAME)
Say '============================================================'

# --- Installed version ------------------------------------------------------
# The app is a per-user install, so it registers under HKCU, not HKLM.
Say ''
Say '--- Installed app ---'
$installDir = $null
foreach ($root in @(
  'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall',
  'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall',
  'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall')) {
  if (-not (Test-Path $root)) { continue }
  Get-ChildItem $root -ErrorAction SilentlyContinue | ForEach-Object {
    $p = Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue
    if ($p.DisplayName -like '*Restaurant Billing*') {
      Row 'version' $p.DisplayVersion
      if ($p.InstallLocation) { $installDir = $p.InstallLocation }
    }
  }
}
# electron-builder does not always record InstallLocation, so fall back to the
# fixed per-user path it installs to.
if (-not $installDir) { $installDir = Join-Path $env:LOCALAPPDATA 'Programs\restaurant-billing' }
$appExe = Join-Path $installDir 'Restaurant Billing.exe'
if (Test-Path $appExe) { Row 'installed at' $installDir }
else { Row 'installed at' 'not found (or installed for another Windows user)' }

# --- The data ---------------------------------------------------------------
# userData is named from package.json "name", so the folder is
# "restaurant-billing" - NOT the "Restaurant Billing" product name.
$dataDir = Join-Path $env:APPDATA 'restaurant-billing'
$dbPath = Join-Path $dataDir 'restaurant-billing.db'

Say ''
Say '--- Data ---'
Row 'data folder' $dataDir

if (-not (Test-Path $dbPath)) {
  Row 'database' 'NOT FOUND - this PC has no data yet'
  Say ''
  Say '============================================================'
  exit 0
}

$dbFile = Get-Item $dbPath
Row 'database' ("{0:N0} bytes, last written {1}" -f $dbFile.Length, $dbFile.LastWriteTime)

# The -wal file holds writes not yet folded into the main file. A backup that
# omits it can be missing the most recent bills.
$wal = "$dbPath-wal"
if (Test-Path $wal) { Row 'pending (-wal)' ("{0:N0} bytes" -f (Get-Item $wal).Length) }

$imagesDir = Join-Path $dataDir 'images'
if (Test-Path $imagesDir) {
  Row 'menu photos' ("{0} files" -f @(Get-ChildItem $imagesDir -File -Recurse -ErrorAction SilentlyContinue).Count)
}

# --- Exact row counts, via the app's own SQLite -----------------------------
Say ''
Say '--- Contents (these are what must match before and after) ---'

$counted = $false
if (Test-Path $appExe) {
  $work = Join-Path $env:TEMP ('rb-datacheck-' + [Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $work -Force | Out-Null
  $js = Join-Path $work 'counts.js'
  $out = Join-Path $work 'counts.txt'

  # A packaged Electron app is a GUI binary: its stdout never reaches this
  # console, so the helper reports through a file instead.
  @'
const fs = require('fs');
const out = [];
try {
  const Database = require(process.argv[2]);
  const db = new Database(process.argv[3], { readonly: true });
  for (const t of ['bills', 'bill_items', 'menu_items', 'categories', 'cash_sessions']) {
    try { out.push(t + '=' + db.prepare('SELECT COUNT(*) c FROM ' + t).get().c); }
    catch (e) { out.push(t + '=n/a'); }
  }
  try {
    const s = db.prepare('SELECT key, value FROM settings').all();
    for (const k of ['business_name', 'printer_interface', 'printer_char_width', 'printer_dot_width']) {
      const row = s.find((r) => r.key === k);
      if (row) out.push(k + '=' + row.value);
    }
  } catch (e) { /* older schema */ }
  try { out.push('migrations=' + db.prepare('SELECT COUNT(*) c FROM schema_migrations').get().c); }
  catch (e) { out.push('migrations=0'); }
  db.close();
} catch (e) {
  out.push('error=' + e.message.split('\n')[0]);
}
fs.writeFileSync(process.argv[4], out.join('\n'), 'utf8');
'@ | Set-Content -Path $js -Encoding utf8

  # Required from inside app.asar, not app.asar.unpacked: the unpacked copy
  # cannot resolve its own 'bindings' dependency, which lives in the archive.
  $sqliteModule = Join-Path $installDir 'resources\app.asar\node_modules\better-sqlite3'
  $env:ELECTRON_RUN_AS_NODE = '1'
  try {
    Start-Process -FilePath $appExe -ArgumentList @("`"$js`"", "`"$sqliteModule`"", "`"$dbPath`"", "`"$out`"") `
      -Wait -WindowStyle Hidden -ErrorAction Stop | Out-Null
  } catch {
    Row 'read failed' $_.Exception.Message
  }
  $env:ELECTRON_RUN_AS_NODE = ''

  if (Test-Path $out) {
    foreach ($line in Get-Content $out) {
      if ($line -match '^([^=]+)=(.*)$') { Row $Matches[1] $Matches[2] }
    }
    $counted = $true
  }
  Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue
}

if (-not $counted) {
  Row 'row counts' 'unavailable - the app is not installed yet on this PC'
  Say '  Compare the database size and date above instead.'
}

Say ''
Say '============================================================'
Say ' Run this again after installing. The numbers must match.'
Say '============================================================'
