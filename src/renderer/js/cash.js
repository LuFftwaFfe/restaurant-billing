// Cash Balance screen: counts the physical drawer against what the system says
// was taken, one meal session at a time.
//
//   opening = counted denominations
//   closing = opening + cash collected - handed over
//
// and the next session's counted opening is expected to equal that closing. A
// gap is shown prominently and recorded — that discrepancy is the whole point
// of the screen, so it is never silently smoothed over.
//
// UPI is displayed but deliberately excluded from every calculation: that money
// goes to the bank, not the drawer.
const CashScreen = (() => {
  const MEAL_PERIODS = ['breakfast', 'lunch', 'dinner'];

  // Face values in rupees, matching cashRepository.NOTE_COLUMNS.
  const NOTES = [
    { column: 'note_500', value: 500 },
    { column: 'note_200', value: 200 },
    { column: 'note_100', value: 100 },
    { column: 'note_50', value: 50 },
    { column: 'note_20', value: 20 },
    { column: 'note_10', value: 10 },
  ];

  let day = null; // last payload from cash:getDay

  function init() {
    document.getElementById('cashRefreshBtn').addEventListener('click', () => refresh());
    document.getElementById('cashDate').addEventListener('change', () => refresh());
  }

  async function refresh() {
    const dateInput = document.getElementById('cashDate');
    const businessDate = dateInput.value || undefined;

    try {
      day = await window.api.cash.getDay({ businessDate });
      // Reflect the resolved date back, so the field is populated on first open.
      dateInput.value = day.businessDate;
      setStatus('');
      render();
    } catch (err) {
      setStatus(err.message || String(err), true);
    }
  }

  function render() {
    const container = document.getElementById('cashSessions');
    container.innerHTML = '';
    for (const entry of day.sessions) {
      container.appendChild(buildSessionPanel(entry));
    }
    renderDayClosing();
  }

  /**
   * End-of-day count: one denomination tally for the whole day, taken at close.
   *
   * Purely an audit record. It is compared against nothing — not the dinner
   * closing, not the session chain, not sales — so there is no variance line,
   * no warning and no confirm dialog anywhere in here. That independence is
   * the requirement, not an oversight.
   */
  function renderDayClosing() {
    const container = document.getElementById('cashDayClosing');
    const { row, edits } = day.dayClosing;
    const total = row ? row.counted_total : 0;

    container.innerHTML = `
      <div class="cash-day-closing-header">
        <h3>End of Day Count</h3>
        <span class="cash-day-closing-tag">audit record</span>
      </div>
      <p class="cash-day-closing-hint">
        A single count of the drawer at close. Recorded as entered — not checked against the
        sessions above.
      </p>

      <div class="cash-denoms">
        ${NOTES.map(
          (note) => `
          <label class="cash-denom">
            <span class="cash-denom-face">${Format.currencySymbol} ${note.value}</span>
            <input type="text" inputmode="numeric" autocomplete="off"
                   data-denom="${note.column}" value="${row ? row[note.column] : 0}" />
          </label>`
        ).join('')}
        <label class="cash-denom cash-denom-coins">
          <span class="cash-denom-face">Coins</span>
          <input type="text" inputmode="decimal" autocomplete="off" data-coins="1"
                 value="${row ? Format.fromPaise(row.coins_amount) : '0.00'}" />
        </label>
      </div>

      <div class="cash-lines">
        <div class="cash-line cash-line-strong cash-line-total">
          <span>Counted total</span>
          <span data-role="dayTotal">${Format.formatMoney(total)}</span>
        </div>
      </div>

      <p class="cash-panel-error status-msg" data-role="error"></p>
      <div class="cash-actions">
        <button class="btn btn-secondary" data-role="saveDayClosing">
          ${row ? 'Update Count' : 'Save Count'}
        </button>
      </div>
      ${buildDayClosingMeta(row, edits)}
    `;

    // Live total only — renderVariance is deliberately never called here.
    const update = () => {
      const counted = readOpeningPaise(container);
      container.querySelector('[data-role="dayTotal"]').textContent = Number.isNaN(counted)
        ? '—'
        : Format.formatMoney(counted);
    };
    container.querySelectorAll('[data-denom]').forEach((input) => {
      input.addEventListener('input', (e) => {
        e.target.value = e.target.value.replace(/\D/g, '');
        update();
      });
    });
    container.querySelector('[data-coins]').addEventListener('input', update);

    container
      .querySelector('[data-role="saveDayClosing"]')
      .addEventListener('click', () => saveDayClosing(container));

    const toggle = container.querySelector('[data-role="editsToggle"]');
    if (toggle) {
      toggle.addEventListener('click', () => {
        container.querySelector('[data-role="editsList"]').classList.toggle('hidden');
      });
    }
  }

  /** "Saved … by biller · edited 2 times", with the edit list folded underneath. */
  function buildDayClosingMeta(row, edits) {
    if (!row) return '';

    const saved = `Saved ${Format.formatDateTime(row.updated_at || row.recorded_at)}` +
      (row.recorded_by ? ` by ${row.recorded_by}` : '');

    if (!edits.length) {
      return `<p class="cash-day-closing-meta">${saved}</p>`;
    }

    const items = edits
      .map(
        (e) => `<li>${escapeHtml(e.field)}: ${e.old_value} &rarr; ${e.new_value}
                 <span class="cash-edit-by">${escapeHtml(e.edited_by)},
                 ${Format.formatDateTime(e.edited_at)}</span></li>`
      )
      .join('');

    return `
      <p class="cash-day-closing-meta">
        ${saved} ·
        <button type="button" class="cash-edits-toggle" data-role="editsToggle">
          edited ${edits.length} time${edits.length === 1 ? '' : 's'}
        </button>
      </p>
      <ul class="cash-edits-list hidden" data-role="editsList">${items}</ul>
    `;
  }

  async function saveDayClosing(container) {
    const counted = readOpeningPaise(container);
    if (Number.isNaN(counted)) {
      return panelError(container, 'Check the denomination counts — one of them is not a number.');
    }
    // No confirmation: nothing is being checked, so there is nothing to accept.
    await submit(container, () =>
      window.api.cash.saveDayClosing({
        businessDate: day.businessDate,
        denominations: readDenominations(container),
      })
    );
  }

  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str == null ? '' : str;
    return div.innerHTML;
  }

  /**
   * One session's panel. Closed sessions render read-only for a biller; the
   * owner keeps editable inputs so a genuine mistake can be corrected, which
   * goes through cash:edit and leaves an audit row.
   */
  function buildSessionPanel(entry) {
    const { mealPeriod, session } = entry;
    const isClosed = session && session.status === 'closed';
    const canEdit = !isClosed || isOwner();

    const panel = document.createElement('div');
    panel.className = 'cash-panel' + (isClosed ? ' cash-panel-closed' : '');

    const openingAmount = session ? session.opening_amount : 0;
    const expected = entry.expectedOpening;
    const handedOver = session && session.handed_over != null ? session.handed_over : null;

    panel.innerHTML = `
      <div class="cash-panel-header">
        <h3>${Format.capitalize(mealPeriod)}</h3>
        <span class="cash-badge ${isClosed ? 'cash-badge-closed' : 'cash-badge-open'}">
          ${isClosed ? 'Closed' : session ? 'Open' : 'Not counted'}
        </span>
      </div>

      <div class="cash-denoms">
        ${NOTES.map(
          (note) => `
          <label class="cash-denom">
            <span class="cash-denom-face">${Format.currencySymbol} ${note.value}</span>
            <input type="text" inputmode="numeric" autocomplete="off"
                   data-denom="${note.column}" value="${session ? session[note.column] : 0}"
                   ${canEdit ? '' : 'disabled'} />
          </label>`
        ).join('')}
        <label class="cash-denom cash-denom-coins">
          <span class="cash-denom-face">Coins</span>
          <input type="text" inputmode="decimal" autocomplete="off" data-coins="1"
                 value="${session ? Format.fromPaise(session.coins_amount) : '0.00'}"
                 ${canEdit ? '' : 'disabled'} />
        </label>
      </div>

      <div class="cash-lines">
        <div class="cash-line cash-line-strong">
          <span>Opening (counted)</span>
          <span data-role="openingTotal">${Format.formatMoney(openingAmount)}</span>
        </div>
        ${
          expected != null
            ? `<div class="cash-line cash-line-muted">
                 <span>Expected from ${Format.capitalize(previousOf(mealPeriod))} closing</span>
                 <span>${Format.formatMoney(expected)}</span>
               </div>
               <div class="cash-variance" data-role="variance"></div>`
            : ''
        }
        <div class="cash-line">
          <span>Cash collected</span>
          <span class="cash-plus">+ ${Format.formatMoney(entry.cashCollected)}</span>
        </div>
        <div class="cash-line cash-line-muted">
          <span>UPI collected <em>(not in the drawer)</em></span>
          <span>${Format.formatMoney(entry.upiCollected)}</span>
        </div>
        ${staleSnapshotHtml(entry, isClosed)}
        <div class="cash-line">
          <span>Handed over to owner</span>
          <span class="cash-minus">&minus;
            <input type="text" inputmode="decimal" autocomplete="off" data-handover="1"
                   class="cash-handover-input"
                   value="${handedOver != null ? Format.fromPaise(handedOver) : ''}"
                   placeholder="0.00" ${canEdit ? '' : 'disabled'} />
          </span>
        </div>
        <div class="cash-line cash-line-strong cash-line-total">
          <span>Closing${isClosed ? '' : ' (projected)'}</span>
          <span data-role="closingTotal"></span>
        </div>
      </div>

      <p class="cash-panel-error status-msg" data-role="error"></p>
      <div class="cash-actions"></div>
    `;

    buildActions(panel, entry, isClosed, canEdit);
    wireLiveTotals(panel, entry);
    return panel;
  }

  /**
   * A closed session reports the figures frozen at close time. If bills were
   * voided afterwards the live figure no longer agrees, and hiding that would
   * defeat the purpose — so the divergence is called out rather than papered
   * over by silently re-reading the live total.
   */
  function staleSnapshotHtml(entry, isClosed) {
    if (!isClosed || entry.liveCash === entry.cashCollected) return '';
    return `<div class="cash-line cash-stale">
              <span>Cash for this session now reads ${Format.formatMoney(entry.liveCash)}</span>
              <span>changed after close</span>
            </div>`;
  }

  function buildActions(panel, entry, isClosed, canEdit) {
    const actions = panel.querySelector('.cash-actions');
    const { mealPeriod, session } = entry;

    if (!isClosed) {
      const saveBtn = document.createElement('button');
      saveBtn.className = 'btn btn-secondary';
      saveBtn.dataset.role = 'save';
      saveBtn.textContent = session ? 'Update Opening' : 'Save Opening';
      saveBtn.addEventListener('click', () => saveOpening(panel, mealPeriod));
      actions.appendChild(saveBtn);

      const closeBtn = document.createElement('button');
      closeBtn.className = 'btn btn-primary';
      closeBtn.textContent = 'Record Handover & Close';
      closeBtn.disabled = !session;
      closeBtn.title = session ? '' : 'Save the opening count first.';
      closeBtn.addEventListener('click', () => closeSession(panel, mealPeriod));
      actions.appendChild(closeBtn);
      return;
    }

    if (canEdit) {
      const editBtn = document.createElement('button');
      editBtn.className = 'btn btn-secondary';
      editBtn.textContent = 'Save Correction';
      editBtn.addEventListener('click', () => saveCorrection(panel, entry));
      actions.appendChild(editBtn);
    } else {
      const note = document.createElement('p');
      note.className = 'empty-hint';
      note.textContent = 'Closed. Only the owner can correct a closed session.';
      actions.appendChild(note);
    }
  }

  /** Recomputes the opening/closing lines as the counter types. */
  function wireLiveTotals(panel, entry) {
    const update = () => {
      const opening = readOpeningPaise(panel);
      panel.querySelector('[data-role="openingTotal"]').textContent = Number.isNaN(opening)
        ? '—'
        : Format.formatMoney(opening);

      const handover = readHandoverPaise(panel);
      const closingEl = panel.querySelector('[data-role="closingTotal"]');
      if (Number.isNaN(opening) || Number.isNaN(handover)) {
        closingEl.textContent = '—';
      } else {
        closingEl.textContent = Format.formatMoney(opening + entry.cashCollected - handover);
      }

      renderVariance(panel, entry, opening);
    };

    panel.querySelectorAll('[data-denom]').forEach((input) => {
      // Note counts are whole numbers; strip anything else as it is typed.
      input.addEventListener('input', (e) => {
        e.target.value = e.target.value.replace(/\D/g, '');
        update();
      });
    });
    panel.querySelectorAll('[data-coins], [data-handover]').forEach((input) => {
      input.addEventListener('input', update);
    });

    update();
  }

  function renderVariance(panel, entry, openingPaise) {
    const el = panel.querySelector('[data-role="variance"]');
    if (!el) return; // breakfast has nothing to reconcile against

    if (Number.isNaN(openingPaise)) {
      el.textContent = '';
      el.className = 'cash-variance';
      return;
    }

    const diff = openingPaise - entry.expectedOpening;
    if (diff === 0) {
      el.textContent = 'Matches the previous session exactly.';
      el.className = 'cash-variance cash-variance-ok';
    } else {
      const label = diff < 0 ? 'SHORT BY' : 'EXCESS';
      el.textContent = `${label} ${Format.formatMoney(Math.abs(diff))}`;
      el.className = 'cash-variance cash-variance-bad';
    }
  }

  function readOpeningPaise(panel) {
    let total = 0;
    for (const note of NOTES) {
      const input = panel.querySelector(`[data-denom="${note.column}"]`);
      const count = parseInt(input.value || '0', 10);
      if (Number.isNaN(count)) return NaN;
      total += count * note.value * 100;
    }
    const coins = Format.toPaise(panel.querySelector('[data-coins]').value || '0');
    if (Number.isNaN(coins)) return NaN;
    return total + coins;
  }

  function readHandoverPaise(panel) {
    const raw = panel.querySelector('[data-handover]').value.trim();
    if (raw === '') return 0;
    return Format.toPaise(raw);
  }

  function readDenominations(panel) {
    const denominations = {};
    for (const note of NOTES) {
      denominations[note.column] = parseInt(
        panel.querySelector(`[data-denom="${note.column}"]`).value || '0',
        10
      );
    }
    denominations.coins_amount = Format.toPaise(
      panel.querySelector('[data-coins]').value || '0'
    );
    return denominations;
  }

  async function saveOpening(panel, mealPeriod) {
    const entry = day.sessions.find((s) => s.mealPeriod === mealPeriod);
    const opening = readOpeningPaise(panel);
    if (Number.isNaN(opening)) {
      return panelError(panel, 'Check the denomination counts — one of them is not a number.');
    }

    // A non-zero variance is a real finding, not a typo to wave through: make
    // the counter acknowledge it before it is written down.
    if (entry.expectedOpening != null && opening !== entry.expectedOpening) {
      const diff = opening - entry.expectedOpening;
      const word = diff < 0 ? 'SHORT BY' : 'in EXCESS of';
      const confirmed = await Modal.confirm(
        `This count is ${word} ${Format.formatMoney(Math.abs(diff))} against ` +
          `${Format.capitalize(previousOf(mealPeriod))}'s closing of ` +
          `${Format.formatMoney(entry.expectedOpening)}.\n\n` +
          'Recount before saving, or save with the difference recorded?'
      );
      if (!confirmed) return;
    }

    await submit(panel, () =>
      window.api.cash.saveOpening({
        businessDate: day.businessDate,
        mealPeriod,
        denominations: readDenominations(panel),
      })
    );
  }

  async function closeSession(panel, mealPeriod) {
    const handover = readHandoverPaise(panel);
    if (Number.isNaN(handover)) {
      return panelError(panel, 'Enter the handed-over amount as a number, e.g. 2000.00');
    }

    const entry = day.sessions.find((s) => s.mealPeriod === mealPeriod);
    const closing = entry.session.opening_amount + entry.cashCollected - handover;
    const confirmed = await Modal.confirm(
      `Close ${Format.capitalize(mealPeriod)} with ${Format.formatMoney(handover)} handed over?\n\n` +
        `${Format.formatMoney(closing)} stays in the drawer, and the next session must count up to it. ` +
        'A closed session can only be changed by the owner.'
    );
    if (!confirmed) return;

    await submit(panel, () =>
      window.api.cash.close({ businessDate: day.businessDate, mealPeriod, handedOver: handover })
    );
  }

  async function saveCorrection(panel, entry) {
    const fields = readDenominations(panel);
    const handover = readHandoverPaise(panel);
    if (Number.isNaN(handover)) {
      return panelError(panel, 'Enter the handed-over amount as a number.');
    }
    fields.handed_over = handover;

    const confirmed = await Modal.confirm(
      `Correct the closed ${Format.capitalize(entry.mealPeriod)} session?\n\n` +
        'The change is recorded against your login and stays visible in the session history.'
    );
    if (!confirmed) return;

    await submit(panel, () =>
      window.api.cash.edit({
        sessionId: entry.session.id,
        fields,
        businessDate: day.businessDate,
      })
    );
  }

  /** Runs an IPC call, folds the returned day back into the screen. */
  async function submit(panel, call) {
    const buttons = panel.querySelectorAll('button');
    buttons.forEach((b) => (b.disabled = true));
    try {
      day = await call();
      setStatus('Saved.');
      render();
    } catch (err) {
      panelError(panel, err.message || String(err));
      buttons.forEach((b) => (b.disabled = false));
    }
  }

  function panelError(panel, message) {
    const el = panel.querySelector('[data-role="error"]');
    el.textContent = message;
    el.classList.add('error');
  }

  function previousOf(mealPeriod) {
    const index = MEAL_PERIODS.indexOf(mealPeriod);
    return index > 0 ? MEAL_PERIODS[index - 1] : '';
  }

  function setStatus(msg, isError = false) {
    const el = document.getElementById('cashStatus');
    el.textContent = msg;
    el.classList.toggle('error', isError);
  }

  /**
   * Whether the active meal period has an opening count yet — used by the
   * New Order banner. Reads fresh rather than trusting this screen's cache,
   * since the biller may not have opened the tab at all.
   */
  async function hasOpeningFor(mealPeriod) {
    try {
      const today = await window.api.cash.getDay({});
      const entry = today.sessions.find((s) => s.mealPeriod === mealPeriod);
      return Boolean(entry && entry.session);
    } catch {
      return true; // never block or nag on a lookup failure
    }
  }

  return { init, refresh, hasOpeningFor };
})();
