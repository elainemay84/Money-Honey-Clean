import { getCategories, isActiveCategory } from './categoryData.js'
import { payeeMatchKey } from './payeeData.js'

export const CATEGORY_MEMORY_STORAGE_KEY = 'money-honey-category-memory'
export const CATEGORY_MEMORY_VERSION = 1

export function loadCategoryMemory(storage = localStorage) {
  const saved = storage.getItem(CATEGORY_MEMORY_STORAGE_KEY)
  if (saved === null) return []

  let data
  try {
    data = JSON.parse(saved)
  } catch (error) {
    throw new Error('Saved Money Honey payee categories could not be read.', { cause: error })
  }
  if (!data || data.version !== CATEGORY_MEMORY_VERSION || !Array.isArray(data.associations)
    || data.associations.some(association =>
      !association
      || typeof association.payeeKey !== 'string'
      || !payeeMatchKey(association.payeeKey)
      || !['expense', 'income'].includes(association.flow)
      || typeof association.category !== 'string'
      || !association.category.trim()
      || !['expense', 'income'].includes(association.categoryType)
    )) {
    throw new Error('Saved Money Honey payee categories are invalid.')
  }
  return data.associations.map(association => ({
    payeeKey: payeeMatchKey(association.payeeKey),
    flow: association.flow,
    category: association.category,
    categoryType: association.categoryType
  }))
}

export function saveCategoryMemory(associations, storage = localStorage) {
  if (!Array.isArray(associations)) throw new Error('Payee category memory is invalid.')
  const normalized = associations.map(association => ({
    payeeKey: payeeMatchKey(association?.payeeKey),
    flow: association?.flow,
    category: association?.category,
    categoryType: association?.categoryType
  }))
  if (normalized.some(association =>
    !association.payeeKey
    || !['expense', 'income'].includes(association.flow)
    || typeof association.category !== 'string'
    || !association.category.trim()
    || !['expense', 'income'].includes(association.categoryType)
  )) {
    throw new Error('Payee category memory is invalid.')
  }
  try {
    storage.setItem(CATEGORY_MEMORY_STORAGE_KEY, JSON.stringify({
      version: CATEGORY_MEMORY_VERSION,
      associations: normalized
    }))
  } catch (error) {
    throw new Error('Could not save payee categories. Device storage may be full or unavailable. Your changes were not saved.', { cause: error })
  }
  return normalized
}

export function rememberPayeeCategory(payee, flow, category, categoryType, storage = localStorage) {
  const payeeKey = payeeMatchKey(payee)
  if (!payeeKey || typeof category !== 'string' || !category.trim()) return loadCategoryMemory(storage)
  const associations = loadCategoryMemory(storage).filter(item =>
    item.payeeKey !== payeeKey || item.flow !== flow
  )
  associations.push({ payeeKey, flow, category, categoryType })
  return saveCategoryMemory(associations, storage)
}

export function suggestRememberedCategory(payee, flow, config, storage = localStorage) {
  const payeeKey = payeeMatchKey(payee)
  if (!payeeKey || !['expense', 'income'].includes(flow)) return null
  const suggestion = loadCategoryMemory(storage).findLast(item =>
    item.payeeKey === payeeKey && item.flow === flow
  )
  if (!suggestion || !isActiveCategory(suggestion.category, suggestion.categoryType, config)) return null
  if (flow === 'expense' && suggestion.categoryType !== 'expense') return null
  if (flow === 'income' && suggestion.categoryType === 'expense' && suggestion.category === 'Debt Payments') return null
  const available = flow === 'income'
    ? [
      ...getCategories(config.customCategories, 'income', config.builtInNames, config.disabledBuiltIns),
      ...getCategories(config.customCategories, 'expense', config.builtInNames, config.disabledBuiltIns).filter(name => name !== 'Debt Payments')
    ]
    : getCategories(config.customCategories, 'expense', config.builtInNames, config.disabledBuiltIns)
  return available.includes(suggestion.category) ? suggestion : null
}
