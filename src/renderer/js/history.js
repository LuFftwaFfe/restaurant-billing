// Bill History screen logic.
const HistoryScreen = (() => {
  let currentBillId = null;

  function init() {
    document.getElementById('applyFiltersBtn').addEventListener('click', refresh);
    document.getElementById('billDetailReprintBtn').addEventListener('click', reprint);
    document.getElementById('voidReasonConfirmBtn').addEventListener('click', confirmVoid);
    document.getElementById('billDetailRestoreBtn').addEventListener('click', restoreCurrentBill);

    for (const btnId of ['billDetailTopCancelBtn', 'billDetailCloseBtn']) {
      document.getElementById(btnId).addEventListener('click', () => Modal.requestClose('billDetailModal'));
    }
    // Read-only, so no getState/unsaved-changes prompt. onClose clears the
    // selected bill however it was dismissed — Escape and click-outside
    // included, which previously had no way to reset it.
    Modal.register('billDetailModal', { onClose: () => { currentBillId = null; } });

    // Bill # filter is a plain text input restricted to digits (see index.html)
    // rather than type="number" — more reliably keyboard-editable across
    // environments than the native number-input spinner control.
    document.getElementById('filterBillNumber').addEventListener('input', (e) => {
      e.target.value = e.target.value.replace(/\D/g, '');
    });
  }

  async function refresh() {
    const fromDate = document.getElementById('filterFromDate').value || undefined;
    const toDate = document.getElementById('filterToDate').value || undefined;
    const billNumberStr = document.getElementById('filterBillNumber').value;
    const billNumber = billNumberStr ? parseInt(billNumberStr, 10) : undefined;
    const statusFilter = document.getElementById('filterStatus').value || 'active';
    // '' (All types) is falsy, which billRepository.list treats as no filter.
    const orderType = document.getElementById('filterOrderType').value || undefined;

    const historyTable = document.getElementById('historyTable');
    const voidedSection = document.getElementById('voidedBillsSection');

    // 'voided' mode: the plain main table has no room for the void reason,
    // so voided bills are shown exclusively in the reason-bearing panel
    // below (main table hidden entirely) rather than duplicating those
    // columns onto the main table.
    if (statusFilter === 'voided') {
      historyTable.classList.add('hidden');
      const voidedBills = await window.api.bills.list({ fromDate, toDate, billNumber, orderType, status: 'voided' });
      renderVoidedRows(voidedBills);
      voidedSection.classList.remove('hidden');
      return;
    }

    historyTable.classList.remove('hidden');
    const bills = await window.api.bills.list({ fromDate, toDate, billNumber, orderType, status: 'active' });
    renderBillRows(document.getElementById('historyTableBody'), bills, 'No bills found.');

    // 'all' mode: main table shows active bills, voided ones move to the
    // dedicated panel below. 'active' mode: panel stays hidden.
    if (statusFilter === 'all') {
      const voidedBills = await window.api.bills.list({ fromDate, toDate, billNumber, orderType, status: 'voided' });
      renderVoidedRows(voidedBills);
      voidedSection.classList.remove('hidden');
    } else {
      voidedSection.classList.add('hidden');
    }
  }

  function renderBillRows(tbody, bills, emptyMessage) {
    tbody.innerHTML = '';
    if (bills.length === 0) {
      tbody.innerHTML = `<tr><td colspan="8" class="empty-hint">${emptyMessage}</td></tr>`;
      return;
    }
    for (const bill of bills) {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>${bill.status === 'voided' ? '<span class="badge-voided">Voided</span> ' : ''}${Format.formatBillNumber(bill.bill_number)}</td>
        <td>${Format.formatDateTime(bill.created_at)}</td>
        <td>${orderTypeLabel(bill.order_type)}</td>
        <td>${bill.payment_method === 'upi' ? 'UPI' : 'Cash'}</td>
        <td>${bill.item_count}</td>
        <td>${Format.formatMoney(bill.grand_total)}</td>
        <td>${bill.print_count}</td>
        <td class="table-actions"></td>
      `;
      const viewBtn = document.createElement('button');
      viewBtn.className = 'btn btn-secondary btn-sm';
      viewBtn.textContent = 'View';
      viewBtn.addEventListener('click', () => openDetail(bill.id));
      tr.querySelector('.table-actions').appendChild(viewBtn);
      tbody.appendChild(tr);
    }
  }

  function renderVoidedRows(bills) {
    const tbody = document.getElementById('voidedTableBody');
    tbody.innerHTML = '';
    if (bills.length === 0) {
      tbody.innerHTML = '<tr><td colspan="9" class="empty-hint">No voided bills in this range.</td></tr>';
      return;
    }
    for (const bill of bills) {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>${Format.formatBillNumber(bill.bill_number)}</td>
        <td>${Format.formatDateTime(bill.created_at)}</td>
        <td>${orderTypeLabel(bill.order_type)}</td>
        <td>${bill.payment_method === 'upi' ? 'UPI' : 'Cash'}</td>
        <td>${bill.item_count}</td>
        <td>${Format.formatMoney(bill.grand_total)}</td>
        <td>${escapeHtml(bill.void_reason || '')}</td>
        <td>${bill.voided_at ? Format.formatDateTime(bill.voided_at) : ''}</td>
        <td class="table-actions"></td>
      `;
      const viewBtn = document.createElement('button');
      viewBtn.className = 'btn btn-secondary btn-sm';
      viewBtn.textContent = 'View';
      viewBtn.addEventListener('click', () => openDetail(bill.id));
      tr.querySelector('.table-actions').appendChild(viewBtn);
      tbody.appendChild(tr);
    }
  }

  async function openDetail(billId) {
    currentBillId = billId;
    const bill = await window.api.bills.get({ billId });
    document.getElementById('billDetailTitle').textContent = `Bill ${Format.formatBillNumber(bill.bill_number)}`;
    document.getElementById('billDetailError').textContent = '';
    resetVoidReasonPanel(); // reset radio selection to default each time the modal opens

    // Voiding and restoring are owner-only (enforced in ipc/orderHandlers.js);
    // a biller reaches this modal to view and print bills, so those controls
    // are hidden from them entirely rather than shown and then rejected.
    const canVoid = isOwner();
    const isVoided = bill.status === 'voided';
    document.getElementById('voidReasonPanel').classList.toggle('hidden', isVoided || !canVoid);
    document.getElementById('billDetailRestoreBtn').classList.toggle('hidden', !isVoided || !canVoid);
    const reprintBtn = document.getElementById('billDetailReprintBtn');
    reprintBtn.disabled = isVoided;
    reprintBtn.title = isVoided ? 'Voided bills cannot be reprinted.' : '';

    const rows = bill.items
      .map(
        (i) => `
        <tr>
          <td>${escapeHtml(i.item_name)}</td>
          <td>${i.quantity}</td>
          <td>${Format.formatMoney(i.unit_price)}</td>
          <td>${Format.formatMoney(i.line_total)}</td>
        </tr>`
      )
      .join('');

    const voidInfo = isVoided
      ? ` · <span class="badge-voided">Voided</span> ${escapeHtml(bill.void_reason || '')} on ${Format.formatDateTime(bill.voided_at)}`
      : '';

    document.getElementById('billDetailBody').innerHTML = `
      <p>${Format.formatDateTime(bill.created_at)} · ${orderTypeLabel(bill.order_type)} · ${bill.payment_method === 'upi' ? 'UPI' : 'Cash'} · Printed ${bill.print_count} time(s)${voidInfo}</p>
      <table class="data-table">
        <thead><tr><th>Item</th><th>Qty</th><th>Rate</th><th>Amount</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <p class="bill-detail-total">Total: <strong>${Format.formatMoney(bill.grand_total)}</strong></p>
    `;

    Modal.open('billDetailModal');
  }

  function closeDetail() {
    Modal.close('billDetailModal');
  }

  async function reprint() {
    if (!currentBillId) return;
    const errorEl = document.getElementById('billDetailError');
    errorEl.textContent = 'Printing…';
    const result = await window.api.order.print({ billId: currentBillId });
    if (result.success) {
      errorEl.textContent = 'Printed successfully.';
      await refresh();
    } else {
      errorEl.textContent = `Print failed: ${result.error}`;
    }
  }

  function resetVoidReasonPanel() {
    document.getElementById('voidReasonWrongOrder').checked = true;
    document.getElementById('voidReasonUnpaid').checked = false;
  }

  async function confirmVoid() {
    if (!currentBillId) return;
    const errorEl = document.getElementById('billDetailError');
    const reason = document.getElementById('voidReasonUnpaid').checked ? 'Unpaid' : 'Wrong order';

    try {
      await window.api.order.void({ billId: currentBillId, reason });
      closeDetail();
      await refresh();
    } catch (err) {
      errorEl.textContent = err.message || String(err);
    }
  }

  async function restoreCurrentBill() {
    if (!currentBillId) return;
    const errorEl = document.getElementById('billDetailError');
    try {
      await window.api.order.unvoid({ billId: currentBillId });
      closeDetail();
      await refresh();
    } catch (err) {
      errorEl.textContent = err.message || String(err);
    }
  }

  /**
   * Bills predating the order_type column read as 'parcel' — migration 013
   * backfills them, so there is no blank/unknown case to render here.
   */
  function orderTypeLabel(orderType) {
    return orderType === 'dine_in' ? 'Dine-In' : 'Parcel';
  }

  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }

  return { init, refresh };
})();
