// App bootstrap + view (tab) switching.
let appInitialized = false; // guards one-time screen .init() calls across multiple logins
let currentUserRole = null; // 'owner' | 'biller', set on every login

/**
 * Whether the logged-in user is the owner. Screens use this to hide actions
 * they must not offer — see HistoryScreen.openDetail, which hides the void
 * controls from a biller. This is presentation only: the real enforcement is
 * session.requireOwner() in the main process, which the renderer cannot bypass.
 */
function isOwner() {
  return currentUserRole === 'owner';
}

document.addEventListener('DOMContentLoaded', () => {
  Modal.init(); // Escape / click-outside / confirm dialog, shared by every popup
  PasswordToggle.init(); // adds the show/hide eye button to every password box
  Auth.init();
  // Nothing else runs until a successful login calls onLoggedIn().
});

async function onLoggedIn(role) {
  document.getElementById('loginOverlay').classList.add('hidden');
  document.getElementById('appShell').classList.remove('hidden');

  if (!appInitialized) {
    Billing.init();
    MenuScreen.init();
    HistoryScreen.init();
    SettingsScreen.init();
    ReportsScreen.init();
    CashScreen.init();

    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => switchView(btn.dataset.view));
    });

    appInitialized = true;
  }

  await loadCurrencySymbol();
  applyRolePermissions(role);
  switchView('billing');
  await Billing.refreshMenu();
}

function applyRolePermissions(role) {
  currentUserRole = role;
  const owner = isOwner();
  // History is open to the biller too: dine-in bills are not printed when they
  // are generated, so the biller needs a way back to one to print it on
  // request. The void/restore controls inside it stay owner-only.
  // Only Menu stays owner-only. History, Cash Balance and Reports are all open
  // to the biller; Reports narrows itself to the Revenue panel (see reports.js).
  ['menu'].forEach((view) => {
    document.querySelector(`.tab-btn[data-view="${view}"]`).classList.toggle('hidden', !owner);
  });
  document.getElementById('settingsBtn').classList.toggle('hidden', !owner);
}

async function loadCurrencySymbol() {
  try {
    const settings = await window.api.settings.get();
    Format.currencySymbol = settings.currency_symbol || 'Rs.';
  } catch {
    // fall back to the default already set in format.js
  }
}

function switchView(viewName) {
  document.querySelectorAll('.view').forEach((el) => el.classList.remove('active'));
  document.getElementById(`view-${viewName}`).classList.add('active');

  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === viewName);
  });

  // Land the cursor in the menu search so the biller can type an item
  // number the moment the screen is up, without reaching for the mouse.
  if (viewName === 'billing') Billing.focusSearch();
  if (viewName === 'menu') MenuScreen.refresh();
  if (viewName === 'history') HistoryScreen.refresh();
  if (viewName === 'cash') CashScreen.refresh();
  if (viewName === 'reports') ReportsScreen.refresh();
}
