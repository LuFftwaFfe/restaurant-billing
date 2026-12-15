@echo off
REM Builds dist\RestaurantBilling-3.6.0-Setup.exe.
REM
REM Both payloads are build outputs, not checked-in files, so this fails loudly
REM rather than producing a wrapper with something stale or missing inside it.
REM Run AFTER:
REM   npm run dist                (app installer)
REM   printer-setup\build.cmd     (PrinterSetup-80mm.exe)

setlocal
set NSIS_DIR=%LOCALAPPDATA%\electron-builder\Cache\nsis\nsis-3.0.4.1
set MAKENSIS=%NSIS_DIR%\Bin\makensis.exe
set DIST=%~dp0..\dist

if not exist "%MAKENSIS%" (
  echo ERROR: makensis not found at "%MAKENSIS%".
  echo Run "npm run dist" once - electron-builder downloads NSIS on first use.
  exit /b 1
)

if not exist "%DIST%\PrinterSetup-80mm.exe" (
  echo ERROR: dist\PrinterSetup-80mm.exe is missing.
  echo Build it first with printer-setup\build.cmd
  exit /b 1
)

if not exist "%DIST%\Restaurant Billing Setup 3.6.0 (80mm Printer).exe" (
  echo ERROR: dist\Restaurant Billing Setup 3.6.0 ^(80mm Printer^).exe is missing.
  echo Build it first with "npm run dist"
  exit /b 1
)

echo Building RestaurantBilling-3.6.0-Setup.exe...
"%MAKENSIS%" /V2 "%~dp0FullSetup.nsi"
if errorlevel 1 (
  echo.
  echo BUILD FAILED
  exit /b 1
)

echo.
echo Built: dist\RestaurantBilling-3.6.0-Setup.exe
endlocal
