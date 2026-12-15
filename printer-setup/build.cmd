@echo off
REM Builds dist\PrinterSetup-80mm.exe.
REM
REM Uses the NSIS that electron-builder already downloaded, so there is no
REM extra toolchain to install and the build works offline.

setlocal
set NSIS_DIR=%LOCALAPPDATA%\electron-builder\Cache\nsis\nsis-3.0.4.1
set MAKENSIS=%NSIS_DIR%\Bin\makensis.exe

if not exist "%MAKENSIS%" (
  echo ERROR: makensis not found at "%MAKENSIS%".
  echo Run "npm run dist" once - electron-builder downloads NSIS on first use.
  exit /b 1
)

if not exist "%~dp0..\Helett H80i Driver.exe" (
  echo ERROR: "Helett H80i Driver.exe" is missing from the project root.
  echo It is embedded into PrinterSetup-80mm.exe and is required.
  exit /b 1
)

if not exist "%~dp0..\dist" mkdir "%~dp0..\dist"

echo Building PrinterSetup-80mm.exe...
"%MAKENSIS%" /V2 "%~dp0PrinterSetup.nsi"
if errorlevel 1 (
  echo.
  echo BUILD FAILED
  exit /b 1
)

echo.
echo Built: dist\PrinterSetup-80mm.exe
endlocal
