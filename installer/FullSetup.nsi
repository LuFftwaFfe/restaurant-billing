; Restaurant Billing - Full Setup
;
; One file that sets up a bare PC: printer driver, printer queue, then the app.
; It is a launcher, not an installer - it unpacks its two payloads to a temp
; folder NSIS deletes on exit and installs nothing of its own.
;
; THE IMPORTANT PART: this must NOT run elevated.
;
; The app installer inside it is electron-builder's one-click, per-user NSIS
; build (perMachine: false). It installs into %LOCALAPPDATA% for WHOEVER RUNS
; IT. If this wrapper were elevated, the app would land in the administrator's
; profile and simply not exist for the till user. So the wrapper stays at
; 'user' level and lets PrinterSetup-80mm.exe raise its own UAC prompt - it
; already declares RequestExecutionLevel admin, so Windows elevates just that
; child. One prompt, correctly scoped.
;
; Build with build.cmd, AFTER both payloads exist in dist\.

!include "LogicLib.nsh"
!include "FileFunc.nsh"

Name "Restaurant Billing Full Setup"
Caption "Restaurant Billing 3.6.0 - Setup"
BrandingText "Restaurant Billing"
OutFile "..\dist\RestaurantBilling-3.6.0-Setup.exe"
Icon "..\assets\icon.ico"
Unicode true

; Deliberately NOT admin - see the note above.
RequestExecutionLevel user

ShowInstDetails show
AutoCloseWindow false

Var SkipPrinter
Var SkipApp
Var PrinterResult
Var SelfTest

Page instfiles

Section "Set up this computer"
  SetDetailsPrint both

  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} $R0 "/SKIPPRINTER" $R1
  ${IfNot} ${Errors}
    StrCpy $SkipPrinter "1"
  ${EndIf}
  ClearErrors
  ${GetOptions} $R0 "/SKIPAPP" $R1
  ${IfNot} ${Errors}
    StrCpy $SkipApp "1"
  ${EndIf}

  DetailPrint "============================================================"
  DetailPrint " Restaurant Billing 3.6.0 (80mm Printer) - Setup"
  DetailPrint "   1. printer driver and print queue"
  DetailPrint "   2. the Restaurant Billing app"
  DetailPrint "   3. a test print, to prove it all works"
  DetailPrint ""
  DetailPrint " Any bills and menu already on this computer are kept."
  DetailPrint "============================================================"

  ; A separate admin account installing for a till user is the one case that
  ; goes wrong silently. On a single-account PC the elevated user is the same
  ; person, so this is a warning rather than a refusal.
  UserInfo::GetAccountType
  Pop $0
  ${If} $0 == "Admin"
    DetailPrint ""
    DetailPrint "NOTE: this is running with administrator rights."
    DetailPrint "      The app installs for the account running it. If that is"
    DetailPrint "      not the account used at the counter, close this, and"
    DetailPrint "      double-click the file instead of using Run as"
    DetailPrint "      administrator."
  ${EndIf}

  InitPluginsDir
  DetailPrint ""
  DetailPrint "Unpacking..."
  ; Both payloads are already LZMA-compressed by their own builders, so
  ; recompressing them buys nothing and costs build time and size.
  SetCompress off
  File "/oname=$PLUGINSDIR\PrinterSetup-80mm.exe" "..\dist\PrinterSetup-80mm.exe"
  File "/oname=$PLUGINSDIR\AppSetup.exe" "..\dist\Restaurant Billing Setup 3.6.0 (80mm Printer).exe"
  SetCompress auto

  ; ---- 1. Printer -----------------------------------------------------------
  StrCpy $PrinterResult "skipped"
  ${If} $SkipPrinter == "1"
    DetailPrint ""
    DetailPrint "[1/3] Printer setup SKIPPED (/SKIPPRINTER)."
  ${Else}
    DetailPrint ""
    DetailPrint "[1/3] Setting up the printer..."
    DetailPrint "      Windows will ask for permission - choose Yes."
    DetailPrint "      The driver installer opens its own window; accept its"
    DetailPrint "      defaults and close it when it finishes."
    ExecWait '"$PLUGINSDIR\PrinterSetup-80mm.exe"' $0
    ${If} $0 == 0
      StrCpy $PrinterResult "ok"
      DetailPrint "      Printer setup finished. Check the test slip."
    ${Else}
      StrCpy $PrinterResult "failed"
      ; Deliberately not fatal. A PC with the app but no printer is ten
      ; minutes from working; a PC with neither is a wasted trip.
      DetailPrint "      Printer setup did not finish (code $0)."
      DetailPrint "      Carrying on with the app - the printer can be set up"
      DetailPrint "      afterwards with PrinterSetup-80mm.exe."
    ${EndIf}
  ${EndIf}

  ; ---- 2. App ---------------------------------------------------------------
  ${If} $SkipApp == "1"
    DetailPrint ""
    DetailPrint "[2/3] App install SKIPPED (/SKIPAPP)."
  ${Else}
    DetailPrint ""
    DetailPrint "[2/3] Installing Restaurant Billing..."
    DetailPrint "      This takes a minute and starts the app when it is done."
    ExecWait '"$PLUGINSDIR\AppSetup.exe"' $1
    ${If} $1 == 0
      DetailPrint "      App installed."
    ${Else}
      DetailPrint "      App installer returned code $1."
    ${EndIf}
  ${EndIf}

  ; ---- 3. Prove it actually prints ------------------------------------------
  ; The slip in step 1 only proves WINDOWS can reach the printer. This drives
  ; the installed app's own printing path, so a queue the app cannot really use
  ; is caught here instead of at the counter with a customer waiting.
  ;
  ; A packaged Electron app is a GUI binary and cannot write to this log, so it
  ; reports through its exit code.
  StrCpy $SelfTest "skipped"
  ${If} $SkipApp == "1"
    DetailPrint ""
    DetailPrint "[3/3] Test print SKIPPED (no app installed)."
  ${Else}
    DetailPrint ""
    DetailPrint "[3/3] Testing that the app can print..."
    ExecWait '"$LOCALAPPDATA\Programs\restaurant-billing\Restaurant Billing.exe" --selftest-print' $2
    ${If} $2 == 0
      StrCpy $SelfTest "ok"
      DetailPrint "      The app printed a test slip successfully."
    ${Else}
      StrCpy $SelfTest "failed"
      DetailPrint "      The app could not print (code $2)."
    ${EndIf}
  ${EndIf}

  ; ---- Summary --------------------------------------------------------------
  DetailPrint ""
  DetailPrint "============================================================"
  ${If} $SelfTest == "ok"
    DetailPrint " ALL DONE - THE PRINTER IS WORKING"
    DetailPrint ""
    DetailPrint " Look at the last slip: the row of digits and the dashed"
    DetailPrint " line must each reach the edge of the paper."
    DetailPrint ""
    DetailPrint " Any bills and menu already on this computer were kept."
    DetailPrint " On a new computer the menu loads itself the first time the"
    DetailPrint " app opens - there is nothing to import."
    ; Guarded so /S runs end to end without a human, which is what makes the
    ; wrapper testable at all.
    ${IfNot} ${Silent}
      MessageBox MB_ICONINFORMATION "All done - the printer is working.$\n$\nLook at the last slip: the digits and the dashed line must each reach the edge of the paper.$\n$\nAny bills and menu already on this computer were kept. You can start billing."
    ${EndIf}
  ${ElseIf} $SelfTest == "failed"
    ; The app is installed and the data is safe; only printing is unresolved.
    DetailPrint " APP INSTALLED - BUT THE TEST PRINT FAILED"
    DetailPrint ""
    DetailPrint " Check the printer is switched on, the paper roll is in, and"
    DetailPrint " the USB cable is connected. Then open Restaurant Billing,"
    DetailPrint " go to Settings and press Test Print."
    DetailPrint ""
    DetailPrint " Your bills and menu are safe either way."
    ${IfNot} ${Silent}
      MessageBox MB_ICONEXCLAMATION "Restaurant Billing is installed, but the test print failed.$\n$\nCheck the printer is switched on, has paper, and the USB cable is connected.$\n$\nThen open the app, go to Settings and press Test Print.$\n$\nYour bills and menu are safe."
    ${EndIf}
  ${Else}
    DetailPrint " APP INSTALLED - PRINTER STILL NEEDS SETTING UP"
    DetailPrint ""
    DetailPrint " Plug the printer in, switch it on, then right-click"
    DetailPrint " PrinterSetup-80mm.exe and choose Run as administrator."
    DetailPrint " Do that before taking any orders."
    ${IfNot} ${Silent}
      MessageBox MB_ICONEXCLAMATION "The app is installed, but the printer is not set up yet.$\n$\nPlug the printer in and switch it on, then right-click PrinterSetup-80mm.exe and choose 'Run as administrator'.$\n$\nDo this before taking any orders."
    ${EndIf}
  ${EndIf}
  DetailPrint "============================================================"
SectionEnd
