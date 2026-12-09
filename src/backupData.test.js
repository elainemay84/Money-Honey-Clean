import assert from 'node:assert/strict'
import test from 'node:test'
import { ACCOUNT_STORAGE_KEY, createOccurrenceTransaction, loadAccountData, loadSavedAccountData, saveAccountData, setOccurrenceTransactionCleared } from './accountStorage.js'
import { BILL_STORAGE_KEY, PAY_SCHEDULE_STORAGE_KEY, deleteBillOccurrence, endBillSchedule, getBillOccurrencesInRange, getIncomeOccurrencesInRange, getIncomeSummary, loadIncomeSchedules, saveBillData, saveIncomeSchedules, savePaySchedule } from './billData.js'
import { BUDGET_MODE_STORAGE_KEY, BUDGET_SETTINGS_STORAGE_KEY, BUDGET_STORAGE_KEY, MANUAL_BUDGET_STORAGE_KEY, SMART_BUDGET_STORAGE_KEY, SMART_DISMISSED_STORAGE_KEY, saveBudgets } from './budgetData.js'
import { CATEGORY_STORAGE_KEY, getCategories, getHistoricalCategories, getReportingTransactions, loadCategoryConfig, saveCategories, saveCategoryConfig } from './categoryData.js'
import {
  DEBT_STORAGE_KEY, addDebtAssignee, deleteDebtAssignee, loadDebtData,
  loadDebts, renameDebtAssignee, saveDebts, createDebtPayment, getDebtForecastBills, getDebtScheduleStatus, synchronizeDebtBills
} from './debtData.js'
import { APPEARANCE_SIZE_STORAGE_KEY } from './appearanceData.js'
import { PAYEE_STORAGE_KEY, loadPayees, savePayees } from './payeeData.js'
import { CATEGORY_MEMORY_STORAGE_KEY, loadCategoryMemory, rememberPayeeCategory } from './categoryMemoryData.js'
import { PAYOFF_PLAN_STORAGE_KEY } from './payoffPlannerData.js'
import { getIncomeVsExpenses } from './reportData.js'
import {
  BACKUP_STORAGE_KEYS,
  BACKUP_CATEGORIES,
  BackupImportError,
  createBackupSnapshot,
  downloadSafetyBackup,
  getBackupFilename,
  getDataFingerprint,
  getSafetyBackupFilename,
  importBackup,
  parseBackup,
  restoreBackup
} from './backupData.js'
import { isSensitiveKey, TRANSACTION_SORT_STORAGE_KEY } from './backupSanitize.js'
import { CUSTOM_THEME_STORAGE_KEY, THEME_STORAGE_KEY } from './themeData.js'

const PERSISTENT_STORAGE_KEY_CONTRACT = [
  ACCOUNT_STORAGE_KEY,
  BILL_STORAGE_KEY,
  PAY_SCHEDULE_STORAGE_KEY,
  DEBT_STORAGE_KEY,
  PAYOFF_PLAN_STORAGE_KEY,
  BUDGET_STORAGE_KEY,
  MANUAL_BUDGET_STORAGE_KEY,
  SMART_BUDGET_STORAGE_KEY,
  SMART_DISMISSED_STORAGE_KEY,
  BUDGET_MODE_STORAGE_KEY,
  BUDGET_SETTINGS_STORAGE_KEY,
  CATEGORY_STORAGE_KEY,
  PAYEE_STORAGE_KEY,
  CATEGORY_MEMORY_STORAGE_KEY,
  THEME_STORAGE_KEY,
  CUSTOM_THEME_STORAGE_KEY,
  APPEARANCE_SIZE_STORAGE_KEY,
  TRANSACTION_SORT_STORAGE_KEY
]

function withStorage(values = {}) {
  const data = new Map(Object.entries(values))
  const storage = {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: key => data.delete(key)
  }
  return { storage, values: data }
}

test('backup includes every supported storage key and excludes credentials', () => {
  const { storage } = withStorage(Object.fromEntries(
    BACKUP_STORAGE_KEYS.map(key => [key, `${key}-value`])
  ))
  storage.setItem('money-honey-pin', '1234')
  storage.setItem('money-honey-auth-token', 'secret')

  const snapshot = createBackupSnapshot(storage, new Date('2026-11-12T21:00:00.000Z'))

  assert.equal(snapshot.formatVersion, 1)
  assert.equal(snapshot.exportedAt, '2026-11-12T21:00:00.000Z')
  assert.deepEqual(snapshot.storageKeys, BACKUP_STORAGE_KEYS)
  for (const key of BACKUP_STORAGE_KEYS) {
    assert.equal(snapshot.data[key], `${key}-value`)
  }
  assert.equal(Object.hasOwn(snapshot.data, 'money-honey-pin'), false)
  assert.equal(Object.hasOwn(snapshot.data, 'money-honey-auth-token'), false)
})

test('creating a backup is read-only and uses the export date in its filename', () => {
  const { storage, values } = withStorage({
    'money-honey-account-data': '{"accounts":[],"transactions":[]}'
  })
  const before = [...values.entries()]
  const date = new Date('2026-11-12T21:00:00.000Z')

  createBackupSnapshot(storage, date)

  assert.deepEqual([...values.entries()], before)
  assert.equal(getBackupFilename(date), 'money-honey-backup-2026-11-12.json')
})

test('bonus paycheck survives export, import, reload and recurring income reconciliation', () => {
  const { storage } = withStorage()
  const accounts = [{ id: 1, name: 'Checking' }]
  const transactions = [
    { id: 12, sequence: 12, accountId: 1, name: 'Employer', amount: 984.94, date: '2026-11-19', cleared: false, linkedIncomeOccurrenceId: '4:2026-11-19' },
    { id: 13, sequence: 13, accountId: 1, name: 'Employer', amount: 2485.92, date: '2026-11-26', cleared: true, linkedOccurrenceType: 'income', linkedOccurrenceId: 'income:4:2026-11-26', linkedIncomeOccurrenceId: 'income:4:2026-11-26' },
    { id: 14, sequence: 14, accountId: 1, name: 'Employer', amount: 984.94, date: '2026-12-03', cleared: true }
  ]
  const income = {
    id: 4, name: 'Employer', amount: 984.94, dueDate: '2026-11-19', frequency: 'weekly',
    accountId: 1, paymentHistory: [
      { dueDate: '2026-11-19', status: 'received', transactionId: 12 },
      { dueDate: '2026-11-26', status: 'received', transactionId: 13 },
      { dueDate: '2026-12-03', status: 'received', transactionId: 14 }
    ]
  }
  saveAccountData(accounts, transactions, storage)
  saveBillData({ bills: [], incomes: [income] }, storage)
  const snapshot = createBackupSnapshot(storage)
  const target = withStorage().storage
  importBackup(JSON.stringify(snapshot), target)
  assert.deepEqual(createBackupSnapshot(target).data, snapshot.data)
  assert.deepEqual(loadAccountData([], [], target).transactions, transactions)

  const changedIncome = { ...loadIncomeSchedules(target)[0], amount: 1200, name: 'New employer name', dueDate: '2026-12-10', frequency: 'biweekly' }
  saveIncomeSchedules([changedIncome], target)
  for (let i = 0; i < 2; i++) {
    const saved = loadAccountData([], [], target)
    const occurrences = getIncomeOccurrencesInRange(loadIncomeSchedules(target), '2026-11-19', '2026-12-10', saved.transactions)
    assert.deepEqual(occurrences.map(item => [item.dueDate, item.amount, item.status]), [
      ['2026-11-19', 984.94, 'received'],
      ['2026-11-26', 2485.92, 'received'],
      ['2026-12-03', 984.94, 'received'],
      ['2026-12-10', 1200, 'expected']
    ])
    assert.equal(getIncomeSummary(occurrences).received, 4455.8)
    assert.equal(createOccurrenceTransaction('in', occurrences[1], '2026-11-26', target).transaction.id, 13)
    assert.deepEqual(loadSavedAccountData(target).transactions, transactions)
  }
  const future = getIncomeOccurrencesInRange(loadIncomeSchedules(target), '2026-12-10', '2026-12-10', transactions)[0]
  assert.equal(createOccurrenceTransaction('in', future, future.dueDate, target).transaction.amount, 1200)
  assert.deepEqual(loadSavedAccountData(target).transactions.slice(0, 3), transactions)
})

test('category deletions, large catalogs and typed assignments restore without changing financial history', () => {
  const { storage } = sampleStorage()
  const accounts = loadSavedAccountData(storage)
  const transactions = [
    { id: 1, accountId: 1, name: 'Purchase', category: 'Groceries', amount: -50, date: '2026-11-01', cleared: true },
    { id: 2, accountId: 1, name: 'Return', category: 'Groceries', amount: 10, date: '2026-11-02', cleared: false },
    { id: 3, accountId: 1, name: 'Pay', category: 'Paycheck', amount: 1000, date: '2026-11-02', cleared: true },
    { id: 4, accountId: 1, name: 'Coffee', category: 'Coffee', amount: -5, date: '2026-11-02', cleared: false },
    { id: 5, accountId: 1, name: 'Side income', category: 'Groceries', categoryType: 'income', amount: 25, date: '2026-11-02', cleared: true }
  ]
  saveAccountData(accounts.accounts, transactions, storage)
  const customCategories = Array.from({ length: 1200 }, (_, i) => ({ name: `Saved ${i}`, type: i % 2 ? 'income' : 'expense' }))
  customCategories.push({ name: 'Groceries', type: 'income' }, { name: 'Paycheck', type: 'expense' })
  saveCategoryConfig({
    customCategories,
    disabledBuiltIns: ['expense:Groceries', 'income:Commission'],
    deletedCategories: [{ name: 'Coffee', type: 'expense' }],
    builtInNames: { 'expense:Other': 'Miscellaneous' }
  }, storage)
  savePayees(Array.from({ length: 1200 }, (_, i) => `Payee ${i}`), storage)
  const before = createBackupSnapshot(storage)
  const target = withStorage().storage
  restoreBackup(parseBackup(JSON.stringify(before), target).backup, target)
  const config = loadCategoryConfig(target)
  assert.deepEqual(config, loadCategoryConfig(storage))
  assert.equal(config.customCategories.length, 1202)
  assert.equal(loadPayees(target).length, 1200)
  assert.equal(getCategories(config.customCategories, 'expense', config.builtInNames, config.disabledBuiltIns).includes('Groceries'), false)
  assert.equal(getCategories(config.customCategories, 'income', config.builtInNames, config.disabledBuiltIns).includes('Commission'), false)
  assert.deepEqual(createBackupSnapshot(target).data, before.data)
  assert.deepEqual(loadSavedAccountData(target).transactions, transactions)
  const report = getIncomeVsExpenses({
    transactions: getReportingTransactions(transactions, config), categories: getHistoricalCategories(config), month: '2026-11'
  })
  assert.equal(report.income, 1025)
  assert.equal(report.expenses, 45)
  assert.equal(report.refundTotal, 10)
  saveCategories([...config.customCategories, { name: 'Later', type: 'income' }], target)
  assert.deepEqual(loadCategoryConfig(target).disabledBuiltIns, ['expense:Groceries', 'income:Commission'])
})

function sampleStorage() {
  const { storage, values } = withStorage()
  saveAccountData(
    [{ id: 1, name: 'Checking', type: 'checking', balance: 100 }],
    [
      { id: 1, accountId: 1, name: 'Coffee', amount: -25, date: '2026-11-01' },
      { id: 2, accountId: 1, name: 'Refund', amount: 5, date: '2026-11-02' }
    ],
    storage
  )
  saveBillData({ bills: [{ id: 1, name: 'Rent', amount: 900 }], incomes: [{ id: 1, name: 'Pay', amount: 1000 }] }, storage)
  savePaySchedule({ frequency: 'weekly', nextPayday: '2026-11-20' }, storage)
  saveBudgets({ Groceries: 200 }, 'manual', storage)
  saveCategories([{ id: 'custom-1', name: 'Axolotl Care', type: 'expense' }], storage)
  savePayees(['Corner Store'], storage)
  storage.setItem(THEME_STORAGE_KEY, JSON.stringify({ themeId: 'mine' }))
  storage.setItem(CUSTOM_THEME_STORAGE_KEY, JSON.stringify([
    {
      id: 'mine',
      name: 'Mine',
      description: 'Custom theme',
      headingFont: 'serif',
      bodyFont: 'sans',
      appFont: 'sans',
      lineSpacing: 'normal',
      backgroundStyle: { type: 'gradient', color1: '#fff', color2: '#eee', direction: 'to bottom' },
      colors: { background: '#fff', card: '#eee', accent: '#b87522', text: '#000', glow: '#ff0' }
    }

  ]))
  return { storage, values }
}

function backupText(mutate) {
  const snapshot = createBackupSnapshot(sampleStorage().storage, new Date('2026-11-12T21:00:00.000Z'))
  mutate?.(snapshot)
  return JSON.stringify(snapshot)
}

test('a partially paid automatic Pay in 4 plan restores its exact schedule, links, balances and cleared transactions', () => {
  const { storage } = sampleStorage()
  saveDebts([{
    id: 9, name: 'Four payments', type: 'Other', startingBalance: 100.03, currentBalance: 100.03,
    interestRate: 0, nextPaymentDue: '2026-11-16', paymentHistory: [],
    statementDetails: { purchaseAmount: 125, amountAlreadyPaid: 24.97 },
    paymentSchedule: { kind: 'pay-in-4', frequency: 'biweekly', startDate: '2026-11-16',
      completedInstallments: 0, totalInstallments: 4, remainingTotal: 100.03 }
  }], storage)
  synchronizeDebtBills(storage)
  createDebtPayment(9, 'first', { total: 25, principal: 25, accountId: 1, date: '2026-11-16' }, storage)
  const transaction = loadSavedAccountData(storage).transactions.find(item => item.linkedDebtPaymentId === 'first')
  setOccurrenceTransactionCleared(transaction.id, true, storage)
  const snapshot = createBackupSnapshot(storage)
  const target = withStorage().storage
  restoreBackup(parseBackup(JSON.stringify(snapshot), target).backup, target)
  assert.deepEqual(createBackupSnapshot(target).data, snapshot.data)
  const before = loadSavedAccountData(target).transactions
  const { debts, bills } = synchronizeDebtBills(target)
  const status = getDebtScheduleStatus(debts[0], bills, before, '2026-11-15')
  assert.equal(status.nextPaymentAmount, 25)
  assert.equal(status.nextDueDate, '2026-11-30')
  assert.equal(debts[0].currentBalance, 75.03)
  createDebtPayment(9, 'first', { total: 25, principal: 25, accountId: 1, date: '2026-11-16' }, target)
  assert.deepEqual(loadSavedAccountData(target).transactions, before)
  assert.deepEqual(loadDebts(target), loadDebts(storage))
})

test('deleted occurrences and ended debt bills survive backup import and debt synchronization', () => {
  const { storage } = sampleStorage()
  saveDebts([{
    id: 9, name: 'Loan', type: 'Other', startingBalance: 200, currentBalance: 200,
    minimumPayment: 50, nextPaymentDue: '2027-01-15', paymentHistory: []
  }], storage)
  let { bills } = synchronizeDebtBills(storage)
  const debtBill = bills.find(bill => bill.debtId === 9)
  bills = bills.map(bill => bill.id === debtBill.id ? deleteBillOccurrence(bill, '2027-01-15') : bill)
  saveBillData({ bills }, storage)
  synchronizeDebtBills(storage)
  const target = withStorage().storage
  restoreBackup(parseBackup(JSON.stringify(createBackupSnapshot(storage)), target).backup, target)
  let synced = synchronizeDebtBills(target)
  assert.equal(getBillOccurrencesInRange(synced.bills, '2027-01-15', '2027-01-15').some(bill => bill.debtId === 9), false)
  assert.equal(getBillOccurrencesInRange(synced.bills, '2027-02-15', '2027-02-15').some(bill => bill.debtId === 9), true)

  saveBillData({ bills: synced.bills.map(bill => bill.id === debtBill.id ? endBillSchedule(bill, 'ended') : bill) }, target)
  const debtBefore = loadDebts(target)
  const accountBefore = loadSavedAccountData(target)
  const restored = withStorage().storage
  restoreBackup(parseBackup(JSON.stringify(createBackupSnapshot(target)), restored).backup, restored)
  synced = synchronizeDebtBills(restored)
  assert.deepEqual(synced.debts, debtBefore)
  assert.deepEqual(loadSavedAccountData(restored), accountBefore)
  assert.equal(synced.bills.find(bill => bill.id === debtBill.id).scheduleDisposition, 'ended')
  assert.equal(getBillOccurrencesInRange(getDebtForecastBills(synced.bills, synced.debts), '2027-01-01', '2027-12-31').some(bill => bill.debtId === 9), false)
})

test('new payment frequencies and twice-monthly days round-trip through backups with their linked bills', () => {
  const { storage } = sampleStorage()
  saveDebts([
    { id: 10, name: 'Twice monthly', type: 'Other', startingBalance: 500, currentBalance: 400, minimumPayment: 50, nextPaymentDue: '2027-01-15', paymentHistory: [],
      paymentSchedule: { kind: 'recurring', frequency: 'twice-monthly', daysOfMonth: [15, 31], startDate: '2027-01-15', dueDay: null, completedInstallments: 0, totalInstallments: null, remainingTotal: null, installmentAmount: null } },
    { id: 11, name: 'Semiannual', type: 'Other', startingBalance: 900, currentBalance: 900, minimumPayment: 150, nextPaymentDue: '2026-08-31', paymentHistory: [],
      paymentSchedule: { kind: 'recurring', frequency: 'semiannual', startDate: '2026-08-31', dueDay: null, completedInstallments: 0, totalInstallments: null, remainingTotal: null, installmentAmount: null } }
  ], storage)
  synchronizeDebtBills(storage)
  const snapshot = createBackupSnapshot(storage)
  const target = withStorage().storage
  restoreBackup(parseBackup(JSON.stringify(snapshot), target).backup, target)
  assert.deepEqual(createBackupSnapshot(target).data, snapshot.data)
  assert.deepEqual(loadDebts(target), loadDebts(storage))
  const { debts, bills } = synchronizeDebtBills(target)
  assert.deepEqual(bills.filter(bill => bill.debtId).map(bill => [bill.frequency, bill.daysOfMonth ?? null]), [['twice-monthly', [15, 31]], ['semiannual', null]])
  assert.equal(getDebtScheduleStatus(debts[0], bills, [], '2027-01-20').nextDueDate, '2027-01-15')
  assert.equal(getDebtScheduleStatus(debts[1], bills, [], '2026-09-01').nextDueDate, '2026-08-31')
})

test('Main Account and every-six-months bills and income round-trip through backups; a malformed Main flag is rejected', () => {
  const { storage } = sampleStorage()
  saveAccountData([{ id: 1, name: 'Checking', isMain: true }, { id: 2, name: 'Savings' }], [], storage)
  saveBillData({
    bills: [{ id: 3, name: 'Insurance', amount: 480, dueDate: '2026-08-31', frequency: 'semiannual', paymentHistory: [{ dueDate: '2026-08-31', paid: true }] }],
    incomes: [{ id: 4, name: 'Bonus', amount: 600, dueDate: '2026-12-31', frequency: 'semiannual', paymentHistory: [] }]
  }, storage)
  const snapshot = createBackupSnapshot(storage)
  const target = withStorage().storage
  restoreBackup(parseBackup(JSON.stringify(snapshot), target).backup, target)
  assert.deepEqual(createBackupSnapshot(target).data, snapshot.data)
  assert.equal(loadSavedAccountData(target).accounts[0].isMain, true)

  snapshot.data[ACCOUNT_STORAGE_KEY] = JSON.stringify({ version: 1, accounts: [{ id: 1, name: 'Checking', isMain: 'yes' }], transactions: [] })
  const before = createBackupSnapshot(target).data
  assert.throws(() => importBackup(JSON.stringify(snapshot), target), /invalid "isMain"/)
  assert.deepEqual(createBackupSnapshot(target).data, before)
})

test('installment schedules and statement reference totals round-trip without rewriting legacy debts or payment histories', () => {
  const { storage } = sampleStorage()
  const debts = [
    { id: 8, name: 'Legacy loan', startingBalance: 1000, currentBalance: 700, assignedTo: 'E', paymentHistory: [{ id: 'legacy', principal: 300, total: 300 }] },
    { id: 9, name: 'The Home Depot', startingBalance: 1780.64, currentBalance: 296.74, assignedTo: 'Joint', accountLast4: '0012',
      statementDetails: { purchaseAmount: 1568, totalRepayment: 1780.64, totalInterest: 121.90, amountAlreadyPaid: 1483.90, nextPaymentAmount: 296.74 },
      paymentSchedule: { kind: 'custom', frequency: 'biweekly', startDate: '2026-11-16', totalInstallments: 6, completedInstallments: 5, remainingTotal: 296.74,
        dateAdjustments: [{ scheduledDate: '2026-11-16', dueDate: '2026-11-17' }] },
      paymentHistory: [] }
  ]
  saveDebts(debts, storage)
  const before = storage.getItem(DEBT_STORAGE_KEY)
  loadDebts(storage)
  assert.equal(storage.getItem(DEBT_STORAGE_KEY), before)
  const snapshot = createBackupSnapshot(storage)
  const target = withStorage().storage
  restoreBackup(parseBackup(JSON.stringify(snapshot), target).backup, target)
  assert.deepEqual(loadDebts(target), debts)
  assert.equal(Object.hasOwn(loadDebts(target)[0], 'paymentSchedule'), false)
  const invalid = structuredClone(snapshot)
  const data = JSON.parse(invalid.data[DEBT_STORAGE_KEY])
  data.debts[1].paymentSchedule.completedInstallments = 7
  invalid.data[DEBT_STORAGE_KEY] = JSON.stringify(data)
  assert.throws(() => parseBackup(JSON.stringify(invalid), target), /installments/i)
  assert.equal(storage.getItem(DEBT_STORAGE_KEY), before)
})

test('backup restore preserves new debt metadata, historical balances and histories, and legacy records', () => {
  const { storage } = sampleStorage()
  const legacy = {
    id: 1, name: 'E Visa 0042', type: 'Credit Card', startingBalance: 900,
    currentBalance: 700, paymentHistory: [{ id: 1, total: 200, principal: 200 }]
  }
  const enriched = {
    ...legacy, id: 2, name: 'R Card', creditLimit: 5000.25,
    accountLast4: '0012', assignedTo: 'Other', customAssignee: 'Household'
  }
  saveDebts([legacy, enriched], storage)
  const snapshot = createBackupSnapshot(storage)
  const target = withStorage().storage
  const { backup } = parseBackup(JSON.stringify(snapshot), target)
  restoreBackup(backup, target)
  assert.deepEqual(loadDebts(target), [legacy, enriched])
  assert.deepEqual(createBackupSnapshot(target).data, snapshot.data)
  for (const metadata of [
    { accountLast4: '12345' }, { accountLast4: 12 }, { creditLimit: -1 },
    { assignedTo: 123 }, { customAssignee: 123 }
  ]) {
    const invalid = structuredClone(snapshot)
    invalid.data[DEBT_STORAGE_KEY] = JSON.stringify({ version: 1, debts: [{ ...enriched, ...metadata }] })
    assert.throws(() => parseBackup(JSON.stringify(invalid), target), BackupImportError)
    assert.deepEqual(loadDebts(target), [legacy, enriched])
  }
})

test('invalid backup debt is identified for review without changing current or source records', () => {
  const { storage } = sampleStorage()
  const snapshot = createBackupSnapshot(storage)
  const raw = JSON.stringify({ version: 1, debts: [{
    id: 42, name: 'Invalid plan', startingBalance: 50, currentBalance: 25, paymentHistory: [],
    paymentSchedule: { kind: 'payment-plan', frequency: 'explicit', totalInstallments: 2,
      completedInstallments: 0, remainingTotal: 25, installments: [
        { dueDate: '2027-01-01', scheduledDate: '2027-01-01', amount: 25, paid: false, installmentNumber: 1 }
      ] }
  }] })
  snapshot.data[DEBT_STORAGE_KEY] = raw
  const before = createBackupSnapshot(storage).data
  assert.throws(() => parseBackup(JSON.stringify(snapshot), storage), /Invalid plan.*needs review.*totals/)
  assert.equal(snapshot.data[DEBT_STORAGE_KEY], raw)
  assert.deepEqual(createBackupSnapshot(storage).data, before)
})

test('backup restore preserves managed assignees, renamed assignments and intentionally deleted defaults', () => {
  const { storage } = sampleStorage()
  const debt = {
    id: 1, name: 'Card', startingBalance: 1000, currentBalance: 800, assignedTo: 'E',
    paymentHistory: [{ id: 'payment', principal: 200, total: 200 }]
  }
  saveDebts([debt], storage)
  addDebtAssignee('Household', storage)
  renameDebtAssignee('E', 'Primary', storage)
  deleteDebtAssignee('R', storage)
  const snapshot = createBackupSnapshot(storage)
  const target = withStorage().storage
  addDebtAssignee('Replace me', target)
  const { backup, preview } = parseBackup(JSON.stringify(snapshot), target)
  assert.equal(preview.items.find(item => item.id === 'debts').backupDetail, '1 debt, 3 assignees')
  restoreBackup(backup, target)
  assert.deepEqual(loadDebtData(target), {
    debts: [{ ...debt, assignedTo: 'Primary' }],
    assignees: ['Primary', 'Joint', 'Household']
  })
  assert.deepEqual(createBackupSnapshot(target).data, snapshot.data)
  for (const assignees of [['E', 'e'], [''], 'E', [], ['Joint']]) {
    const invalid = structuredClone(snapshot)
    invalid.data[DEBT_STORAGE_KEY] = JSON.stringify({
      version: 1, debts: [{ ...debt, assignedTo: 'Primary' }], assignees
    })
    assert.throws(() => parseBackup(JSON.stringify(invalid), target), BackupImportError)
    assert.deepEqual(createBackupSnapshot(target).data, snapshot.data)
  }
})

test('older backups recover custom assignee options without changing their debt records', () => {
  const { storage } = sampleStorage()
  const debts = [{
    id: 1, name: 'Card', startingBalance: 1000, currentBalance: 800,
    assignedTo: 'Other', customAssignee: 'Household', paymentHistory: []
  }]
  storage.setItem(DEBT_STORAGE_KEY, JSON.stringify({ version: 1, debts }))
  const snapshot = createBackupSnapshot(storage)
  const target = withStorage().storage
  restoreBackup(parseBackup(JSON.stringify(snapshot), target).backup, target)
  assert.deepEqual(loadDebtData(target), { debts, assignees: ['E', 'R', 'Joint', 'Household'] })
  assert.deepEqual(createBackupSnapshot(target).data, snapshot.data)
})

test('restoring an explicitly empty assignee list does not bring back deleted defaults', () => {
  const { storage } = withStorage()
  for (const name of ['E', 'R', 'Joint']) deleteDebtAssignee(name, storage)
  const snapshot = createBackupSnapshot(storage)
  const target = withStorage().storage
  addDebtAssignee('Replace me', target)
  restoreBackup(parseBackup(JSON.stringify(snapshot), target).backup, target)
  assert.deepEqual(loadDebtData(target), { debts: [], assignees: [] })
  saveDebts([], target)
  assert.deepEqual(loadDebtData(target), { debts: [], assignees: [] })
})

const existingData = {
  'money-honey-account-data': '{"version":1,"accounts":[{"id":9,"name":"Old"}],"transactions":[]}',
  'money-honey-payees': '{"version":1,"payees":["Old Payee"]}',
  'money-honey-pin': '1234'
}

test('a valid exported backup is previewed without changing storage', () => {
  const { storage, values } = withStorage(existingData)
  const before = [...values.entries()]

  const { preview } = parseBackup(backupText(), storage)
  const byId = Object.fromEntries(preview.items.map(item => [item.id, item]))

  assert.equal(byId.accounts.backupDetail, '1 account, 2 transactions')
  assert.equal(byId.accounts.currentDetail, '1 account, 0 transactions')
  assert.equal(byId.accounts.action, 'replace')
  assert.equal(byId.bills.backupDetail, '1 bill, 1 income schedule')
  assert.equal(byId.bills.action, 'add')
  assert.equal(byId['pay-schedule'].action, 'add')
  assert.equal(byId.budgets.backupDetail, '1 budget amount')
  assert.equal(byId.categories.backupDetail, '1 custom category')
  assert.equal(byId['custom-themes'].backupDetail, '1 custom theme')
  assert.equal(byId.payees.currentDetail, '1 payee')
  assert.equal(byId.payees.action, 'replace')
  assert.equal(preview.exportedAt, '2026-11-12T21:00:00.000Z')
  assert.equal(preview.requiresSafetyBackup, true)
  assert.deepEqual([...values.entries()], before)
})

test('the preview lists omitted themes and preferences as removals and unchanged data as such', () => {
  const { storage } = withStorage({
    ...existingData,
    'money-honey-custom-themes': JSON.stringify([
      { id: 'old', name: 'Old', colors: { background: '#fff', card: '#eee', accent: '#b87522', text: '#000' } }
    ]),
    'money-honey-appearance-size': 'large',
    'money-honey-transaction-sort': 'asc'
  })
  const text = backupText(snapshot => {
    snapshot.data['money-honey-custom-themes'] = null
    snapshot.data['money-honey-theme-settings'] = null
    snapshot.data['money-honey-payees'] = existingData['money-honey-payees']
  })
  storage.setItem('money-honey-payees', existingData['money-honey-payees'])

  const { preview } = parseBackup(text, storage)
  const action = id => preview.items.find(item => item.id === id)?.action

  assert.equal(action('custom-themes'), 'remove')
  assert.equal(action('text-size'), 'remove')
  assert.equal(action('sort'), 'remove')
  assert.equal(action('theme'), undefined)
  assert.equal(action('payees'), 'same')
  assert.match(preview.items.find(item => item.id === 'custom-themes').currentDetail, /1 custom theme/)
  assert.equal(preview.items.find(item => item.id === 'text-size').group, 'preferences')
})

test('every supported storage key belongs to exactly one preview category and none look like credentials', () => {
  const categorized = BACKUP_CATEGORIES.flatMap(category => category.keys)
  assert.deepEqual([...categorized].sort(), [...BACKUP_STORAGE_KEYS].sort())
  assert.equal(BACKUP_STORAGE_KEYS.some(isSensitiveKey), false)
})

test('the backup allowlist covers the explicit persistent storage key contract', () => {
  assert.deepEqual(BACKUP_STORAGE_KEYS, PERSISTENT_STORAGE_KEY_CONTRACT)
})

test('payee category memory round-trips through JSON backup import', () => {
  const { storage } = withStorage()
  rememberPayeeCategory('Corner Store', 'expense', 'Groceries', 'expense', storage)
  const snapshot = createBackupSnapshot(storage)
  const target = withStorage().storage

  restoreBackup(parseBackup(JSON.stringify(snapshot), target).backup, target)

  assert.deepEqual(loadCategoryMemory(target), [{
    payeeKey: 'cornerstore', flow: 'expense', category: 'Groceries', categoryType: 'expense'
  }])
})

test('payoff plans round-trip and older backups do not write the existing plan', () => {
  const plan = JSON.stringify({ version: 1, method: 'custom', extraMonthlyPayment: 25, debtChoices: [{ id: 7, included: true }], customOrder: [7] })
  const source = withStorage({ [PAYOFF_PLAN_STORAGE_KEY]: plan }).storage
  const snapshot = createBackupSnapshot(source)
  const target = withStorage().storage
  restoreBackup(parseBackup(JSON.stringify(snapshot), target).backup, target)
  assert.equal(target.getItem(PAYOFF_PLAN_STORAGE_KEY), plan)

  delete snapshot.data[PAYOFF_PLAN_STORAGE_KEY]
  snapshot.data[ACCOUNT_STORAGE_KEY] = JSON.stringify({ version: 1, accounts: [], transactions: [] })
  const oldBackup = parseBackup(JSON.stringify(snapshot), target).backup
  const laterPlan = JSON.stringify({ version: 1, method: 'snowball', extraMonthlyPayment: 10, debtChoices: [], customOrder: [] })
  target.setItem(PAYOFF_PLAN_STORAGE_KEY, laterPlan)
  const setItem = target.setItem
  target.setItem = (key, value) => {
    assert.notEqual(key, PAYOFF_PLAN_STORAGE_KEY)
    setItem(key, value)
  }
  restoreBackup(oldBackup, target)
  assert.equal(target.getItem(PAYOFF_PLAN_STORAGE_KEY), laterPlan)
})

test('backup sanitization preserves financial record fields used for restoration', () => {
  const { storage } = withStorage({
    [ACCOUNT_STORAGE_KEY]: JSON.stringify({
      version: 1,
      accounts: [{ id: 1, name: 'Checking', defaultCleared: true }],
      transactions: [{
        id: 2,
        accountId: 1,
        name: 'Rent',
        amount: -900,
        date: '2026-11-01',
        cleared: true,
        category: 'Housing & Utilities',
        linkedOccurrenceType: 'bill',
        linkedOccurrenceId: 'bill-occurrence-1'
      }]
    }),
    [BILL_STORAGE_KEY]: JSON.stringify({
      version: 1,
      bills: [{
        id: 3,
        name: 'Rent',
        amount: 900,
        paymentHistory: [{ dueDate: '2026-11-01', paidDate: '2026-11-01', transactionId: 2 }]
      }],
      incomes: [{
        id: 4,
        name: 'Paycheck',
        amount: 2000,
        paymentHistory: [{ dueDate: '2026-11-15', receivedDate: '2026-11-15', transactionId: 5 }]
      }]
    }),
    [DEBT_STORAGE_KEY]: JSON.stringify({
      version: 1,
      debts: [{
        id: 6,
        name: 'Card',
        startingBalance: 1000,
        currentBalance: 800,
        paymentHistory: [{ date: '2026-11-05', amount: 200, principal: 180, interest: 20 }]
      }]
    })
  })

  const { backup } = parseBackup(JSON.stringify(createBackupSnapshot(storage)), storage)
  const accounts = JSON.parse(backup.data[ACCOUNT_STORAGE_KEY])
  const bills = JSON.parse(backup.data[BILL_STORAGE_KEY])
  const debts = JSON.parse(backup.data[DEBT_STORAGE_KEY])

  assert.equal(accounts.transactions[0].cleared, true)
  assert.equal(accounts.transactions[0].linkedOccurrenceId, 'bill-occurrence-1')
  assert.deepEqual(bills.bills[0].paymentHistory[0], {
    dueDate: '2026-11-01',
    paidDate: '2026-11-01',
    transactionId: 2
  })
  assert.deepEqual(bills.incomes[0].paymentHistory[0], {
    dueDate: '2026-11-15',
    receivedDate: '2026-11-15',
    transactionId: 5
  })
  assert.deepEqual(debts.debts[0].paymentHistory[0], {
    date: '2026-11-05',
    amount: 200,
    principal: 180,
    interest: 20
  })
})

test('importing replaces supported data and clears absent keys, leaving credentials untouched', () => {
  const { storage, values } = withStorage({ ...existingData, 'money-honey-appearance-size': 'large' })

  const { restoredKeys } = importBackup(backupText(), storage)
  const expected = createBackupSnapshot(sampleStorage().storage).data

  for (const key of BACKUP_STORAGE_KEYS) assert.equal(storage.getItem(key), expected[key], key)
  assert.equal(storage.getItem('money-honey-appearance-size'), null)
  assert.ok(restoredKeys.includes('money-honey-custom-themes'))
  assert.equal(values.get('money-honey-pin'), '1234')
})

test('unsupported but harmless entries are skipped and listed', () => {
  const { storage } = withStorage()
  const text = backupText(snapshot => { snapshot.data['money-honey-experiment'] = 'x' })

  assert.deepEqual(parseBackup(text, storage).backup.ignoredKeys, ['money-honey-experiment'])
  importBackup(text, storage)
  assert.equal(storage.getItem('money-honey-experiment'), null)
})

test('a restored backup re-exports to the same data', () => {
  const { storage } = withStorage(existingData)
  importBackup(backupText(), storage)
  assert.deepEqual(createBackupSnapshot(storage).data, createBackupSnapshot(sampleStorage().storage).data)
})

const invalidFiles = {
  'empty file': () => '',
  'non-JSON text': () => 'not json',
  'JSON that is not a backup': () => JSON.stringify([1, 2]),
  'missing data': () => backupText(snapshot => { delete snapshot.data }),
  'unsupported version': () => backupText(snapshot => { snapshot.formatVersion = 99 }),
  'invalid export date': () => backupText(snapshot => { snapshot.exportedAt = 'yesterday' }),
  'no supported data': () => JSON.stringify({ formatVersion: 1, data: { 'money-honey-pin': '1234' } }),
  'non-string value': () => backupText(snapshot => { snapshot.data['money-honey-payees'] = { payees: [] } }),
  'corrupt JSON value': () => backupText(snapshot => { snapshot.data['money-honey-account-data'] = '{oops' }),
  'wrong account shape': () => backupText(snapshot => { snapshot.data['money-honey-account-data'] = '{"accounts":{},"transactions":[]}' }),
  'invalid record': () => backupText(snapshot => { snapshot.data['money-honey-account-data'] = '{"accounts":[null],"transactions":[]}' }),
  'wrong bill version': () => backupText(snapshot => { snapshot.data['money-honey-bills'] = '{"version":7,"bills":[]}' }),
  'invalid custom theme': () => backupText(snapshot => { snapshot.data[CUSTOM_THEME_STORAGE_KEY] = '[{"id":"x"}]' }),
  'duplicate account ids': () => backupText(snapshot => { snapshot.data['money-honey-account-data'] = '{"accounts":[{"id":1,"name":"A"},{"id":1,"name":"B"}],"transactions":[]}' }),
  'transaction with bad date': () => backupText(snapshot => { snapshot.data['money-honey-account-data'] = '{"accounts":[],"transactions":[{"id":1,"name":"x","amount":1,"date":"yesterday"}]}' }),
  'transaction with non-numeric amount': () => backupText(snapshot => { snapshot.data['money-honey-account-data'] = '{"accounts":[],"transactions":[{"id":1,"name":"x","amount":"1","date":"2026-11-01"}]}' }),
  'negative budget': () => backupText(snapshot => { snapshot.data['money-honey-manual-budgets'] = '{"budgets":{"Food":-5}}' }),
  'prototype pollution key': () => backupText(snapshot => { snapshot.data['money-honey-account-data'] = '{"accounts":[{"id":1,"name":"A","__proto__":{"x":1}}],"transactions":[]}' }),
  'credential entry at top level': () => backupText(snapshot => { snapshot.data['money-honey-pin'] = '9999' }),
  'credential entry next to file data': () => backupText(snapshot => { snapshot.authToken = 'abc' }),
  'credential-like storage key name': () => backupText(snapshot => { snapshot.storageKeys.push('money-honey-reset-pin') }),
  'PIN nested in an account': () => backupText(snapshot => { snapshot.data['money-honey-account-data'] = '{"accounts":[{"id":1,"name":"A","security":{"resetPin":"1234"}}],"transactions":[]}' }),
  'password in a transaction': () => backupText(snapshot => { snapshot.data['money-honey-account-data'] = '{"accounts":[],"transactions":[{"id":1,"name":"x","amount":1,"date":"2026-11-01","password":"hunter2"}]}' }),
  'token in a bill payment history': () => backupText(snapshot => { snapshot.data['money-honey-bills'] = '{"version":1,"bills":[{"id":1,"name":"Rent","amount":1,"paymentHistory":[{"dueDate":"2026-11-01","accessToken":"t"}]}],"incomes":[]}' }),
  'credential in theme settings': () => backupText(snapshot => { snapshot.data[THEME_STORAGE_KEY] = '{"themeId":"x","apiKey":"k"}' }),
  'credential in a debt': () => backupText(snapshot => { snapshot.data['money-honey-debts'] = '{"version":1,"debts":[{"id":1,"name":"Card","startingBalance":1,"currentBalance":1,"paymentHistory":[],"authentication":{"secret":"s"}}]}' }),
  'invalid preference': () => backupText(snapshot => { snapshot.data['money-honey-appearance-size'] = 'huge' })
}

for (const [name, build] of Object.entries(invalidFiles)) {
  test(`invalid backup is rejected and preserves data: ${name}`, () => {
    const { storage, values } = withStorage(existingData)
    const before = [...values.entries()]

    assert.throws(() => importBackup(build(), storage), BackupImportError)
    assert.deepEqual([...values.entries()], before)
  })
}

test('declining the confirmation leaves storage untouched', () => {
  const { storage, values } = withStorage(existingData)
  const before = [...values.entries()]

  parseBackup(backupText(), storage)

  assert.deepEqual([...values.entries()], before)
})

test('a write failure part-way through rolls every key back', () => {
  const { storage, values } = withStorage({ ...existingData, 'money-honey-theme-settings': '{"themeId":"old"}' })
  const before = [...values.entries()]
  const { backup } = parseBackup(backupText(), storage)
  let writes = 0
  const failing = {
    ...storage,
    setItem(key, value) {
      if (++writes === 4) throw new DOMException('Quota exceeded', 'QuotaExceededError')
      storage.setItem(key, value)
    }
  }

  assert.throws(() => restoreBackup(backup, failing), /existing data was kept unchanged/)
  assert.deepEqual(Object.fromEntries(values), Object.fromEntries(before))
})

test('restore revalidates the backup immediately before writing', () => {
  const { storage, values } = withStorage(existingData)
  const { backup } = parseBackup(backupText(), storage)
  const before = Object.fromEntries(values)
  backup.data[ACCOUNT_STORAGE_KEY] = JSON.stringify({
    version: 1, accounts: [{ id: 1, name: 'Checking' }],
    transactions: [{ id: 1, name: 'Expense', amount: -10, date: '2026-02-30' }]
  })
  assert.throws(() => restoreBackup(backup, storage), BackupImportError)
  assert.deepEqual(Object.fromEntries(values), before)
})

test('a write that does not verify rolls back', () => {
  const { storage, values } = withStorage(existingData)
  const before = Object.fromEntries(values)
  const { backup } = parseBackup(backupText(), storage)
  let truncated = false
  const lossy = {
    ...storage,
    setItem(key, value) {
      const lose = !truncated && key === 'money-honey-payees'
      truncated ||= lose
      storage.setItem(key, lose ? 'truncated' : value)
    }
  }

  assert.throws(() => restoreBackup(backup, lossy), BackupImportError)
  assert.deepEqual(Object.fromEntries(values), before)
})

test('unreadable current storage stops the import before any write', () => {
  const { storage } = withStorage(existingData)
  const { backup } = parseBackup(backupText(), storage)
  let wrote = false
  const broken = {
    getItem() { throw new Error('denied') },
    setItem() { wrote = true },
    removeItem() { wrote = true }
  }

  assert.throws(() => restoreBackup(backup, broken), /nothing was changed/)
  assert.equal(wrote, false)
})

test('an unrecoverable rollback is reported honestly', () => {
  const { storage } = withStorage(existingData)
  const { backup } = parseBackup(backupText(), storage)
  const failing = { ...storage, setItem() { throw new Error('disk full') } }

  assert.throws(() => restoreBackup(backup, failing), /could not confirm that your previous data was restored/)
})

test('credential fields are detected without flagging ordinary field names', () => {
  for (const key of ['pin', 'resetPin', 'user_password', 'accessToken', 'authToken', 'api-key', 'apiKey', 'PIN', 'money-honey-pin', 'securitypin', 'secretAnswer']) {
    assert.equal(isSensitiveKey(key), true, key)
  }
  for (const key of ['pinned', 'shipping', 'mapping', 'spinner', 'author', 'name', 'amount', 'paymentHistory', 'openingBalance']) {
    assert.equal(isSensitiveKey(key), false, key)
  }
})

test('user-entered budget and category names are not mistaken for credential fields', () => {
  const { storage } = withStorage()
  const text = backupText(snapshot => {
    snapshot.data['money-honey-manual-budgets'] = '{"budgets":{"Secret Santa":40,"Pin Money":10}}'
    snapshot.data['money-honey-account-data'] = '{"accounts":[{"id":1,"name":"Token Savings","pinned":true}],"transactions":[]}'
  })

  importBackup(text, storage)

  assert.match(storage.getItem('money-honey-manual-budgets'), /Secret Santa/)
  assert.match(storage.getItem('money-honey-account-data'), /"pinned":true/)
})

test('restored data is sanitized to the supported schema', () => {
  const { storage } = withStorage()
  const text = backupText(snapshot => {
    snapshot.data[THEME_STORAGE_KEY] = JSON.stringify({
      themeId: 'mine', lineSpacing: 'normal', surprise: 'x', colors: { accent: '#fff' }
    })
    snapshot.data[CUSTOM_THEME_STORAGE_KEY] = JSON.stringify([{
      id: 'mine', name: 'Mine', extra: 1,
      colors: { background: '#fff', card: '#eee', accent: '#b87522', text: '#000' }
    }])
    snapshot.data['money-honey-budget-settings'] = JSON.stringify({ mode: 'smart', historyMonths: 99, surprise: true })
    snapshot.data['money-honey-categories'] = JSON.stringify({
      version: 1,
      customCategories: [{ name: ' Boat ', type: 'income', extra: 1 }, { nope: true }],
      builtInNames: { 'expense:Groceries': 'Eats', 'made-up': 'x' },
      disabledBuiltIns: ['income:Paycheck', 'bogus']
    })
  })

  importBackup(text, storage)

  assert.deepEqual(JSON.parse(storage.getItem(THEME_STORAGE_KEY)), {
    themeId: 'mine', lineSpacing: 'normal', colors: { accent: '#fff' }
  })
  assert.equal(Object.hasOwn(JSON.parse(storage.getItem(CUSTOM_THEME_STORAGE_KEY))[0], 'extra'), false)
  assert.deepEqual(JSON.parse(storage.getItem('money-honey-budget-settings')), {
    mode: 'smart', period: 'monthly', historyMonths: 3, suggestionsEnabled: false, rolloverEnabled: false
  })
  assert.deepEqual(JSON.parse(storage.getItem('money-honey-categories')), {
    version: 1,
    customCategories: [{ name: 'Boat', type: 'income' }],
    builtInNames: { 'expense:Groceries': 'Eats' },
    disabledBuiltIns: ['income:Paycheck'],
    deletedCategories: [],
    legacyCategoryTypes: {}
  })
})

test('a stale safety backup blocks the restore before any write', () => {
  const { storage, values } = withStorage(existingData)
  const { backup } = parseBackup(backupText(), storage)
  const fingerprint = getDataFingerprint(storage)
  storage.setItem('money-honey-payees', '{"version":1,"payees":["Changed Later"]}')
  const before = [...values.entries()]

  assert.throws(() => restoreBackup(backup, storage, { expectedFingerprint: fingerprint }), error => error.code === 'stale')
  assert.deepEqual([...values.entries()], before)
  restoreBackup(backup, storage, { expectedFingerprint: getDataFingerprint(storage) })
  assert.match(storage.getItem('money-honey-bills'), /Rent/)
})

test('rollback failure is flagged only when previous data could not be restored', () => {
  const failingOnce = withStorage(existingData)
  const { backup } = parseBackup(backupText(), failingOnce.storage)
  let writes = 0
  const recoverable = {
    ...failingOnce.storage,
    setItem(key, value) {
      if (++writes === 2) throw new Error('quota')
      failingOnce.storage.setItem(key, value)
    }
  }
  assert.throws(() => restoreBackup(backup, recoverable), error => error.rollbackFailed === false)

  const stuck = withStorage(existingData)
  const lossy = { ...stuck.storage, setItem() { throw new Error('disk full') }, removeItem() { throw new Error('disk full') } }
  assert.throws(() => restoreBackup(backup, lossy), error =>
    error.rollbackFailed === true && /could not confirm that your previous data was restored/.test(error.message))
})

test('the safety backup downloads current data under a distinct filename without changing storage', () => {
  const { storage, values } = withStorage(existingData)
  const before = [...values.entries()]
  const clicks = []
  const originalDocument = globalThis.document
  const originalCreate = URL.createObjectURL
  const originalRevoke = URL.revokeObjectURL
  let blob
  globalThis.document = { createElement: () => ({ click() { clicks.push(this.download) } }) }
  URL.createObjectURL = value => { blob = value; return 'blob:test' }
  URL.revokeObjectURL = () => {}
  const date = new Date(2026, 10, 12, 9, 5, 7)

  try {
    const result = downloadSafetyBackup(storage, date)
    assert.equal(result.filename, 'money-honey-safety-backup-2026-11-12-090507.json')
    assert.equal(result.filename, getSafetyBackupFilename(date))
    assert.deepEqual(clicks, [result.filename])
    assert.equal(result.fingerprint, getDataFingerprint(storage))
    assert.notEqual(result.filename, getBackupFilename(date))
  } finally {
    globalThis.document = originalDocument
    URL.createObjectURL = originalCreate
    URL.revokeObjectURL = originalRevoke
  }
  return blob.text().then(text => {
    assert.deepEqual(JSON.parse(text).data['money-honey-payees'], existingData['money-honey-payees'])
    assert.equal(Object.hasOwn(JSON.parse(text).data, 'money-honey-pin'), false)
    assert.deepEqual([...values.entries()], before)
  })
})

test('bill and income categories round-trip through backups; older backups without categories still restore and bad categories are rejected', () => {
  const { storage } = sampleStorage()
  saveBillData({
    bills: [
      { id: 1, name: 'Electric', amount: 80, dueDate: '2026-11-20', frequency: 'monthly', category: 'Housing & Utilities', paymentHistory: [] },
      { id: 2, name: 'Legacy', amount: 10, dueDate: '2026-11-21', frequency: 'monthly', paymentHistory: [] }
    ],
    incomes: [{ id: 3, name: 'Job', amount: 900, dueDate: '2026-11-15', frequency: 'biweekly', category: 'Paycheck', paymentHistory: [] }]
  }, storage)
  const snapshot = createBackupSnapshot(storage)
  const target = withStorage().storage
  restoreBackup(parseBackup(JSON.stringify(snapshot), target).backup, target)
  const restored = JSON.parse(target.getItem(BILL_STORAGE_KEY))
  assert.equal(restored.bills[0].category, 'Housing & Utilities')
  assert.equal(Object.hasOwn(restored.bills[1], 'category'), false)
  assert.equal(restored.incomes[0].category, 'Paycheck')

  const invalid = structuredClone(snapshot)
  const data = JSON.parse(invalid.data[BILL_STORAGE_KEY])
  data.incomes[0].category = 42
  invalid.data[BILL_STORAGE_KEY] = JSON.stringify(data)
  const before = createBackupSnapshot(target).data
  assert.throws(() => importBackup(JSON.stringify(invalid), target), /invalid "category"/)
  assert.deepEqual(createBackupSnapshot(target).data, before)
})
