; Restaurant Billing - 80mm Printer Setup
;
; A deliberately separate executable from the app installer. Creating a print
; queue and installing a driver need administrator rights; the app's installer
; is a one-click PER-USER NSIS build that never elevates, and making it elevate
; would move the install location out from under existing installs and break
; the "install over the top" upgrade path. So the privileged work lives here.
;
; This is a launcher, not an installer: it unpacks the driver and the setup
; script to a temp folder that NSIS cleans up on exit, and installs nothing of
; its own. Build with build.cmd.

!include "LogicLib.nsh"

Name "Restaurant Billing 80mm Printer Setup"
Caption "Restaurant Billing - 80mm Printer Setup"
BrandingText "Restaurant Billing"
OutFile "..\dist\PrinterSetup-80mm.exe"
Icon "..\assets\icon.ico"
Unicode true
SetCompressor /SOLID lzma

; Everything this tool does needs admin. Asking once up front beats failing at
; the queue-creation step with an access-denied the operator can't interpret.
RequestExecutionLevel admin

; No install directory: the payload goes to $PLUGINSDIR, which NSIS deletes on
; exit. Nothing is left behind on the counter machine.
ShowInstDetails show
AutoCloseWindow false

Page instfiles

Section "Set up the printer"
  SetDetailsPrint both

  InitPluginsDir
  DetailPrint "Unpacking setup files..."
  File "/oname=$PLUGINSDIR\configure-printer.ps1" "configure-printer.ps1"
  File "/oname=$PLUGINSDIR\HelettH80iDriver.exe" "..\Helett H80i Driver.exe"

  DetailPrint ""
  nsExec::ExecToLog '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\configure-printer.ps1" -DriverExe "$PLUGINSDIR\HelettH80iDriver.exe"'
  Pop $0

  ${If} $0 == "error"
    DetailPrint ""
    DetailPrint "Could not start PowerShell. Run this tool by right-clicking it"
    DetailPrint "and choosing 'Run as administrator'."
    MessageBox MB_ICONSTOP "Could not start PowerShell.$\n$\nRight-click PrinterSetup-80mm.exe and choose 'Run as administrator'."
    SetErrorLevel 1
  ${ElseIf} $0 == 0
    MessageBox MB_ICONINFORMATION "Printer setup finished.$\n$\nCheck the printed slip: the row of digits and the dashed line must each fill the full width of the paper without wrapping.$\n$\nThen install Restaurant Billing 3.5.0 (80mm Printer)."
  ${Else}
    DetailPrint ""
    DetailPrint "Setup did not complete. Read the FAILED lines above."
    MessageBox MB_ICONEXCLAMATION "Printer setup did not complete.$\n$\nRead the FAILED lines in the window behind this one, fix those, then run this tool again.$\n$\nIt is safe to run more than once."
    SetErrorLevel 1
  ${EndIf}
SectionEnd
