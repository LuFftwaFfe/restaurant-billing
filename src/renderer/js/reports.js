// Reports screen: items sold and revenue, grouped by day/week/month/year.
const ReportsScreen = (() => {
  function init() {
    document.getElementById('runReportsBtn').addEventListener('click', refresh);
    document.getElementById('exportReportBtn').addEventListener('click', openExportModal);
    document.getElementById('exportReportConfirmBtn').addEventListener('click', confirmExport);

    // No getState: picking a date range writes nothing, so dismissing this
    // loses no work and shouldn't ask about unsaved changes.
    for (const btnId of ['exportReportTopCancelBtn', 'exportReportCloseBtn']) {
      document.getElementById(btnId).addEventListener('click', () => Modal.requestClose('exportReportModal'));
    }
  }

  // Builds a 'YYYY-MM-DD' string from LOCAL date components (not
  // toISOString, which is UTC and can shift the calendar date near
  // midnight depending on the system's timezone offset) — matches how
  // the existing #reportFromDate/#reportToDate <input type="date">
  // values are read/set.
  function toDateInputValue(date) {
    const yyyy = date.getFullYear();
    const mm = String(date.getMonth() + 1).padStart(2, '0');
    const dd = String(date.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }

  function todayDateInputValue() {
    return toDateInputValue(new Date());
  }

  function oneMonthAgoDateInputValue() {
    const d = new Date();
    d.setMonth(d.getMonth() - 1);
    return toDateInputValue(d);
  }

  function openExportModal() {
    document.getElementById('exportFromDate').value = oneMonthAgoDateInputValue();
    document.getElementById('exportToDate').value = todayDateInputValue();
    document.getElementById('exportReportStatus').textContent = '';
    Modal.open('exportReportModal');
  }

  async function confirmExport() {
    const fromDate = document.getElementById('exportFromDate').value;
    const toDate = document.getElementById('exportToDate').value;
    const statusEl = document.getElementById('exportReportStatus');
    const confirmBtn = document.getElementById('exportReportConfirmBtn');

    if (!fromDate || !toDate) {
      statusEl.textContent = 'Pick both a from date and a to date.';
      return;
    }

    confirmBtn.disabled = true;
    confirmBtn.textContent = 'Exporting…';
    statusEl.textContent = 'Generating workbook…';

    try {
      const result = await window.api.reports.exportExcel({ fromDate, toDate });
      if (result.canceled) {
        statusEl.textContent = 'Export cancelled.';
      } else if (result.error) {
        statusEl.textContent = `Export failed: ${result.error}`;
      } else {
        statusEl.textContent = `Exported to ${result.filePath}`;
      }
    } catch (err) {
      statusEl.textContent = `Export failed: ${err.message || err}`;
    } finally {
      confirmBtn.disabled = false;
      confirmBtn.textContent = 'Export';
    }
  }

  function currentFilters() {
    return {
      granularity: document.getElementById('reportGranularity').value,
      fromDate: document.getElementById('reportFromDate').value || undefined,
      toDate: document.getElementById('reportToDate').value || undefined,
    };
  }

  /**
   * The biller sees the Revenue panel only. Items Sold, Unpaid Orders and the
   * Excel export stay owner-only — and their handlers still call
   * requireOwner(), so the fetches must be SKIPPED rather than merely hidden:
   * calling them as a biller throws "Owner access required." and would take
   * the whole screen down, not just the panels being hidden.
   */
  function applyRoleVisibility() {
    const owner = isOwner();
    for (const id of ['reportItemSalesPanel', 'reportUnpaidPanel']) {
      document.getElementById(id).classList.toggle('hidden', !owner);
    }
    document.getElementById('exportReportBtn').classList.toggle('hidden', !owner);
  }

  async function refresh() {
    applyRoleVisibility();
    const filters = currentFilters();

    const work = [renderRevenue(filters)];
    if (isOwner()) {
      work.push(renderItemSales(filters), renderUnpaid(filters));
    }
    await Promise.all(work);
  }

  const MEAL_PERIODS = ['breakfast', 'lunch', 'dinner'];

  async function renderItemSales(filters) {
    const rows = await window.api.reports.itemSales(filters);
    const tbody = document.getElementById('itemSalesTableBody');

    if (rows.length === 0) {
      tbody.innerHTML = '<tr><td colspan="10" class="empty-hint">No sales in this range.</td></tr>';
      setFooterTotals(null);
      return;
    }

    // Rows come back one per (period, item_name, meal_period) triple —
    // pivot meal_period from rows into columns, so an item sold across
    // multiple meal periods gets ONE row with separate qty/revenue per
    // period instead of a separate row per period.
    const byKey = new Map();
    for (const r of rows) {
      const key = `${r.period}::${r.item_name}`;
      if (!byKey.has(key)) {
        const entry = { period: r.period, item_name: r.item_name, unknown_qty: 0, unknown_revenue: 0 };
        for (const p of MEAL_PERIODS) {
          entry[`${p}_qty`] = 0;
          entry[`${p}_revenue`] = 0;
        }
        byKey.set(key, entry);
      }
      const entry = byKey.get(key);
      if (MEAL_PERIODS.includes(r.meal_period)) {
        entry[`${r.meal_period}_qty`] += r.total_qty;
        entry[`${r.meal_period}_revenue`] += r.total_revenue;
      } else {
        // 'unknown' meal_period (only possible for bills predating
        // meal-period tracking whose menu item was later hard-deleted — not
        // reachable via normal app usage, since items are only ever
        // soft-deleted). Not broken out as its own column since it can't
        // happen in practice, but still folded into Total so money is never
        // silently dropped from the sums.
        entry.unknown_qty += r.total_qty;
        entry.unknown_revenue += r.total_revenue;
      }
    }

    const entries = [...byKey.values()].sort(
      (a, b) => (a.period < b.period ? 1 : -1) || a.item_name.localeCompare(b.item_name)
    );

    const grand = { breakfast_qty: 0, breakfast_revenue: 0, lunch_qty: 0, lunch_revenue: 0, dinner_qty: 0, dinner_revenue: 0, total_qty: 0, total_revenue: 0 };

    tbody.innerHTML = entries
      .map((e) => {
        const totalQty = MEAL_PERIODS.reduce((sum, p) => sum + e[`${p}_qty`], 0) + e.unknown_qty;
        const totalRevenue =
          MEAL_PERIODS.reduce((sum, p) => sum + e[`${p}_revenue`], 0) + e.unknown_revenue;
        for (const p of MEAL_PERIODS) {
          grand[`${p}_qty`] += e[`${p}_qty`];
          grand[`${p}_revenue`] += e[`${p}_revenue`];
        }
        grand.total_qty += totalQty;
        grand.total_revenue += totalRevenue;

        const cell = (qty, revenue) =>
          `<td>${qty || '–'}</td><td>${qty ? Format.formatMoney(revenue) : '–'}</td>`;

        return `
        <tr>
          <td>${escapeHtml(e.period)}</td>
          <td>${escapeHtml(e.item_name)}</td>
          ${cell(e.breakfast_qty, e.breakfast_revenue)}
          ${cell(e.lunch_qty, e.lunch_revenue)}
          ${cell(e.dinner_qty, e.dinner_revenue)}
          ${cell(totalQty, totalRevenue)}
        </tr>`;
      })
      .join('');

    setFooterTotals(grand);
  }

  function setFooterTotals(grand) {
    const ids = {
      totalBreakfastQty: grand ? grand.breakfast_qty || '–' : '–',
      totalBreakfastRevenue: grand && grand.breakfast_qty ? Format.formatMoney(grand.breakfast_revenue) : '–',
      totalLunchQty: grand ? grand.lunch_qty || '–' : '–',
      totalLunchRevenue: grand && grand.lunch_qty ? Format.formatMoney(grand.lunch_revenue) : '–',
      totalDinnerQty: grand ? grand.dinner_qty || '–' : '–',
      totalDinnerRevenue: grand && grand.dinner_qty ? Format.formatMoney(grand.dinner_revenue) : '–',
      totalOverallQty: grand ? grand.total_qty || '–' : '–',
      totalOverallRevenue: grand && grand.total_qty ? Format.formatMoney(grand.total_revenue) : '–',
    };
    for (const [id, value] of Object.entries(ids)) {
      document.getElementById(id).textContent = value;
    }
  }

  async function renderRevenue(filters) {
    const rows = await window.api.reports.revenue(filters);
    const tbody = document.getElementById('revenueTableBody');

    if (rows.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6" class="empty-hint">No revenue in this range.</td></tr>';
      setRevenueFooterTotals(null);
      return;
    }

    // Rows come back one per (period, payment_method, meal_period) triple —
    // pivot into a matrix: one row per (period, payment method), with
    // Breakfast/Lunch/Dinner/Total as columns, e.g. "how much UPI revenue
    // came from breakfast on a given day".
    const byKey = new Map();
    for (const r of rows) {
      const key = `${r.period}::${r.payment_method}`;
      if (!byKey.has(key)) {
        byKey.set(key, {
          period: r.period,
          payment_method: r.payment_method,
          breakfast: 0,
          lunch: 0,
          dinner: 0,
          unknown: 0,
        });
      }
      const entry = byKey.get(key);
      if (MEAL_PERIODS.includes(r.meal_period)) {
        entry[r.meal_period] += r.total_revenue;
      } else {
        // Bills predating meal-period tracking — folded into Total only,
        // never shown as its own column, but never silently dropped either.
        entry.unknown += r.total_revenue;
      }
    }

    const entries = [...byKey.values()].sort(
      (a, b) => (a.period < b.period ? 1 : -1) || a.payment_method.localeCompare(b.payment_method)
    );

    const grand = { breakfast: 0, lunch: 0, dinner: 0, overall: 0 };

    tbody.innerHTML = entries
      .map((e) => {
        const total = e.breakfast + e.lunch + e.dinner + e.unknown;
        grand.breakfast += e.breakfast;
        grand.lunch += e.lunch;
        grand.dinner += e.dinner;
        grand.overall += total;

        return `
        <tr>
          <td>${escapeHtml(e.period)}</td>
          <td>${e.payment_method === 'upi' ? 'UPI' : 'Cash'}</td>
          <td>${Format.formatMoney(e.breakfast)}</td>
          <td>${Format.formatMoney(e.lunch)}</td>
          <td>${Format.formatMoney(e.dinner)}</td>
          <td>${Format.formatMoney(total)}</td>
        </tr>`;
      })
      .join('');

    setRevenueFooterTotals(grand);
  }

  function setRevenueFooterTotals(grand) {
    document.getElementById('revTotalBreakfast').textContent = grand ? Format.formatMoney(grand.breakfast) : '–';
    document.getElementById('revTotalLunch').textContent = grand ? Format.formatMoney(grand.lunch) : '–';
    document.getElementById('revTotalDinner').textContent = grand ? Format.formatMoney(grand.dinner) : '–';
    document.getElementById('revTotalOverall').textContent = grand ? Format.formatMoney(grand.overall) : '–';
  }

  /**
   * Bills voided with reason 'Unpaid', summarized per period and meal
   * period — amount only (no count), same single-value-per-cell shape as
   * renderRevenue, but keyed only by period (no payment-method split).
   */
  async function renderUnpaid(filters) {
    const rows = await window.api.reports.unpaidSummary(filters);
    const tbody = document.getElementById('unpaidTableBody');

    if (rows.length === 0) {
      tbody.innerHTML = '<tr><td colspan="5" class="empty-hint">No unpaid bills in this range.</td></tr>';
      setUnpaidFooterTotals(null);
      return;
    }

    const byPeriod = new Map();
    for (const r of rows) {
      if (!byPeriod.has(r.period)) {
        byPeriod.set(r.period, { period: r.period, breakfast: 0, lunch: 0, dinner: 0, unknown: 0 });
      }
      const entry = byPeriod.get(r.period);
      if (MEAL_PERIODS.includes(r.meal_period)) {
        entry[r.meal_period] += r.total_amount;
      } else {
        // Bills predating meal-period tracking — folded into Total only,
        // never shown as its own column, but never silently dropped either.
        entry.unknown += r.total_amount;
      }
    }

    const entries = [...byPeriod.values()].sort((a, b) => (a.period < b.period ? 1 : -1));

    const grand = { breakfast: 0, lunch: 0, dinner: 0, overall: 0 };

    tbody.innerHTML = entries
      .map((e) => {
        const total = e.breakfast + e.lunch + e.dinner + e.unknown;
        grand.breakfast += e.breakfast;
        grand.lunch += e.lunch;
        grand.dinner += e.dinner;
        grand.overall += total;

        return `
        <tr>
          <td>${escapeHtml(e.period)}</td>
          <td>${Format.formatMoney(e.breakfast)}</td>
          <td>${Format.formatMoney(e.lunch)}</td>
          <td>${Format.formatMoney(e.dinner)}</td>
          <td>${Format.formatMoney(total)}</td>
        </tr>`;
      })
      .join('');

    setUnpaidFooterTotals(grand);
  }

  function setUnpaidFooterTotals(grand) {
    document.getElementById('unpaidTotalBreakfast').textContent = grand ? Format.formatMoney(grand.breakfast) : '–';
    document.getElementById('unpaidTotalLunch').textContent = grand ? Format.formatMoney(grand.lunch) : '–';
    document.getElementById('unpaidTotalDinner').textContent = grand ? Format.formatMoney(grand.dinner) : '–';
    document.getElementById('unpaidTotalOverall').textContent = grand ? Format.formatMoney(grand.overall) : '–';
  }

  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }

  return { init, refresh };
})();
