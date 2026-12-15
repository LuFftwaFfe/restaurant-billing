const { getDb } = require('./database');

// Fixed, non-editable top-level grouping — not stored as its own table since
// it rarely changes; categories simply carry one of these values.
const MEAL_PERIODS = ['breakfast', 'lunch', 'dinner'];

function listActive(mealPeriod) {
  const db = getDb();
  if (mealPeriod) {
    validateMealPeriod(mealPeriod);
    return db
      .prepare(
        'SELECT id, name, meal_period FROM categories WHERE is_active = 1 AND meal_period = ? ORDER BY name'
      )
      .all(mealPeriod);
  }
  return db
    .prepare(
      'SELECT id, name, meal_period FROM categories WHERE is_active = 1 ORDER BY meal_period, name'
    )
    .all();
}

function listAll() {
  const db = getDb();
  return db
    .prepare(
      'SELECT id, name, meal_period, is_active FROM categories ORDER BY meal_period, name'
    )
    .all();
}

function add({ name, mealPeriod }) {
  validate({ name, mealPeriod });
  const db = getDb();
  const result = db
    .prepare('INSERT INTO categories (name, meal_period) VALUES (?, ?)')
    .run(name.trim(), mealPeriod);
  return getById(result.lastInsertRowid);
}

function update({ id, name, mealPeriod }) {
  validate({ name, mealPeriod });
  const db = getDb();
  db.prepare('UPDATE categories SET name = ?, meal_period = ? WHERE id = ?').run(
    name.trim(),
    mealPeriod,
    id
  );
  return getById(id);
}

/**
 * Soft-deletes a category. Refuses if any active menu item still uses it,
 * so items never silently lose their category — the manager must reassign
 * or remove those items first.
 */
function remove(id) {
  const db = getDb();
  const { c: activeItemCount } = db
    .prepare(
      'SELECT COUNT(*) AS c FROM menu_items WHERE category_id = ? AND is_active = 1'
    )
    .get(id);
  if (activeItemCount > 0) {
    throw new Error(
      `Cannot remove this category — ${activeItemCount} active menu item(s) still use it.`
    );
  }
  db.prepare('UPDATE categories SET is_active = 0 WHERE id = ?').run(id);
  return { success: true };
}

function getById(id) {
  const db = getDb();
  return db.prepare('SELECT * FROM categories WHERE id = ?').get(id);
}

function validateMealPeriod(mealPeriod) {
  if (!MEAL_PERIODS.includes(mealPeriod)) {
    const options = MEAL_PERIODS.map((p) => `"${p}"`).join(', ');
    throw new Error(`Meal period must be one of: ${options}.`);
  }
}

function validate({ name, mealPeriod }) {
  if (!name || !name.trim()) {
    throw new Error('Category name is required.');
  }
  validateMealPeriod(mealPeriod);
}

module.exports = { listActive, listAll, add, update, remove, getById, MEAL_PERIODS };
