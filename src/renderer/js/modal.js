// Shared dialog behaviour for every popup in the app.
//
// Before this existed each screen duplicated its own
// classList.add/remove('hidden') pair, no popup responded to Escape or a
// click outside, and dismiss buttons were labelled inconsistently. Routing
// every popup through here keeps that behaviour identical everywhere, which
// matters because the app is operated by a non-technical billing manager.
//
// Dismissing a popup asks "Are you sure you wish to exit without saving?"
// ONLY when something was actually changed. A screen opts into that by
// registering a getState() snapshot (see register); popups that are
// read-only, or that write straight to the database as you go (Manage
// Categories), register nothing and so always close immediately.
const Modal = (() => {
  const UNSAVED_MESSAGE = 'Are you sure you wish to exit without saving?';

  // id -> { getState, onClose }
  const registry = new Map();
  // id -> the JSON snapshot taken when the modal was opened
  const openSnapshots = new Map();
  // Stack of currently-open modal ids; the last entry is the topmost, which
  // is what Escape acts on.
  const openStack = [];

  let confirmResolve = null; // pending Modal.confirm()'s resolver

  function init() {
    document.getElementById('confirmDialogYesBtn').addEventListener('click', () => settleConfirm(true));
    document.getElementById('confirmDialogNoBtn').addEventListener('click', () => settleConfirm(false));

    // Escape closes the topmost popup. The confirm dialog itself takes
    // priority — otherwise Escape would dismiss the popup underneath while
    // its own "are you sure" question is still on screen.
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (confirmResolve) {
        settleConfirm(false);
        return;
      }
      const topId = openStack[openStack.length - 1];
      if (topId) requestClose(topId);
    });

    // Click outside the .modal-box dismisses. The e.target check is what
    // distinguishes a backdrop click from a click on anything inside the
    // box, since the markup has no stopPropagation of its own.
    for (const modalEl of document.querySelectorAll('.modal')) {
      modalEl.addEventListener('click', (e) => {
        if (e.target !== modalEl) return;
        if (confirmResolve) return; // a confirmation is already up
        requestClose(modalEl.id);
      });
    }
  }

  /**
   * Opts a modal into unsaved-changes protection and/or cleanup.
   *   getState: () => any  — JSON-serialisable snapshot of the form's
   *                          meaningful state, compared on dismissal.
   *   onClose: () => void  — run after the modal actually closes.
   */
  function register(id, { getState, onClose } = {}) {
    registry.set(id, { getState, onClose });
  }

  function open(id) {
    const entry = registry.get(id);
    // Snapshot now so a later dismissal can tell whether anything changed.
    openSnapshots.set(id, entry && entry.getState ? JSON.stringify(entry.getState()) : null);

    document.getElementById(id).classList.remove('hidden');
    const existing = openStack.indexOf(id);
    if (existing !== -1) openStack.splice(existing, 1);
    openStack.push(id);
  }

  /** Closes immediately, with no unsaved-changes check. Use after a successful save. */
  function close(id) {
    document.getElementById(id).classList.add('hidden');
    openSnapshots.delete(id);
    const at = openStack.indexOf(id);
    if (at !== -1) openStack.splice(at, 1);

    const entry = registry.get(id);
    if (entry && entry.onClose) entry.onClose();
  }

  /**
   * Dismissal path for Cancel / Close / Escape / click-outside: asks first
   * if the form has unsaved edits, otherwise closes straight away.
   */
  async function requestClose(id) {
    if (isDirty(id) && !(await confirm(UNSAVED_MESSAGE))) return;
    close(id);
  }

  function isDirty(id) {
    const entry = registry.get(id);
    if (!entry || !entry.getState) return false;
    const snapshot = openSnapshots.get(id);
    if (snapshot == null) return false;
    return JSON.stringify(entry.getState()) !== snapshot;
  }

  /** Closes every open modal with no prompting — for logout (see auth.js). */
  function closeAll() {
    // Never strand a pending confirm's promise: confirm() refuses to open a
    // second dialog while confirmResolve is set, so a leaked one would make
    // every future confirm silently answer "No".
    settleConfirm(false);
    for (const id of [...openStack]) close(id);
    // Also catch any modal shown without going through open().
    document.querySelectorAll('.modal').forEach((el) => el.classList.add('hidden'));
    openStack.length = 0;
    openSnapshots.clear();
  }

  /**
   * In-app replacement for window.confirm. Electron does support confirm(),
   * but it renders as a browser-chrome dialog and blocks the renderer, so
   * the app uses this styled one everywhere for a consistent look.
   * Returns a promise resolving true (Yes) / false (No).
   */
  function confirm(message) {
    // A second confirm can't be shown over the first; treat it as declined
    // rather than dropping the earlier promise on the floor.
    if (confirmResolve) return Promise.resolve(false);

    document.getElementById('confirmDialogMessage').textContent = message;
    document.getElementById('confirmDialog').classList.remove('hidden');
    document.getElementById('confirmDialogNoBtn').focus();

    return new Promise((resolve) => {
      confirmResolve = resolve;
    });
  }

  function settleConfirm(answer) {
    if (!confirmResolve) return;
    document.getElementById('confirmDialog').classList.add('hidden');
    const resolve = confirmResolve;
    confirmResolve = null;
    resolve(answer);
  }

  return { init, register, open, close, requestClose, closeAll, confirm };
})();
