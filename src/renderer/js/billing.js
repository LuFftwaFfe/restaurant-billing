// New Order / Billing screen logic.
const Billing = (() => {
  let menuItems = []; // flat list, each carries category_id/category_name/meal_period
  let cart = []; // [{menuItemId, name, price, quantity}]
  let activeMealPeriod = 'breakfast';
  let paymentMethod = null; // 'cash' | 'upi' | null (must be chosen before printing)
  // 'dine_in' | 'parcel' | null. Null until the counter picks one, which has to
  // happen before any item can be added — the choice decides whether this order
  // prints at all, so it can't be a silent default.
  let orderType = null;
  // Meal periods the counter has dismissed the "opening cash not counted"
  // banner for. Reset on Lock, so the next user is told again.
  let dismissedCashBanners = new Set();
  // Menu item ids the kitchen has run out of today. Server-held (keyed on the
  // business date), so it survives a restart and clears by itself tomorrow.
  let stockOuts = new Set();
  // Live menu filters. Both narrow the grid without touching the cart.
  // activeCategoryId is a category_id, or null for "All". searchQuery is
  // whatever the counter has typed so far.
  let activeCategoryId = null;
  let searchQuery = '';

  async function init() {
    await refreshMenu();
    document.getElementById('clearOrderBtn').addEventListener('click', () => {
      clearCart();
      setStatus('');
    });
    document.getElementById('printBillBtn').addEventListener('click', generateBill);
    document.querySelectorAll('.order-type-btn').forEach((btn) => {
      btn.addEventListener('click', () => selectOrderType(btn.dataset.orderType));
    });
    applyOrderTypeUi();
    document.querySelectorAll('.payment-btn').forEach((btn) => {
      btn.addEventListener('click', () => selectPaymentMethod(btn.dataset.method));
    });
    document.querySelectorAll('#mealPeriodTabs .category-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeMealPeriod = btn.dataset.mealPeriod;
        document.querySelectorAll('#mealPeriodTabs .category-tab').forEach((b) => {
          b.classList.toggle('active', b.dataset.mealPeriod === activeMealPeriod);
        });
        // Categories belong to one meal period each, so the bubbles are
        // rebuilt from scratch rather than carried across.
        activeCategoryId = null;
        renderCategoryTabs();
        renderCategorySections();
        refreshCashBanner();
      });
    });

    const searchInput = document.getElementById('menuSearchInput');
    // 'input', not 'change' or a button: the grid has to narrow on every
    // keystroke, which is the whole point of the box.
    searchInput.addEventListener('input', () => {
      searchQuery = searchInput.value;
      applySearchUi();
      renderCategorySections();
    });
    searchInput.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      // Modal.init() installs a global Escape handler; without stopping the
      // event here, clearing the box would also close whatever it thinks is
      // open. Same precedent as the category rename input in menu.js.
      e.stopPropagation();
      clearSearch();
    });
    document.getElementById('menuSearchClearBtn').addEventListener('click', clearSearch);

    document.getElementById('cashBannerDismissBtn').addEventListener('click', () => {
      dismissedCashBanners.add(activeMealPeriod);
      document.getElementById('cashOpeningBanner').classList.add('hidden');
    });
  }

  /**
   * Warns when the drawer has not been counted for the meal period being
   * billed. Deliberately advisory: a customer waiting at the counter must
   * never be blocked because the opening float was not entered yet.
   */
  async function refreshCashBanner() {
    const banner = document.getElementById('cashOpeningBanner');
    const period = activeMealPeriod;

    if (dismissedCashBanners.has(period)) {
      banner.classList.add('hidden');
      return;
    }

    const counted = await CashScreen.hasOpeningFor(period);
    // The tab may have been switched again while that call was in flight.
    if (period !== activeMealPeriod) return;

    banner.classList.toggle('hidden', counted);
    if (!counted) {
      document.getElementById('cashOpeningBannerText').textContent =
        `Opening cash not counted for ${Format.capitalize(period)}. Record it in Cash Balance.`;
    }
  }

  /**
   * Dine-in and parcel are mutually exclusive for a single order: an order is
   * one or the other, never partly both. Switching with items already in the
   * cart therefore clears them rather than carrying them across — confirmed
   * first, since it discards the counter's work.
   */
  async function selectOrderType(type) {
    if (type === orderType) return;

    if (cart.length > 0) {
      const label = type === 'dine_in' ? 'Dine-In' : 'Parcel';
      const confirmed = await Modal.confirm(
        `Switching to ${label} will clear the ${cart.length} item(s) in this order. Continue?`
      );
      if (!confirmed) return; // leave both the cart and the toggle untouched
      clearCart();
    }

    orderType = type;
    applyOrderTypeUi();
    setStatus('');
  }

  /**
   * Reflects the current order type across the cart panel: the toggle, the
   * heading the items sit under, and the action button's label. That label is
   * the counter's last chance to notice that a parcel order is about to print,
   * or that a dine-in one is not.
   */
  function applyOrderTypeUi() {
    document.querySelectorAll('.order-type-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.orderType === orderType);
    });

    const heading = document.getElementById('cartSectionHeading');
    const generateBtn = document.getElementById('printBillBtn');

    if (orderType === 'dine_in') {
      heading.textContent = 'Dine-In';
      generateBtn.textContent = 'Generate Bill';
    } else if (orderType === 'parcel') {
      heading.textContent = 'Parcel';
      generateBtn.textContent = 'Generate & Print Bill';
    } else {
      heading.textContent = 'Select an order type to begin';
      generateBtn.textContent = 'Generate Bill';
    }
  }

  function selectPaymentMethod(method) {
    paymentMethod = method;
    document.querySelectorAll('.payment-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.method === method);
    });
  }

  async function refreshMenu() {
    menuItems = await window.api.menu.list();
    await refreshStockOuts();
    renderCategoryTabs();
    renderCategorySections();
    await refreshNextBillNumber();
    refreshCashBanner();
  }

  async function refreshNextBillNumber() {
    const el = document.getElementById('nextBillNumber');
    try {
      const next = await window.api.order.nextBillNumber();
      el.textContent = Format.formatBillNumber(next);
    } catch {
      el.textContent = '';
    }
  }

  async function refreshStockOuts() {
    try {
      stockOuts = new Set(await window.api.menu.listStockOuts({}));
    } catch {
      stockOuts = new Set(); // never let a lookup failure block billing
    }
  }

  /**
   * Marks an item exhausted for the rest of the day, or puts it back. Both
   * directions are equally available at any time — the kitchen turning up
   * another tray mid-service is routine, and re-enabling must never be harder
   * than switching it off. The end-of-day reset is a separate safety net, not
   * the way back.
   */
  async function toggleStockOut(item, isOut) {
    try {
      await window.api.menu.setStockOut({ menuItemId: item.id, isOut });
      if (isOut) stockOuts.add(item.id);
      else stockOuts.delete(item.id);
      setStatus(
        isOut
          ? `${item.name} marked out of stock for today.`
          : `${item.name} is available again.`
      );
      renderCategorySections();
    } catch (err) {
      setStatus(`Could not update stock: ${err.message || err}`, true);
      renderCategorySections(); // resync the checkbox with the real state
    }
  }

  /* ---------------------------------------------------------------- *
   * Menu filtering — serial groups and free-text search.
   *
   * Both are display-only. Nothing here touches the cart, and clicking a
   * tile works exactly as it does on the unfiltered grid.
   * ---------------------------------------------------------------- */

  /**
   * "1, 3-8" — consecutive numbers collapse into a run, gaps stay visible.
   *
   * A category's numbers are contiguous when the menu is first numbered, but
   * any hand-edit or swap can punch a hole in one. Printing a bare "1-8"
   * would then claim numbers the category does not actually own, which is
   * exactly the thing the biller would be reading off the bubble.
   *
   * Returns '' for a category with nothing numbered, so its bubble shows
   * just the name.
   */
  function formatSerialRuns(serials) {
    const sorted = [...new Set(serials.filter((n) => n != null))].sort((a, b) => a - b);
    if (sorted.length === 0) return '';

    const parts = [];
    let start = sorted[0];
    let prev = sorted[0];
    // Runs one past the end so the final run is flushed by the same branch as
    // every other one; `undefined === prev + 1` is false, which closes it.
    for (let i = 1; i <= sorted.length; i++) {
      const n = sorted[i];
      if (n === prev + 1) {
        prev = n;
        continue;
      }
      parts.push(start === prev ? String(start) : `${start}-${prev}`);
      start = n;
      prev = n;
    }
    return parts.join(', ');
  }

  /**
   * Strips everything that is not a letter or a digit, so punctuation and
   * spacing never stand between a query and a match.
   *
   * \p{L}/\p{N} rather than a-z0-9: Tamil names have to survive this, and an
   * ASCII class would erase them completely.
   */
  function normalizeForSearch(value) {
    return String(value ?? '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]/gu, '');
  }

  /**
   * A digits-only query matches serials by PREFIX, not substring: typing "2"
   * should surface 2, 21 and 22 — the numbers that start the way the counter
   * started typing — rather than burying them under 12, 32 and 120. Anything
   * else is a substring match on the name, in either language, so "dos"
   * finds "Masala Dosa".
   */
  function matchesQuery(item, normalizedQuery) {
    if (!normalizedQuery) return true;
    if (
      /^\d+$/.test(normalizedQuery) &&
      item.serial_no != null &&
      String(item.serial_no).startsWith(normalizedQuery)
    ) {
      return true;
    }
    return (
      normalizeForSearch(item.name).includes(normalizedQuery) ||
      normalizeForSearch(item.name_ta).includes(normalizedQuery)
    );
  }

  /** Items of the active meal period, after the category bubble and the search box. */
  function visibleItems() {
    const normalizedQuery = normalizeForSearch(searchQuery);
    return menuItems.filter(
      (item) =>
        item.meal_period === activeMealPeriod &&
        (activeCategoryId === null || item.category_id === activeCategoryId) &&
        matchesQuery(item, normalizedQuery)
    );
  }

  function isFiltering() {
    return activeCategoryId !== null || normalizeForSearch(searchQuery) !== '';
  }

  function bySerial(a, b) {
    // Unnumbered items sort last rather than to the front, where a null would
    // otherwise land — they are the exception, not the headline.
    if (a.serial_no == null) return b.serial_no == null ? 0 : 1;
    if (b.serial_no == null) return -1;
    return a.serial_no - b.serial_no;
  }

  function clearSearch() {
    searchQuery = '';
    document.getElementById('menuSearchInput').value = '';
    applySearchUi();
    renderCategorySections();
  }

  function applySearchUi() {
    document
      .getElementById('menuSearchClearBtn')
      .classList.toggle('hidden', searchQuery === '');
  }

  /** Puts the cursor in the search box — called when the Billing view opens. */
  function focusSearch() {
    const input = document.getElementById('menuSearchInput');
    if (input) input.focus();
  }

  /**
   * Rebuilds the category bubbles from whatever is actually on this machine's
   * menu for the active meal period. Nothing is hard-coded — the categories,
   * their order and the numbers on each bubble are all read from the live
   * menu, so a different shop with a different menu gets its own bubbles.
   *
   * Each bubble carries the serial numbers its category holds, so the biller
   * can see "Dosa Varieties, 28-46" without opening it.
   */
  function renderCategoryTabs() {
    const container = document.getElementById('menuCategoryTabs');
    container.innerHTML = '';

    // Insertion order follows menuRepository.listActive's ORDER BY
    // (category name, then item name), which is the same ordering the
    // .category-section headings below the grid rely on.
    const byCategory = new Map();
    const allSerials = [];
    for (const item of menuItems) {
      if (item.meal_period !== activeMealPeriod) continue;
      if (!byCategory.has(item.category_id)) {
        byCategory.set(item.category_id, {
          name: item.category_name || 'Uncategorized',
          serials: [],
        });
      }
      byCategory.get(item.category_id).serials.push(item.serial_no);
      allSerials.push(item.serial_no);
    }

    // A single category is no choice at all, so the row stays empty and the
    // grid gets the vertical space instead.
    if (byCategory.size < 2) {
      activeCategoryId = null;
      return;
    }

    // The selected category can disappear from under you when the menu changes.
    if (activeCategoryId !== null && !byCategory.has(activeCategoryId)) {
      activeCategoryId = null;
    }

    const addTab = (name, range, categoryId) => {
      const btn = document.createElement('button');
      btn.className = 'category-tab' + (activeCategoryId === categoryId ? ' active' : '');

      const nameEl = document.createElement('span');
      nameEl.className = 'category-tab-name';
      // textContent, not innerHTML: category names are typed by the owner.
      nameEl.textContent = name;
      btn.appendChild(nameEl);

      if (range) {
        const rangeEl = document.createElement('span');
        rangeEl.className = 'category-tab-range';
        rangeEl.textContent = range;
        btn.appendChild(rangeEl);
      }

      btn.addEventListener('click', () => {
        activeCategoryId = categoryId;
        renderCategoryTabs();
        renderCategorySections();
      });
      container.appendChild(btn);
    };

    // "All" carries the whole meal period's numbers, so it reads as one of the
    // bubbles rather than a short odd one out in a row of two-line pills.
    addTab('All', formatSerialRuns(allSerials), null);
    for (const [categoryId, { name, serials }] of byCategory) {
      addTab(name, formatSerialRuns(serials), categoryId);
    }
  }

  function renderCategorySections() {
    const container = document.getElementById('categorySections');
    container.innerHTML = '';

    const items = visibleItems();

    if (items.length === 0) {
      const hasAnyInPeriod = menuItems.some((i) => i.meal_period === activeMealPeriod);
      let message;
      if (!hasAnyInPeriod) {
        message = 'No menu items for this meal period yet. Add some in the Menu tab.';
      } else if (searchQuery.trim()) {
        message = `Nothing matches "${escapeHtml(searchQuery.trim())}" here.`;
      } else {
        message = 'No items in this category.';
      }
      container.innerHTML = `<p class="empty-hint">${message}</p>`;
      return;
    }

    // Filtered results are a flat, serial-ordered grid: once the counter is
    // working by number, category headings only push the numbers out of
    // sequence and add scrolling. The category view returns the moment the
    // filters are cleared.
    if (isFiltering()) {
      const row = document.createElement('div');
      row.className = 'product-row';
      for (const item of [...items].sort(bySerial)) {
        row.appendChild(buildProductTile(item));
      }
      container.appendChild(row);
      return;
    }

    // Group items by category, preserving the name/meal_period ordering
    // already applied by menuRepository (category name, then item name).
    const byCategory = new Map();
    for (const item of items) {
      const key = item.category_id;
      if (!byCategory.has(key)) {
        byCategory.set(key, { name: item.category_name || 'Uncategorized', items: [] });
      }
      byCategory.get(key).items.push(item);
    }

    for (const { name, items: categoryItems } of byCategory.values()) {
      const section = document.createElement('div');
      section.className = 'category-section';
      section.innerHTML = `<h3>${escapeHtml(name)}</h3>`;
      const row = document.createElement('div');
      row.className = 'product-row';
      for (const item of categoryItems) {
        row.appendChild(buildProductTile(item));
      }
      section.appendChild(row);
      container.appendChild(section);
    }
  }

  function buildProductTile(item) {
    const isOut = stockOuts.has(item.id);
    // An item the owner has not priced yet. It stays ON the grid, with its
    // number and name: staff can see it exists and the owner is reminded it
    // still owes a price. It just cannot be sold.
    const isUnpriced = item.price == null;
    const tile = document.createElement('button');
    tile.className =
      'product-tile' +
      (isOut ? ' product-tile-out' : '') +
      (isUnpriced ? ' product-tile-unpriced' : '');
    const imageHtml = item.image_path
      ? `<img class="product-image" src="${Format.toFileUrl(item.image_path)}" alt="" />`
      : '<div class="product-image product-image-placeholder"></div>';
    tile.innerHTML = `<span class="product-serial">${item.serial_no ?? '—'}</span>
                       ${imageHtml}
                       <span class="product-name">${escapeHtml(item.name)}</span>
                       ${item.name_ta ? `<span class="product-name-ta">${escapeHtml(item.name_ta)}</span>` : ''}
                       <span class="product-price${isUnpriced ? ' product-price-unset' : ''}">${Format.formatMoney(item.price)}</span>
                       <input type="checkbox" class="product-stock-toggle"
                              title="Uncheck when the kitchen runs out"
                              ${isOut ? '' : 'checked'} />
                       ${isOut ? '<span class="product-out-badge">Out of stock</span>' : ''}
                       ${isUnpriced ? '<span class="product-unpriced-badge">Price not set</span>' : ''}`;
    // A failed image load (missing file, bad path, etc.) would otherwise be
    // invisible: the <img> has alt="", which Chromium renders as nothing at
    // all rather than a broken-image icon. Swap in the normal placeholder
    // instead so a failure is at least visible and diagnosable.
    const img = tile.querySelector('img.product-image');
    if (img) {
      img.addEventListener(
        'error',
        () => {
          console.warn('Failed to load menu item image:', item.image_path);
          const placeholder = document.createElement('div');
          placeholder.className = 'product-image product-image-placeholder';
          img.replaceWith(placeholder);
        },
        { once: true }
      );
    }
    // The toggle sits inside the tile, which is itself a button, so its click
    // must be stopped from bubbling — otherwise marking an item out of stock
    // would also add one to the cart. Deliberately a bare <input> rather than a
    // <label>-wrapped one: a label re-dispatches the click to the control it
    // wraps, which double-toggles as soon as the label's own click is stopped.
    //
    // The checkbox stays live on a greyed-out tile — that is the manual
    // re-enable path, and disabling it would strand the item until midnight.
    const toggle = tile.querySelector('.product-stock-toggle');
    toggle.addEventListener('click', (e) => e.stopPropagation());
    toggle.addEventListener('change', (e) => {
      e.stopPropagation();
      toggleStockOut(item, !e.target.checked);
    });

    tile.addEventListener('click', () => addToCart(item));
    return tile;
  }

  function addToCart(item) {
    // First, above order type and stock: an unpriced item is not something the
    // biller can clear from this screen, unlike a stock-out whose checkbox is
    // right there on the tile. Telling them "pick Dine-In first" would send
    // them down a path that ends back here.
    if (item.price == null) {
      setStatus(
        `${item.name} has no price set yet, so it can't be added to a bill. ` +
          `Ask the owner to set its price in the Menu tab.`,
        true
      );
      return;
    }

    if (stockOuts.has(item.id)) {
      setStatus(`${item.name} is out of stock. Tick its box to make it available again.`, true);
      return;
    }

    if (!orderType) {
      setStatus('Select Dine-In or Parcel before adding items.', true);
      return;
    }

    // A bill can only contain items from one meal period — once the first
    // item is in the cart, it locks in that meal period until cleared.
    const cartMealPeriod = cart.length > 0 ? cart[0].mealPeriod : null;
    if (cartMealPeriod && item.meal_period !== cartMealPeriod) {
      setStatus(
        `This order already has ${Format.capitalize(cartMealPeriod)} items. Clear the order before adding ${Format.capitalize(item.meal_period)} items — a bill can't mix meal periods.`,
        true
      );
      return;
    }

    const existing = cart.find((c) => c.menuItemId === item.id);
    if (existing) {
      existing.quantity += 1;
    } else {
      cart.push({
        menuItemId: item.id,
        name: item.name,
        price: item.price,
        quantity: 1,
        mealPeriod: item.meal_period,
      });
    }
    setStatus('');
    renderCart();
  }

  /**
   * Lets a quantity be typed instead of clicked up one at a time — reaching 20
   * used to mean twenty presses of "+".
   *
   * The line total is patched in place rather than calling renderCart(), which
   * would rebuild the row and throw away focus on every keystroke. An empty box
   * is tolerated while typing and only resolved on blur, so backspacing to
   * retype a number does not delete the line out from under the counter.
   */
  function wireQuantityInput(row, line) {
    const input = row.querySelector('.qty-value');

    input.addEventListener('input', () => {
      input.value = input.value.replace(/\D/g, '');
      if (input.value === '') return; // mid-edit; resolved on blur

      const quantity = parseInt(input.value, 10);
      if (!Number.isInteger(quantity) || quantity <= 0) return;

      line.quantity = quantity;
      row.querySelector('.cart-line-total').textContent = Format.formatMoney(
        line.price * quantity
      );
      updateTotal();
    });

    input.addEventListener('blur', () => {
      const quantity = parseInt(input.value, 10);
      if (!Number.isInteger(quantity) || quantity <= 0) {
        // Cleared or zeroed means "take it off", matching what the − button
        // already does when it reaches zero.
        removeFromCart(line.menuItemId);
        return;
      }
      input.value = String(quantity); // normalises "007" to "7"
    });

    // Enter commits and drops focus, so the counter can type and move on.
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') input.blur();
    });
  }

  function changeQuantity(menuItemId, delta) {
    const line = cart.find((c) => c.menuItemId === menuItemId);
    if (!line) return;
    line.quantity += delta;
    if (line.quantity <= 0) {
      cart = cart.filter((c) => c.menuItemId !== menuItemId);
    }
    renderCart();
  }

  function removeFromCart(menuItemId) {
    cart = cart.filter((c) => c.menuItemId !== menuItemId);
    renderCart();
  }

  function clearCart() {
    cart = [];
    paymentMethod = null;
    orderType = null;
    document.querySelectorAll('.payment-btn').forEach((btn) => btn.classList.remove('active'));
    applyOrderTypeUi();
    renderCart();
  }

  function renderCart() {
    const container = document.getElementById('cartItems');
    if (cart.length === 0) {
      container.innerHTML = '<p class="empty-hint">No items yet. Click a product to add it.</p>';
      updateTotal();
      return;
    }

    container.innerHTML = '';
    for (const line of cart) {
      const row = document.createElement('div');
      row.className = 'cart-row';
      const lineTotal = line.price * line.quantity;
      row.innerHTML = `
        <span class="cart-item-name">${escapeHtml(line.name)}</span>
        <span class="cart-qty-controls">
          <button class="qty-btn" data-action="dec">−</button>
          <input class="qty-value" type="text" inputmode="numeric" autocomplete="off"
                 maxlength="3" value="${line.quantity}" />
          <button class="qty-btn" data-action="inc">+</button>
        </span>
        <span class="cart-line-total">${Format.formatMoney(lineTotal)}</span>
        <button class="remove-btn" title="Remove">✕</button>
      `;
      row.querySelector('[data-action="inc"]').addEventListener('click', () =>
        changeQuantity(line.menuItemId, 1)
      );
      row.querySelector('[data-action="dec"]').addEventListener('click', () =>
        changeQuantity(line.menuItemId, -1)
      );
      row.querySelector('.remove-btn').addEventListener('click', () =>
        removeFromCart(line.menuItemId)
      );
      wireQuantityInput(row, line);
      container.appendChild(row);
    }
    updateTotal();
  }

  function updateTotal() {
    const total = cart.reduce((sum, l) => sum + l.price * l.quantity, 0);
    document.getElementById('cartTotal').textContent = Format.formatMoney(total);
  }

  /**
   * Saves the order, and prints it only if it is a parcel. A dine-in customer
   * eats at the table and rarely wants paper, so printing one by default just
   * wastes a roll — the bill is still saved in full and can be printed later
   * from History on request.
   */
  async function generateBill() {
    if (!orderType) {
      setStatus('Select Dine-In or Parcel before generating the bill.', true);
      return;
    }
    if (cart.length === 0) {
      setStatus('Add at least one item before generating a bill.', true);
      return;
    }
    if (!paymentMethod) {
      setStatus('Select a payment method (Cash or UPI) before generating the bill.', true);
      return;
    }

    const generateBtn = document.getElementById('printBillBtn');
    generateBtn.disabled = true;
    setStatus('Saving bill…');

    try {
      const items = cart.map((c) => ({ menuItemId: c.menuItemId, quantity: c.quantity }));
      const payload = { items, paymentMethod, orderType };

      if (orderType === 'parcel') {
        const result = await window.api.order.submitAndPrint(payload);
        if (result.printError) {
          setStatus(
            `Bill ${Format.formatBillNumber(result.bill_number)} saved. Print failed: ${result.printError}. You can reprint from History.`,
            true
          );
        } else {
          setStatus(`Bill ${Format.formatBillNumber(result.bill_number)} saved and printed.`);
        }
      } else {
        // order:create saves without ever reaching the printer.
        const result = await window.api.order.create(payload);
        setStatus(
          `Dine-in bill ${Format.formatBillNumber(result.bill_number)} saved. No printout — print it from History if the customer asks.`
        );
      }

      // Also resets the order type, so the next customer is a deliberate
      // Dine-In/Parcel choice rather than whatever the last one happened to be.
      clearCart();
      await refreshNextBillNumber();
      refreshCashBanner();
    } catch (err) {
      setStatus(`Could not save bill: ${err.message || err}`, true);
    } finally {
      generateBtn.disabled = false;
    }
  }

  function setStatus(msg, isError = false) {
    const el = document.getElementById('billStatus');
    el.textContent = msg;
    el.classList.toggle('error', isError);
  }

  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }

  // Wraps the private clearCart() so a Lock (role handoff) can wipe any
  // in-progress order — it shouldn't silently survive to the next user.
  function reset() {
    clearCart();
    setStatus('');
    dismissedCashBanners = new Set();
  }

  return { init, refreshMenu, reset, focusSearch };
})();
