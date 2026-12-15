<#
  Restaurant Billing - 80mm thermal printer setup.

  Run elevated (PrinterSetup-80mm.exe requests admin). Creating a print queue
  and installing a driver both need administrator rights, which is why this is
  a separate tool: the app's own installer is a one-click per-user NSIS build
  that deliberately never elevates, so folding this in would change the install
  location and break upgrading over an existing install.

  Every step reports OK / WARNING / FAILED and says what to do next. The last
  step prints a ruler slip so the operator can confirm the width by eye rather
  than trusting that setup "worked".

  Safe to run more than once: it repairs an existing queue in place.
#>
param(
  [string]$DriverExe = '',
  [string]$PrinterName = 'RestaurantPrinter',
  [int]$CharWidth = 48,
  [switch]$SkipDriver
)

$ErrorActionPreference = 'Continue'
$script:Failed = $false

function Say  ($m) { Write-Output $m }
function Step ($n, $m) { Write-Output ''; Write-Output "[$n] $m" }
function OK   ($m) { Write-Output "      OK      - $m" }
function Warn ($m) { Write-Output "      WARNING - $m" }
function Fail ($m) { Write-Output "      FAILED  - $m"; $script:Failed = $true }

$DRIVER = 'Generic / Text Only'

Say '============================================================'
Say ' Restaurant Billing - 80mm Printer Setup'
Say "  Queue name : $PrinterName"
Say "  Paper      : 80mm ($CharWidth characters, 576 dots)"
Say "  Driver     : $DRIVER"
Say '============================================================'

# --- 1. Is the printer actually talking to Windows? -------------------------
# A device that fails its descriptor request never gets a name, a driver or a
# port, so every later step would fail for a reason that looks like software.
# Checking first turns a confusing failure into "change the cable".
Step 1 'Checking the USB connection'

$usbPrinters = @(Get-CimInstance Win32_PnPEntity -ErrorAction SilentlyContinue |
  Where-Object { $_.PNPDeviceID -like 'USBPRINT\*' -and $_.ConfigManagerErrorCode -eq 0 })
$brokenUsb = @(Get-CimInstance Win32_PnPEntity -ErrorAction SilentlyContinue |
  Where-Object { $_.PNPDeviceID -like 'USB*' -and $_.ConfigManagerErrorCode -ne 0 })

if ($usbPrinters.Count -gt 0) {
  foreach ($d in $usbPrinters) { OK "printer detected: $($d.Name)" }
  if ($brokenUsb.Count -gt 0) {
    Warn "$($brokenUsb.Count) other USB device(s) are not working. Not blocking setup."
  }
} elseif ($brokenUsb.Count -gt 0) {
  foreach ($d in $brokenUsb) { Say "      unrecognised device: $($d.Name)" }
  Fail 'No working USB printer found, and a USB device is failing to be recognised.'
  Say ''
  Say '      This is almost always physical, not software. In order:'
  Say '        1. Switch the printer ON, then unplug and replug the USB cable.'
  Say '        2. Try a different USB port - use one on the back of the PC.'
  Say '        3. Replace the USB cable. A charge-only cable looks identical'
  Say '           to a data cable and is the most common cause of this.'
  Say '        4. Check the power adapter is properly seated.'
  Say ''
  Say '      Fix that first, then run this tool again. Nothing below can'
  Say '      work until Windows can see the printer.'
  exit 1
} else {
  Warn 'No USB printer detected. Continuing - it may be a network or serial printer.'
}

# --- 2. Vendor driver -------------------------------------------------------
# Optional by design: the app sends raw ESC/POS bytes through Generic / Text
# Only, which ships with Windows. The vendor driver is here so Windows
# recognises the device and creates its USB port.
Step 2 'Installing the printer driver'

if ($SkipDriver) {
  OK 'skipped (-SkipDriver)'
} elseif (-not $DriverExe -or -not (Test-Path $DriverExe)) {
  Warn 'Driver installer not supplied. Continuing with the built-in Windows driver.'
} else {
  Say '      The driver installer will now open. Accept its defaults and'
  Say '      close it when it finishes. This window will wait.'
  try {
    $proc = Start-Process -FilePath $DriverExe -Wait -PassThru -ErrorAction Stop
    if ($proc.ExitCode -eq 0) { OK 'driver installer finished' }
    else { Warn "driver installer exited with code $($proc.ExitCode). Continuing." }
  } catch {
    Warn "could not run the driver installer: $($_.Exception.Message). Continuing."
  }
}

# --- 3. Work out which USB port the printer landed on -----------------------
# Never hardcode USB001. A USBPRINT device's PNPDeviceID ends in the port it is
# bound to, which is the only reliable way to tell USB001 from USB002 on a PC
# that has had more than one printer attached.
Step 3 'Finding the printer port'

$port = $null
foreach ($d in $usbPrinters) {
  if ($d.PNPDeviceID -match '(USB\d+)$') { $port = $Matches[1]; break }
}
if (-not $port) {
  $existing = Get-Printer -Name $PrinterName -ErrorAction SilentlyContinue
  if ($existing -and $existing.PortName -match '^USB\d+$') { $port = $existing.PortName }
}
if (-not $port) {
  $anyUsbPort = Get-PrinterPort -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -match '^USB\d+$' } | Select-Object -First 1
  if ($anyUsbPort) { $port = $anyUsbPort.Name }
}
if (-not $port) { $port = 'USB001' }

if (-not (Get-PrinterPort -Name $port -ErrorAction SilentlyContinue)) {
  try { Add-PrinterPort -Name $port -ErrorAction Stop } catch { }
}
OK "using port $port"

# --- 4. Create or repair the queue ------------------------------------------
Step 4 "Setting up the '$PrinterName' queue"

if (-not (Get-PrinterDriver -Name $DRIVER -ErrorAction SilentlyContinue)) {
  try {
    Add-PrinterDriver -Name $DRIVER -ErrorAction Stop
    OK "installed the $DRIVER driver"
  } catch {
    Fail "could not install the $DRIVER driver: $($_.Exception.Message)"
  }
}

# Adopt a healthy queue that is already on the live port instead of adding
# another one beside it. Setting a printer up by hand tends to leave a trail of
# near-identical queues (this machine collected four "Restaurant*" ones), and a
# fifth would only make it harder to tell which one actually prints.
$adopted = Get-Printer -ErrorAction SilentlyContinue |
  Where-Object {
    $_.PortName -eq $port -and
    $_.DriverName -eq $DRIVER -and
    [string]$_.PrinterStatus -notmatch 'PendingDeletion'
  } |
  Sort-Object @{ Expression = { $_.Name -ne $PrinterName } } |
  Select-Object -First 1

try {
  if ($adopted) {
    $PrinterName = $adopted.Name
    OK "using the queue already on $port : '$PrinterName'"
  } elseif (Get-Printer -Name $PrinterName -ErrorAction SilentlyContinue) {
    # Repaired in place rather than deleted and recreated: the app stores the
    # queue NAME, so keeping it means an existing counter needs no settings
    # change and old bills still reprint to the same place.
    Set-Printer -Name $PrinterName -DriverName $DRIVER -PortName $port -ErrorAction Stop
    OK "existing queue repaired (port $port, $DRIVER)"
  } else {
    Add-Printer -Name $PrinterName -DriverName $DRIVER -PortName $port -ErrorAction Stop
    OK "queue created (port $port, $DRIVER)"
  }
} catch {
  Fail "could not set up the queue: $($_.Exception.Message)"
}

# Reported, never deleted: removing a print queue is the operator's call, and
# one of these may belong to a second printer that is merely unplugged today.
$stale = @(Get-Printer -ErrorAction SilentlyContinue | Where-Object {
  $_.PortName -match '^USB\d+$' -and $_.PortName -ne $port -and $_.Name -ne $PrinterName
})
if ($stale.Count -gt 0) {
  Warn "$($stale.Count) other USB printer queue(s) exist and are not in use:"
  foreach ($q in $stale) { Say "        - $($q.Name)  (port $($q.PortName), $($q.PrinterStatus))" }
  Say '        Leaving them alone. If they are leftovers you can remove them'
  Say '        in Settings > Bluetooth & devices > Printers & scanners.'
}

# Best-effort: the app already asks for RAW on every job, so this is belt and
# braces for anything else that prints to the queue.
try {
  $safeName = $PrinterName.Replace("'", "''")
  $queue = Get-CimInstance Win32_Printer -Filter "Name='$safeName'" -ErrorAction Stop
  if ($queue) {
    $queue.PrintProcessor = 'winprint'
    $queue.PrintJobDataType = 'RAW'
    Set-CimInstance -InputObject $queue -ErrorAction Stop | Out-Null
    OK 'queue set to RAW passthrough'
  }
} catch {
  Warn 'could not force RAW passthrough. The app sets it per job anyway.'
}

# --- 5. Default printer -----------------------------------------------------
Step 5 'Setting it as the Windows default printer'
try {
  $safeName = $PrinterName.Replace("'", "''")
  $queue = Get-CimInstance Win32_Printer -Filter "Name='$safeName'" -ErrorAction Stop
  Invoke-CimMethod -InputObject $queue -MethodName SetDefaultPrinter -ErrorAction Stop | Out-Null
  OK "$PrinterName is now the default"
} catch {
  Warn "could not set the default printer: $($_.Exception.Message)"
}

# --- 6. Test slip -----------------------------------------------------------
# Sent through winspool.drv with datatype RAW - the same path the app itself
# uses - so a slip that prints correctly genuinely proves the app will print.
Step 6 'Printing the test slip'

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class RbRawPrinter {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct DOCINFO {
    [MarshalAs(UnmanagedType.LPWStr)] public string pDocName;
    [MarshalAs(UnmanagedType.LPWStr)] public string pOutputFile;
    [MarshalAs(UnmanagedType.LPWStr)] public string pDataType;
  }
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern bool OpenPrinter(string src, out IntPtr hPrinter, IntPtr pd);
  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool ClosePrinter(IntPtr hPrinter);
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern bool StartDocPrinter(IntPtr hPrinter, int level, ref DOCINFO di);
  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool EndDocPrinter(IntPtr hPrinter);
  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool StartPagePrinter(IntPtr hPrinter);
  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool EndPagePrinter(IntPtr hPrinter);
  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool WritePrinter(IntPtr hPrinter, IntPtr pBytes, int dwCount, out int dwWritten);

  public static void Send(string printerName, byte[] data) {
    IntPtr hPrinter;
    if (!OpenPrinter(printerName, out hPrinter, IntPtr.Zero))
      throw new Exception("Could not open printer '" + printerName + "' (error " + Marshal.GetLastWin32Error() + ")");
    try {
      DOCINFO di = new DOCINFO();
      di.pDocName = "Restaurant Billing Printer Test";
      di.pDataType = "RAW";
      if (!StartDocPrinter(hPrinter, 1, ref di))
        throw new Exception("StartDocPrinter failed (error " + Marshal.GetLastWin32Error() + ")");
      try {
        if (!StartPagePrinter(hPrinter))
          throw new Exception("StartPagePrinter failed (error " + Marshal.GetLastWin32Error() + ")");
        try {
          IntPtr buf = Marshal.AllocCoTaskMem(data.Length);
          try {
            Marshal.Copy(data, 0, buf, data.Length);
            int written;
            if (!WritePrinter(hPrinter, buf, data.Length, out written))
              throw new Exception("WritePrinter failed (error " + Marshal.GetLastWin32Error() + ")");
          } finally { Marshal.FreeCoTaskMem(buf); }
        } finally { EndPagePrinter(hPrinter); }
      } finally { EndDocPrinter(hPrinter); }
    } finally { ClosePrinter(hPrinter); }
  }
}
'@ -ErrorAction SilentlyContinue

$ESC = [char]27
$GS = [char]29
$LF = [char]10
$ruler = ('1234567890' * 6).Substring(0, $CharWidth)
$rule = '-' * $CharWidth

# Built as bytes rather than formatted text: these are ESC/POS control codes,
# not characters, and must reach the printer untouched.
$slip = $ESC + '@'                         # initialise
$slip += $ESC + 'a' + [char]1              # centre
$slip += 'Restaurant Billing' + $LF
$slip += '80mm Printer Test' + $LF
$slip += (Get-Date).ToString('dd-MM-yyyy HH:mm') + $LF + $LF
$slip += $ESC + 'a' + [char]0              # left
$slip += $ruler + $LF
$slip += $rule + $LF
$slip += "Width: $CharWidth characters" + $LF
$slip += "Queue: $PrinterName" + $LF
$slip += "Port : $port" + $LF + $LF
$slip += 'Both lines above must reach the paper' + $LF
$slip += 'edge without wrapping to a second line.' + $LF
$slip += $LF + $LF + $LF
$slip += $GS + 'V' + [char]0               # full cut

try {
  [RbRawPrinter]::Send($PrinterName, [System.Text.Encoding]::ASCII.GetBytes($slip))
  OK 'test slip sent'
} catch {
  Fail "could not print the test slip: $($_.Exception.Message)"
}

# --- Summary ----------------------------------------------------------------
Say ''
Say '============================================================'
if ($script:Failed) {
  Say ' SETUP DID NOT COMPLETE'
  Say ''
  Say ' Read the FAILED lines above, fix those, then run this'
  Say ' tool again - it repairs an existing setup safely.'
  Say '============================================================'
  exit 1
}
Say ' SETUP COMPLETE'
Say ''
Say "  Queue in use : $PrinterName"
Say "  Port         : $port"
Say ''
Say ' Restaurant Billing finds this queue on its own - there is'
Say ' nothing to type into Settings.'
Say ''
Say ' Now look at the printed slip:'
Say '   - the row of digits and the dashed line must each fill'
Say '     the full width of the paper without wrapping'
Say '   - if they wrap or stop short, the roll is not 80mm'
Say ''
Say ' Then install Restaurant Billing 3.5.0 (80mm Printer).'
Say '============================================================'
exit 0
