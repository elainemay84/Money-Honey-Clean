import assert from 'node:assert/strict'
import test from 'node:test'
import { ACCOUNT_STORAGE_KEY, loadAccountData } from './accountStorage.js'
import { BILL_STORAGE_KEY } from './billData.js'
import { CATEGORY_STORAGE_KEY } from './categoryData.js'
import { DEBT_STORAGE_KEY } from './debtData.js'
import { BackupImportError, createBackupSnapshot, importBackup } from './backupData.js'
import { compareBackupFiles, diagnoseBackupRoundTrip, findAmountCombination } from './backupDiagnostics.js'

function memory(values = {}) {
  const data = new Map(Object.entries(values))
  return {
    data,
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: key => data.delete(key)
  }
}

const accounts = [
  { id: 1, name: 'Bills', type: 'Checking', openingBalance: 2.8, openingDate: '2026-11-13', isMain: true, archived: false },
  { id: 2, name: 'Savings', type: 'Savings', openingBalance: 150.25, openingDate: '2026-11-01', archived: false }
]
const transactions = [
  { id: 10, sequence: 10, accountId: 1, name: 'Paycheck', amount: 984.94, date: '2026-11-20', cleared: true, category: 'Paycheck', categoryType: 'income' },
  { id: 111, sequence: 111, accountId: 1, name: 'HiLine', amount: 1379.76, date: '2027-01-15', cleared: false, category: 'Other Income', linkedOccurrenceType: 'income', linkedOccurrenceId: 'income-1:2027-01-15', linkedIncomeOccurrenceId: 'income-1:2027-01-15' },
  { id: 170, sequence: 170, accountId: 1, name: 'Dave', amount: 600, date: '2026-11-25', cleared: true, category: '', categoryType: 'income' },
  { id: 197, sequence: 197, accountId: 1, name: 'Klover', amount: 500, date: '2026-11-26', cleared: true, category: 'Payday Loan' },
  { id: 33, sequence: 33, accountId: 1, name: 'Card payment', amount: -45.5, date: '2026-11-28', cleared: true, category: 'Debt Payments', linkedDebtId: 1, linkedDebtPaymentId: 'payment-1', transactionType: 'debt-payment' },
  { id: 40, sequence: 40, accountId: 1, name: 'Rent', amount: -900, date: '2026-12-01', cleared: false, category: 'Housing & Utilities', linkedOccurrenceType: 'bill', linkedOccurrenceId: 'bill-1:2026-12-01', linkedBillOccurrenceId: 'bill-1:2026-12-01' },
  { id: 41, sequence: 41, accountId: 2, name: 'Venmo', amount: 75.1, date: '2026-11-05', cleared: true, category: 'Other Income' }
]

function financialStorage() {
  return memory({
    [ACCOUNT_STORAGE_KEY]: JSON.stringify({ version: 1, accounts, transactions }),
    [BILL_STORAGE_KEY]: JSON.stringify({
      version: 1,
      bills: [{ id: 1, name: 'Rent', amount: 900, dueDate: '2026-12-01', frequency: 'monthly', accountId: 1, paymentHistory: [{ dueDate: '2026-12-01', transactionId: 40 }] }],
      incomes: [{ id: 1, name: 'HiLine', amount: 1379.76, frequency: 'monthly', accountId: 1, paymentHistory: [{ scheduledDate: '2027-01-15', transactionId: 111 }] }]
    }),
    [DEBT_STORAGE_KEY]: JSON.stringify({
      version: 1,
      debts: [{ id: 1, name: 'Card', startingBalance: 500, currentBalance: 454.5, paymentHistory: [
        { id: 'payment-1', transactionId: 33, date: '2026-11-28', amount: 45.5, principal: 45.5 },
        { id: 'payment-0', transactionId: 8, date: '2026-11-20', amount: 10, principal: 10, reversedAt: '2026-11-21T00:00:00.000Z' }
      ] }]
    }),
    [CATEGORY_STORAGE_KEY]: JSON.stringify({ version: 1, customCategories: [{ name: 'Payday Loan', type: 'income' }], builtInNames: { 'income:Commission': 'ATM' } })
  })
}

const exportText = storage => JSON.stringify(createBackupSnapshot(storage, new Date('2026-12-02T21:54:00.909Z')))

test('export, import, persist, and reload keep every transaction, sign, status, link, and balance exact', () => {
  const report = diagnoseBackupRoundTrip(exportText(financialStorage()))

  assert.deepEqual(report.differences, [])
  assert.deepEqual(report.result.transactions, transactions)
  assert.deepEqual(report.result.accounts.map(account => account.openingBalance), [2.8, 150.25])
  assert.deepEqual(report.result.balances, report.original.balances)
  assert.equal(report.result.balances[1].cleared, 204224)
  assert.equal(report.result.balances[1].available, 252200)
  assert.ok(report.result.transactions.filter(item => item.categoryType === 'income' || item.category === 'Payday Loan').every(item => item.amount > 0))
  assert.ok(report.result.transactions.filter(item => item.id === 33 || item.id === 40).every(item => item.amount < 0))
  assert.equal(report.result.transactions.find(item => item.id === 111).date, '2027-01-15')
  assert.deepEqual(report.income.result, report.income.original)
})

test('importing restores data that reloads unchanged, and reimporting the same backup is idempotent', () => {
  const text = exportText(financialStorage())
  const target = memory({ [ACCOUNT_STORAGE_KEY]: JSON.stringify({ version: 1, accounts: [{ id: 9, name: 'Old' }], transactions: [] }) })

  importBackup(text, target)
  assert.equal(target.getItem(ACCOUNT_STORAGE_KEY), financialStorage().getItem(ACCOUNT_STORAGE_KEY))
  const first = new Map(target.data)
  const reloaded = loadAccountData([], [], target)
  assert.deepEqual(reloaded, { accounts, transactions })
  assert.deepEqual(new Map(target.data), first)

  const reexported = exportText(target)
  importBackup(reexported, target)
  assert.deepEqual(new Map(target.data), first)
  assert.equal(loadAccountData([], [], target).transactions.length, transactions.length)
  assert.equal(exportText(target), reexported)
})

test('an older backup without versions, categoryType, income schedules, or assignees restores exactly', () => {
  const legacyTransactions = transactions.map(transaction => {
    const legacy = { ...transaction }
    delete legacy.categoryType
    delete legacy.sequence
    return legacy
  })
  const text = JSON.stringify({
    formatVersion: 1,
    data: {
      [ACCOUNT_STORAGE_KEY]: JSON.stringify({ accounts, transactions: legacyTransactions }),
      [BILL_STORAGE_KEY]: JSON.stringify({ version: 1, bills: [] }),
      [DEBT_STORAGE_KEY]: JSON.stringify({ version: 1, debts: [] })
    }
  })
  const report = diagnoseBackupRoundTrip(text)
  const target = memory()
  importBackup(text, target)

  assert.deepEqual(report.differences, [])
  assert.deepEqual(loadAccountData([], [], target).transactions, legacyTransactions)
  assert.deepEqual(report.result.balances, report.original.balances)
})

test('a backup that fails validation leaves existing financial data byte-for-byte unchanged', () => {
  const target = financialStorage()
  const before = new Map(target.data)
  const bad = exportText(financialStorage()).replace('"amount\\":984.94', '"amount\\":"984.94"')

  assert.notEqual(bad, exportText(financialStorage()))
  assert.throws(() => importBackup(bad, target), BackupImportError)
  assert.deepEqual(new Map(target.data), before)
})

test('the diagnostic is read-only and does not touch real storage', () => {
  const text = exportText(financialStorage())
  const real = globalThis.localStorage
  let touched = false
  globalThis.localStorage = { getItem() { touched = true }, setItem() { touched = true }, removeItem() { touched = true } }
  try {
    diagnoseBackupRoundTrip(text)
    compareBackupFiles(text, text)
  } finally {
    globalThis.localStorage = real
  }
  assert.equal(touched, false)
})

test('comparing backups reports missing, sign-flipped, duplicated, and reclassified income with the balance change', () => {
  const original = exportText(financialStorage())
  const changed = financialStorage()
  const data = JSON.parse(changed.getItem(ACCOUNT_STORAGE_KEY))
  data.transactions = data.transactions.filter(item => item.id !== 170)
  data.transactions.find(item => item.id === 197).amount = -500
  data.transactions.push({ ...data.transactions.find(item => item.id === 33), id: 300, sequence: 300 })
  changed.setItem(ACCOUNT_STORAGE_KEY, JSON.stringify(data))
  changed.setItem(CATEGORY_STORAGE_KEY, JSON.stringify({ version: 1, customCategories: [{ name: 'Other Income', type: 'expense' }] }))

  const report = compareBackupFiles(original, exportText(changed))
  const find = (type, id) => report.differences.find(item => item.type === type && (item.id === id || item.ids?.includes(id)))

  assert.equal(find('missing', 170).amount, 600)
  assert.deepEqual([find('sign-flipped', 197).expected, find('sign-flipped', 197).actual], [500, -500])
  assert.deepEqual(find('duplicated', 33).ids, [33, 300])
  assert.deepEqual(find('reclassified', 41).actual, { categoryType: 'expense', kind: 'refund' })
  assert.equal(report.differences.find(item => item.kind === 'balance' && item.id === 1 && item.field === 'cleared').delta, -1645.5)
})

test('amount search finds the exact money-in transactions behind a target total', () => {
  const found = findAmountCombination(transactions, 137976)
  assert.deepEqual(found.map(item => item.id), [111])
  assert.equal(findAmountCombination(transactions, 1), null)
})
