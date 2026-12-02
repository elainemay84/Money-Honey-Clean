import assert from 'node:assert/strict'
import test from 'node:test'
import { saveCategoryConfig } from './categoryData.js'
import {
  CATEGORY_MEMORY_STORAGE_KEY,
  loadCategoryMemory,
  rememberPayeeCategory,
  suggestRememberedCategory
} from './categoryMemoryData.js'

function createStorage() {
  const values = new Map()
  return {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value))
  }
}

test('payee category memory persists, matches case and spacing, and keeps flows separate', () => {
  const storage = createStorage()
  const config = saveCategoryConfig({ customCategories: [] }, storage)

  rememberPayeeCategory('Corner Store', 'expense', 'Groceries', 'expense', storage)
  rememberPayeeCategory('corner  store', 'income', 'Paycheck', 'income', storage)

  const reloaded = loadCategoryMemory(storage)
  assert.equal(reloaded.length, 2)
  assert.deepEqual(suggestRememberedCategory(' CORNER store ', 'expense', config, storage), {
    payeeKey: 'cornerstore', flow: 'expense', category: 'Groceries', categoryType: 'expense'
  })
  assert.deepEqual(suggestRememberedCategory('Corner Store', 'income', config, storage), {
    payeeKey: 'cornerstore', flow: 'income', category: 'Paycheck', categoryType: 'income'
  })
  assert.equal(suggestRememberedCategory('Corner Store', 'expense', config, storage).categoryType, 'expense')
  assert.equal(suggestRememberedCategory('Corner Store', 'expense', config, storage).category, 'Groceries')
  assert.equal(suggestRememberedCategory('Unknown flow payee', 'income', config, storage), null)
})

test('latest saved category replaces the prior association and deleted categories are never suggested', () => {
  const storage = createStorage()
  saveCategoryConfig({ customCategories: [{ name: 'Coffee', type: 'expense' }] }, storage)
  rememberPayeeCategory('Cafe', 'expense', 'Groceries', 'expense', storage)
  rememberPayeeCategory('Cafe', 'expense', 'Coffee', 'expense', storage)
  rememberPayeeCategory('Market', 'expense', 'Groceries', 'expense', storage)

  let config = saveCategoryConfig({ customCategories: [] }, storage)
  assert.equal(suggestRememberedCategory('Cafe', 'expense', config, storage), null)
  assert.equal(loadCategoryMemory(storage).find(item => item.payeeKey === 'cafe').category, 'Coffee')

  config = saveCategoryConfig({
    customCategories: [],
    disabledBuiltIns: ['expense:Groceries']
  }, storage)
  assert.equal(suggestRememberedCategory('Market', 'expense', config, storage), null)
})

test('unreadable memory and storage failures are explicit', () => {
  const storage = createStorage()
  storage.setItem(CATEGORY_MEMORY_STORAGE_KEY, '{bad json')
  assert.throws(() => loadCategoryMemory(storage), /could not be read/)

  assert.throws(() => rememberPayeeCategory('Cafe', 'expense', 'Groceries', 'expense', {
    getItem: () => null,
    setItem: () => { throw new DOMException('Full', 'QuotaExceededError') }
  }), /storage may be full or unavailable.*not saved/)
})
