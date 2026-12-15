// Menu Management screen logic.
const MenuScreen = (() => {
  const MEAL_PERIODS = ['breakfast', 'lunch', 'dinner'];

  let editingItemId = null; // null = "add" mode
  let editingSerialNo = null; // the number the edited row held when the modal opened
  let currentImagePath = null; // image_path for the item currently being added/edited
  let activeCategories = []; // cache used to populate the item modal's category select
  // True while the Tamil Name box holds an automatic suggestion. Typing in it
  // makes it false, so a hand-corrected Tamil name is never overwritten as
  // the English name is edited further.
  let tamilIsAuto = true;
  let tamilSuggestTimer = null;
  let tamilSuggestSeq = 0; // drops replies that arrive after a newer request

  function init() {
    document.getElementById('addMenuItemBtn').addEventListener('click', openAddModal);
    document.getElementById('menuItemSaveBtn').addEventListener('click', save);
    document.getElementById('menuItemImageBtn').addEventListener('click', pickImage);
    document.getElementById('menuItemName').addEventListener('input', scheduleTamilSuggestion);
    document.getElementById('menuItemNameTa').addEventListener('input', () => {
      tamilIsAuto = false;
      setTamilHint('Typed by hand. This will be kept as it is.');
    });
    document.getElementById('menuItemSuggestTaBtn').addEventListener('click', () => {
      // An explicit request: replace even a hand-typed name.
      tamilIsAuto = true;
      suggestTamil();
    });
    document.getElementById('manageCategoriesBtn').addEventListener('click', openCategoriesModal);
    document.getElementById('filterShowInactiveItems').addEventListener('change', refresh);

    // Cancel (top-right) and Close (bottom) both go through requestClose, so
    // they behave identically to Escape and a click outside.
    for (const [btnId, modalId] of [
      ['menuItemTopCancelBtn', 'menuItemModal'],
      ['menuItemCloseBtn', 'menuItemModal'],
      ['priceHistoryTopCancelBtn', 'priceHistoryModal'],
      ['priceHistoryCloseBtn', 'priceHistoryModal'],
      ['categoriesTopCancelBtn', 'categoriesModal'],
      ['categoriesCloseBtn', 'categoriesModal'],
    ]) {
      document.getElementById(btnId).addEventListener('click', () => Modal.requestClose(modalId));
    }

    // Only the item form holds unsaved work worth warning about. The image
    // path is included because picking an image is a real edit that lives in
    // a module variable rather than a form field. Manage Categories and
    // Price History register nothing, so they always close instantly.
    Modal.register('menuItemModal', {
      getState: () => ({
        serialNo: document.getElementById('menuItemSerial').value,
        name: document.getElementById('menuItemName').value,
        nameTa: document.getElementById('menuItemNameTa').value,
        price: document.getElementById('menuItemPrice').value,
        categoryId: document.getElementById('menuItemCategory').value,
        imagePath: currentImagePath,
      }),
    });
    for (const period of MEAL_PERIODS) {
      document
        .getElementById(`add${Format.capitalize(period)}CategoryBtn`)
        .addEventListener('click', () => addCategory(period));
    }
  }

  async function refresh() {
    const showInactive = document.getElementById('filterShowInactiveItems').checked;
    const allItems = await window.api.menu.listAll();
    // Sorted by serial rather than the repository's category ordering: the
    // number column is the one the owner cross-checks against the printed
    // menu card, so it has to read in sequence. Unnumbered items sort last.
    const items = (showInactive ? allItems : allItems.filter((i) => i.is_active))
      .slice()
      .sort((a, b) => {
        if (a.serial_no == null) return b.serial_no == null ? 0 : 1;
        if (b.serial_no == null) return -1;
        return a.serial_no - b.serial_no;
      });
    const tbody = document.getElementById('menuTableBody');
    tbody.innerHTML = '';

    if (items.length === 0) {
      // Distinguish a genuinely empty menu from one whose items are all
      // inactive and therefore filtered out of view.
      const message = allItems.length > 0
        ? 'All menu items are currently inactive. Tick "Show inactive items" to see and reactivate them.'
        : 'No menu items yet.';
      tbody.innerHTML = `<tr><td colspan="8" class="empty-hint">${message}</td></tr>`;
      return;
    }

    for (const item of items) {
      const tr = document.createElement('tr');
      // Dimmed so inactive rows are obvious at a glance when the filter is on.
      if (!item.is_active) tr.className = 'menu-row-inactive';
      const thumbHtml = item.image_path
        ? `<img class="table-thumb" src="${Format.toFileUrl(item.image_path)}" alt="" />`
        : '<div class="table-thumb table-thumb-placeholder"></div>';
      tr.innerHTML = `
        <td>${thumbHtml}</td>
        <td>${item.serial_no ?? ''}</td>
        <td>${escapeHtml(item.name)}${
          item.name_ta
            ? `<span class="menu-name-ta" lang="ta">${escapeHtml(item.name_ta)}</span>`
            : '<span class="menu-name-ta menu-name-ta-missing">No Tamil name</span>'
        }</td>
        <td>${item.meal_period ? Format.capitalize(item.meal_period) : ''}</td>
        <td>${escapeHtml(item.category_name || '')}</td>
        <td class="${item.price == null ? 'menu-price-unset' : ''}">${Format.formatMoney(item.price)}</td>
        <td>${item.is_active ? 'Active' : 'Inactive'}</td>
        <td class="table-actions"></td>
      `;
      const actionsCell = tr.querySelector('.table-actions');

      // See billing.js's buildProductTile for why this is needed: a failed
      // image load is otherwise invisible (alt="" + Chromium == nothing
      // rendered, not a broken-image icon).
      const thumbImg = tr.querySelector('img.table-thumb');
      if (thumbImg) {
        thumbImg.addEventListener(
          'error',
          () => {
            console.warn('Failed to load menu item image:', item.image_path);
            const placeholder = document.createElement('div');
            placeholder.className = 'table-thumb table-thumb-placeholder';
            thumbImg.replaceWith(placeholder);
          },
          { once: true }
        );
      }

      const historyBtn = document.createElement('button');
      historyBtn.className = 'btn btn-secondary btn-sm';
      historyBtn.textContent = 'Price History';
      historyBtn.addEventListener('click', () => openPriceHistory(item));
      actionsCell.appendChild(historyBtn);

      const editBtn = document.createElement('button');
      editBtn.className = 'btn btn-secondary btn-sm';
      editBtn.textContent = 'Edit';
      editBtn.addEventListener('click', () => openEditModal(item));
      actionsCell.appendChild(editBtn);

      // One toggle rather than a "Delete" button: deactivating is all the old
      // Delete ever did (it set is_active = 0), and an inactive item
      // previously had no control at all, so it could never be brought back.
      const toggleBtn = document.createElement('button');
      toggleBtn.className = item.is_active ? 'btn btn-danger btn-sm' : 'btn btn-primary btn-sm';
      toggleBtn.textContent = item.is_active ? 'Mark Inactive' : 'Mark Active';
      toggleBtn.addEventListener('click', () => setItemActive(item, !item.is_active));
      actionsCell.appendChild(toggleBtn);

      tbody.appendChild(tr);
    }
  }

  async function loadCategoryOptions(selectedCategoryId) {
    activeCategories = await window.api.category.list();
    const select = document.getElementById('menuItemCategory');
    select.innerHTML = '';

    if (activeCategories.length === 0) {
      select.innerHTML = '<option value="">No categories yet — add one first</option>';
      return;
    }

    for (const period of MEAL_PERIODS) {
      const inPeriod = activeCategories.filter((c) => c.meal_period === period);
      if (inPeriod.length === 0) continue;
      const group = document.createElement('optgroup');
      group.label = Format.capitalize(period);
      for (const cat of inPeriod) {
        const opt = document.createElement('option');
        opt.value = cat.id;
        opt.textContent = cat.name;
        if (cat.id === selectedCategoryId) opt.selected = true;
        group.appendChild(opt);
      }
      select.appendChild(group);
    }
  }

  async function openAddModal() {
    editingItemId = null;
    editingSerialNo = null;
    currentImagePath = null;
    document.getElementById('menuItemModalTitle').textContent = 'Add Menu Item';
    document.getElementById('menuItemName').value = '';
    document.getElementById('menuItemNameTa').value = '';
    tamilIsAuto = true;
    setTamilHint('Filled in automatically as you type the name.');
    document.getElementById('menuItemPrice').value = '';
    document.getElementById('menuItemError').textContent = '';
    // A suggestion, not a reservation — the owner is free to type over it,
    // and two modals open at once can be offered the same number. The insert
    // is what actually settles it.
    try {
      document.getElementById('menuItemSerial').value = await window.api.menu.nextSerialNo();
    } catch {
      document.getElementById('menuItemSerial').value = '';
    }
    await loadCategoryOptions(null);
    updateImagePreview();
    showModal();
  }

  async function openEditModal(item) {
    editingItemId = item.id;
    editingSerialNo = item.serial_no ?? null;
    currentImagePath = item.image_path || null;
    document.getElementById('menuItemModalTitle').textContent = 'Edit Menu Item';
    document.getElementById('menuItemSerial').value = item.serial_no ?? '';
    document.getElementById('menuItemName').value = item.name;
    document.getElementById('menuItemNameTa').value = item.name_ta || '';
    if (item.name_ta) {
      tamilIsAuto = false;
      setTamilHint('Press Suggest to fill it in again from the English name.');
    } else {
      // No Tamil name yet: offer one straight away. Awaited before the modal
      // opens, so the unsaved-changes snapshot already includes it and
      // closing without touching anything does not ask "discard changes?".
      tamilIsAuto = true;
      await suggestTamil();
    }
    // Empty, not "0.00": fromPaise returns '' for a null price, so the owner
    // sees a blank box meaning "not decided yet" rather than a figure they
    // never typed and would have to clear before they could save.
    document.getElementById('menuItemPrice').value = Format.fromPaise(item.price);
    document.getElementById('menuItemError').textContent = '';
    await loadCategoryOptions(item.category_id);
    updateImagePreview();
    showModal();
  }

  function setTamilHint(text, warn = false) {
    const hint = document.getElementById('menuItemNameTaHint');
    hint.textContent = text;
    hint.classList.toggle('field-hint-warn', warn);
  }

  /** Waits for a pause in typing, so the suggestion isn't fetched on every keystroke. */
  function scheduleTamilSuggestion() {
    if (!tamilIsAuto) return;
    clearTimeout(tamilSuggestTimer);
    tamilSuggestTimer = setTimeout(suggestTamil, 250);
  }

  /**
   * Fills the Tamil Name box from the English name. See
   * src/main/tamil/tamilSuggester.js for how the suggestion is made. It works
   * offline. Words it had to spell out by sound are named in the hint, because
   * those are the ones most likely to need correcting.
   */
  async function suggestTamil() {
    clearTimeout(tamilSuggestTimer);
    tamilSuggestTimer = null;
    const seq = ++tamilSuggestSeq;
    const name = document.getElementById('menuItemName').value.trim();
    const input = document.getElementById('menuItemNameTa');

    if (!name) {
      if (tamilIsAuto) {
        input.value = '';
        setTamilHint('Filled in automatically as you type the name.');
      }
      return;
    }

    let result;
    try {
      result = await window.api.menu.suggestTamil({ name });
    } catch (err) {
      if (seq === tamilSuggestSeq) {
        setTamilHint('Could not suggest a Tamil name. Type it in, or leave it empty.', true);
      }
      return;
    }
    // A newer request has been sent, or the owner started typing Tamil.
    if (seq !== tamilSuggestSeq || !tamilIsAuto) return;

    input.value = result.nameTa;
    if (result.source === 'menu') {
      setTamilHint('Same Tamil name as this dish already on the menu.');
    } else if (result.guessed.length > 0) {
      const words = result.guessed.map((w) => `"${w}"`).join(', ');
      setTamilHint(`Suggested. Check the spelling of ${words}: written out by sound.`, true);
    } else {
      setTamilHint('Suggested automatically. Check it before saving.');
    }
  }

  function updateImagePreview() {
    const img = document.getElementById('menuItemImagePreview');
    if (currentImagePath) {
      img.src = Format.toFileUrl(currentImagePath);
      img.classList.remove('hidden');
    } else {
      img.src = '';
      img.classList.add('hidden');
    }
  }

  async function pickImage() {
    const result = await window.api.menu.pickImage();
    if (result.canceled) return;
    currentImagePath = result.imagePath;
    updateImagePreview();
  }

  function showModal() {
    Modal.open('menuItemModal');
  }

  function closeModal() {
    Modal.close('menuItemModal'); // post-save close — no unsaved-changes prompt
  }

  /**
   * The wording shown before two items trade numbers. Names both, and says
   * what each one becomes — a bare "Swap?" leaves the owner guessing which
   * direction it goes.
   */
  function swapConfirmMessage(editedName, editedSerial, holder, targetSerial) {
    // Inactive matters: the item is hidden behind "Show inactive items" in
    // this screen, so otherwise the owner is told a number moved to something
    // they cannot see.
    const where = holder.is_active
      ? ''
      : ' (an inactive item — tick "Show inactive items" to see it)';
    return (
      `Serial number ${targetSerial} is already used by "${holder.name}"${where}.\n\n` +
      `Swap the two numbers?\n` +
      `"${editedName}" becomes ${targetSerial}\n` +
      `"${holder.name}" becomes ${editedSerial}`
    );
  }

  async function save() {
    // A suggestion still waiting on the typing pause would otherwise be lost,
    // or land after the save has gone through.
    if (tamilIsAuto && tamilSuggestTimer) await suggestTamil();
    const name = document.getElementById('menuItemName').value.trim();
    const nameTa = document.getElementById('menuItemNameTa').value.trim();
    const categoryIdStr = document.getElementById('menuItemCategory').value;
    // An empty box is a deliberate, storable answer -- "not priced yet" -- not
    // a slip. Anything actually typed still has to be a positive number, so a
    // mistyped "abc" is caught below rather than becoming an unpriced item.
    const priceStr = document.getElementById('menuItemPrice').value.trim();
    const serialStr = document.getElementById('menuItemSerial').value.trim();
    const errorEl = document.getElementById('menuItemError');

    const price = priceStr === '' ? null : Format.toPaise(priceStr);
    const categoryId = parseInt(categoryIdStr, 10);
    const serialNo = parseInt(serialStr, 10);

    if (!name) {
      errorEl.textContent = 'Name is required.';
      return;
    }
    // Checked here as well as in the repository so an obvious slip is caught
    // without a round trip, and without the "Error invoking remote method"
    // prefix Electron wraps thrown errors in.
    if (!/^\d+$/.test(serialStr) || !Number.isInteger(serialNo) || serialNo <= 0) {
      errorEl.textContent = 'Serial number must be a whole number above 0.';
      return;
    }
    if (serialNo > 9999) {
      errorEl.textContent =
        `${serialNo} looks like a typo. Serial numbers are meant to be short enough to type at the counter.`;
      return;
    }
    if (price !== null && (Number.isNaN(price) || price <= 0)) {
      errorEl.textContent =
        'Price must be a positive number, or left empty if it is not decided yet.';
      return;
    }
    if (!Number.isInteger(categoryId)) {
      errorEl.textContent = 'Choose a category (add one first if the list is empty).';
      return;
    }

    // Ask who holds this number BEFORE saving, so a clash can be offered as a
    // swap rather than reported as a refusal. It has to be a separate call:
    // Electron stringifies thrown errors across ipcMain.handle, so a conflict
    // raised by the save itself could not carry the other item's id back here
    // for the dialog to name.
    let swapWith;
    if (editingItemId && serialNo !== editingSerialNo) {
      const holder = await window.api.menu.findBySerial({
        serialNo,
        excludeId: editingItemId,
      });
      if (holder) {
        // A swap is an exchange; an unnumbered row has nothing to give, and
        // going ahead would leave the other item silently unnumbered.
        if (editingSerialNo == null) {
          errorEl.textContent =
            `Serial number ${serialNo} is already used by "${holder.name}". ` +
            `"${name}" has no number of its own to trade for it — give this item a ` +
            `free number first.`;
          return;
        }
        const agreed = await Modal.confirm(
          swapConfirmMessage(name, editingSerialNo, holder, serialNo)
        );
        // Declined: leave the modal open on the number they typed, so they can
        // pick another without retyping everything else.
        if (!agreed) return;
        swapWith = holder.id;
      }
    }

    try {
      if (editingItemId) {
        await window.api.menu.update({
          id: editingItemId,
          name,
          nameTa,
          price,
          categoryId,
          imagePath: currentImagePath,
          serialNo,
          swapWith,
        });
      } else {
        await window.api.menu.add({
          name,
          nameTa,
          price,
          categoryId,
          imagePath: currentImagePath,
          serialNo,
        });
      }
      closeModal();
      await refresh();
      await Billing.refreshMenu();
    } catch (err) {
      errorEl.textContent = err.message || String(err);
    }
  }

  /**
   * Shows/hides an item on the New Order screen. Only deactivating asks for
   * confirmation — reactivating is harmless and instantly reversible.
   */
  async function setItemActive(item, makeActive) {
    if (
      !makeActive &&
      !(await Modal.confirm(
        `Mark "${item.name}" as inactive? It will be hidden from the New Order screen, but kept here and can be made active again at any time.`
      ))
    ) {
      return;
    }

    await window.api.menu.setActive({ id: item.id, isActive: makeActive });
    await refresh();
    await Billing.refreshMenu();
  }

  async function openPriceHistory(item) {
    document.getElementById('priceHistoryTitle').textContent = `Price History — ${item.name}`;
    const history = await window.api.menu.getPriceHistory({ id: item.id });
    const tbody = document.getElementById('priceHistoryTableBody');
    tbody.innerHTML = history
      .map(
        (row) => `<tr><td>${Format.formatMoney(row.price)}</td><td>${Format.formatDateTime(row.changed_at)}</td></tr>`
      )
      .join('');
    Modal.open('priceHistoryModal');
  }

  // ---------- Manage Categories ----------

  async function openCategoriesModal() {
    document.getElementById('categoriesError').textContent = '';
    await refreshCategoryLists();
    Modal.open('categoriesModal');
  }

  async function refreshCategoryLists() {
    const categories = await window.api.category.listAll();
    for (const period of MEAL_PERIODS) {
      renderCategoryList(period, categories.filter((c) => c.meal_period === period));
    }
  }

  function renderCategoryList(mealPeriod, categories) {
    const list = document.getElementById(`${mealPeriod}CategoryList`);
    list.innerHTML = '';

    const active = categories.filter((c) => c.is_active);
    if (active.length === 0) {
      list.innerHTML = '<li class="empty-hint">No categories yet.</li>';
      return;
    }

    for (const cat of active) {
      const li = document.createElement('li');
      li.className = 'category-manage-item';
      li.innerHTML = `<span>${escapeHtml(cat.name)}</span>`;

      const renameBtn = document.createElement('button');
      renameBtn.className = 'btn btn-secondary btn-sm';
      renameBtn.textContent = 'Rename';
      renameBtn.addEventListener('click', () => startRenameCategory(cat, li));
      li.appendChild(renameBtn);

      const delBtn = document.createElement('button');
      delBtn.className = 'btn btn-danger btn-sm';
      delBtn.textContent = 'Remove';
      delBtn.addEventListener('click', () => deleteCategory(cat));
      li.appendChild(delBtn);

      list.appendChild(li);
    }
  }

  async function addCategory(mealPeriod) {
    const input = document.getElementById(`new${Format.capitalize(mealPeriod)}CategoryName`);
    const name = input.value.trim();
    const errorEl = document.getElementById('categoriesError');
    errorEl.textContent = '';

    if (!name) {
      errorEl.textContent = 'Enter a category name first.';
      return;
    }

    try {
      await window.api.category.add({ name, mealPeriod });
      input.value = '';
      await refreshCategoryLists();
    } catch (err) {
      errorEl.textContent = err.message || String(err);
    }
  }

  /**
   * Swaps a category row into an inline editor. Electron does not implement
   * window.prompt() — it silently returns without ever showing a dialog —
   * so renaming is done with a real input in the row itself. That also
   * avoids stacking a second .modal over the Manage Categories one, which
   * would double up the dark backdrop.
   */
  function startRenameCategory(cat, li) {
    const nameSpan = li.querySelector('span');
    const existingButtons = [...li.querySelectorAll('button')];
    existingButtons.forEach((btn) => btn.classList.add('hidden'));

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'category-rename-input';
    input.value = cat.name;
    nameSpan.replaceWith(input);

    const saveBtn = document.createElement('button');
    saveBtn.className = 'btn btn-primary btn-sm';
    saveBtn.textContent = 'Save';

    const cancelBtn = document.createElement('button');
    cancelBtn.className = 'btn btn-secondary btn-sm';
    cancelBtn.textContent = 'Cancel';

    li.append(saveBtn, cancelBtn);
    input.focus();
    input.select();

    const commit = () => commitRenameCategory(cat, input.value);
    saveBtn.addEventListener('click', commit);
    cancelBtn.addEventListener('click', refreshCategoryLists); // re-render discards the editor
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') commit();
      // Escape is handled here rather than bubbling to Modal's global
      // handler, which would otherwise close the whole popup mid-rename.
      if (e.key === 'Escape') {
        e.stopPropagation();
        refreshCategoryLists();
      }
    });
  }

  async function commitRenameCategory(cat, rawName) {
    const trimmed = rawName.trim();
    const errorEl = document.getElementById('categoriesError');
    errorEl.textContent = '';

    if (!trimmed) {
      errorEl.textContent = 'Category name cannot be empty.';
      return;
    }
    if (trimmed === cat.name) {
      await refreshCategoryLists(); // nothing changed — just drop the editor
      return;
    }

    try {
      await window.api.category.update({ id: cat.id, name: trimmed, mealPeriod: cat.meal_period });
      await refreshCategoryLists();
      await Billing.refreshMenu();
      await refresh();
    } catch (err) {
      errorEl.textContent = err.message || String(err);
      await refreshCategoryLists();
    }
  }

  async function deleteCategory(cat) {
    if (!(await Modal.confirm(`Remove category "${cat.name}"?`))) return;
    const errorEl = document.getElementById('categoriesError');
    try {
      await window.api.category.delete({ id: cat.id });
      await refreshCategoryLists();
    } catch (err) {
      errorEl.textContent = err.message || String(err);
    }
  }

  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }

  return { init, refresh };
})();
