# Restaurant Billing

A single-counter desktop billing app for a restaurant billing manager: pick items and quantities for a customer's order, generate a bill, and print it to a USB thermal receipt printer.

## Stack
- Electron (desktop shell) + plain HTML/CSS/JS renderer
- SQLite via `better-sqlite3` for local storage (menu, bills, settings)
- `node-thermal-printer` for ESC/POS receipt printing

## Getting started

```
npm install
npm start
```

The SQLite database is created automatically on first launch in the app's user data folder (not inside this project directory), with default settings and no menu items — the real menu is entered by the billing manager, or, if `seed/menu-seed.json` was exported (see Packaging below), pre-loaded automatically on that first launch.

## Setting up the printer

The app talks to the printer through a **Windows print queue**, so the printer
must appear by name under Windows Settings → Printers before the app can use
it. Plugging the USB cable in is not enough on its own — Windows detects the
hardware but does not necessarily create a queue for it.

**The quick way:** run `dist/PrinterSetup-80mm.exe` as administrator. It
installs the driver, creates or repairs the queue on whichever USB port the
printer actually landed on, makes it the default, and prints a ruler slip that
proves the width. The manual steps below are the fallback.

1. Plug in the printer and switch it on.
2. Add it in Windows if it isn't already listed: Settings → Bluetooth &
   devices → Printers & scanners → Add device → "Add manually" → use the
   existing `USB001` port and the in-box **Generic / Text Only** driver.
   That driver is the right one for receipt printers — it passes the raw
   ESC/POS bytes through instead of imposing a page layout. Give the queue a
   simple name with no `/` in it, e.g. `RestaurantPrinter`.

   The equivalent from an elevated PowerShell:
   ```powershell
   Add-PrinterDriver -Name "Generic / Text Only"
   Add-Printer -Name "RestaurantPrinter" -DriverName "Generic / Text Only" -PortName "USB001"
   ```
3. The app resolves the queue itself at launch
   (`src/main/printer/printerDiscovery.js`), preferring whichever queue has a
   printer physically attached to its port, so there is usually nothing to
   type. To override, open the gear icon (Settings) and set **Printer
   Interface** to `printer:<Exact Queue Name>`, e.g.
   `printer:RestaurantPrinter`. A network printer uses `tcp://<host>:<port>`
   and is never auto-changed.
4. Choose **Paper Size** to match the roll actually loaded. It sets both width
   fields together:

   | Roll | Printer Char Width | Printer Width (dots) |
   |---|---|---|
   | 58mm | 32 | 384 |
   | 80mm | 48 | 576 |

   Char width controls text wrapping; dot width scales the rendered Tamil
   item names. They are only meaningful as a pair — a counter once ran on
   48 characters with 384 dots, printing every Tamil name at two-thirds
   width. Pick Custom only for a non-standard roll.
5. Click **Test Print** to confirm before relying on it for a live order. The
   slip prints a ruler the width of the configured character count: if it
   wraps or stops short of the paper edge, the width is wrong.

### If the app says "Printer not reachable"

Run `printer-setup/diagnose-printer.ps1` on the counter machine **before
rebooting** — a reboot clears the symptom and destroys the evidence. It is
read-only, needs no admin rights, and reproduces the app's own check, then
names the cause and the fix:

```
powershell -NoProfile -ExecutionPolicy Bypass -File diagnose-printer.ps1
```

Two things to know about that message:

- It is decided entirely by the **queue name** in Settings and Windows'
  `WorkOffline` flag. It never touches the printer, so "powered on and
  connected" can all be true while it still appears.
- **"Use Printer Offline" is sticky.** Windows sets it when the printer is
  switched off once and does not clear it when the printer comes back. The app
  now prints through that flag rather than refusing, and warns on the test slip
  instead — but if paper never appears, clear it under Settings → Bluetooth &
  devices → Printers & scanners.

Every attempt is appended to `print-log.txt` in the app's userData folder
(alongside the database), which is the first place to look for an intermittent
fault. It is a plain text file and holds no bill data.

Raw ESC/POS is sent to the queue via `winspool.drv` from
`src/main/printer/windowsRawPrinter.js`. node-thermal-printer's own
`printer:` interface is deliberately not used: it requires a native module
that needs a Visual Studio C++ toolchain to compile, which counter machines
do not have.

## Project structure

See `src/main` for the Electron main process (database, IPC handlers, printer logic) and `src/renderer` for the UI (New Order, Menu, History, Settings).

## Packaging

To have the installer ship pre-loaded with the current menu and photos, first
export them from a running profile (close the app first — the script needs
an exclusive read on its database file):

```
ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron.cmd ./scripts/export-menu-seed.js
```

This writes `seed/menu-seed.json` and `seed/images/`. Re-run it whenever the
master menu changes, before building a new installer. Skipping this step is
fine too — the app just starts with an empty menu, as before.

```
npm run dist
```

Produces a Windows installer via `electron-builder`. The native SQLite binary is unpacked from the asar archive (`asarUnpack` in `package.json`) so it loads correctly in the packaged build, and `seed/` (if present) is bundled as an extra resource — verify by launching the installed app once after packaging.

## Out of scope for v1

Tax/discount lines, multi-user login, cloud backup of the database, and receipt template customization are intentionally not built yet. (Automatic printer discovery was listed here through v3.4.0; it was added in 3.5.0 after a printer swap left the counter pointing at a dead queue.) The database schema (`bills.subtotal` vs `bills.grand_total`) is structured so tax/discount support can be added later without breaking existing data.
