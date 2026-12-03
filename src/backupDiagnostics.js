import { ACCOUNT_STORAGE_KEY, loadAccountData } from './accountStorage.js'
import { calculateAccountBalances } from './accountBalances.js'
import { BACKUP_STORAGE_KEYS, parseBackup, restoreBackup } from './backupData.js'
import { BILL_STORAGE_KEY, loadBillData } from './billData.js'
import {
  CATEGORY_STORAGE_KEY,
  getHistoricalCategories,
  getReportingTransactions,
  getTransactionCategoryType,
  loadCategoryConfig
} from './categoryData.js'
import { DEBT_STORAGE_KEY, loadDebtData } from './debtData.js'
import { classifyTransactions } from './transactionRules.js'

// Read-only backup diagnostics. Nothing here writes to real storage or to the backup text it is given:
// imports run against private in-memory storage, and every value is compared in whole cents.

const TRANSACTION_FIELDS = [
  'accountId', 'name', 'amount', 'date', 'cleared', 'category', 'categoryType', 'sequence', 'transactionType',
  'linkedDebtId', 'linkedDebtPaymentId', 'linkedOccurrenceType', 'linkedOccurrenceId',
  'linkedBillOccurrenceId', 'linkedIncomeOccurrenceId', 'unlinkedOccurrenceIds'
]
const ACCOUNT_FIELDS = ['name', 'type', 'openingBalance', 'openingDate', 'archived', 'isMain']

const cents = value => Math.round(Number(value || 0) * 100)
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

function memoryStorage(entries = []) {
  const values = new Map(entries)
  return {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key)
  }
}

function parseJson(raw) {
  if (typeof raw !== 'string') return null
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

function readCategoryConfig(raw) {
  try {
    return loadCategoryConfig(memoryStorage(typeof raw === 'string' ? [[CATEGORY_STORAGE_KEY, raw]] : []))
  } catch {
    return loadCategoryConfig(memoryStorage())
  }
}

// How the app treats each transaction: its income/expense type and its reporting kind (income, refund, purchase...).
function classify(accounts, transactions, config) {
  const reporting = getReportingTransactions(transactions, config)
  const records = classifyTransactions({ transactions: reporting, categories: getHistoricalCategories(config), accounts })
  return new Map(records.map((record, index) => [transactions[index].id, {
    categoryType: getTransactionCategoryType(transactions[index], config),
    kind: record.kind
  }]))
}

// Same register math as the Accounts screen: opening balance plus transactions on or after the opening date.
function accountTotals(accounts, transactions) {
  return Object.fromEntries(accounts.map(account => {
    const totals = calculateAccountBalances(
      account.openingBalance ?? 0,
      transactions.filter(transaction => transaction.accountId === account.id),
      'asc',
      account.openingDate
    )
    return [account.id, { name: account.name, cleared: cents(totals.clearedBalance), available: cents(totals.projectedBalance) }]
  }))
}

// Builds a comparable view from raw storage strings (a backup's "data" object or persisted storage values).
export function snapshotFromValues(values) {
  const accountData = parseJson(values[ACCOUNT_STORAGE_KEY])
  const billData = parseJson(values[BILL_STORAGE_KEY])
  const debtData = parseJson(values[DEBT_STORAGE_KEY])
  return buildSnapshot(accountData, billData, debtData, readCategoryConfig(values[CATEGORY_STORAGE_KEY]))
}

function buildSnapshot(accountData, billData, debtData, categoryConfig) {
  const accounts = Array.isArray(accountData?.accounts) ? accountData.accounts : []
  const transactions = Array.isArray(accountData?.transactions) ? accountData.transactions : []
  return {
    accounts,
    transactions,
    bills: Array.isArray(billData?.bills) ? billData.bills : [],
    incomes: Array.isArray(billData?.incomes) ? billData.incomes : [],
    debts: Array.isArray(debtData?.debts) ? debtData.debts : [],
    categoryConfig,
    classification: classify(accounts, transactions, categoryConfig),
    balances: accountTotals(accounts, transactions)
  }
}

function groupById(records) {
  const groups = new Map()
  for (const record of records) groups.set(record?.id, [...(groups.get(record?.id) ?? []), record])
  return groups
}

function duplicateKey(transaction) {
  return [transaction.accountId, transaction.date, cents(transaction.amount), String(transaction.name ?? '').trim().toLocaleLowerCase()].join('|')
}

function compareRecords(kind, fields, before, after, stage, differences) {
  if (before.length !== after.length) differences.push({ stage, kind, type: 'count', expected: before.length, actual: after.length })
  const beforeIds = groupById(before)
  const afterIds = groupById(after)
  for (const [id, records] of afterIds) {
    if (records.length > 1) differences.push({ stage, kind, type: 'duplicate-id', id, count: records.length })
  }
  for (const [id, [record]] of beforeIds) {
    const next = afterIds.get(id)?.[0]
    if (!next) {
      differences.push({ stage, kind, type: 'missing', id, amount: record.amount ?? null, expected: record })
      continue
    }
    const changed = Object.keys({ ...record, ...next }).filter(field => !same(record[field], next[field]))
    const ordered = [...fields.filter(field => changed.includes(field)), ...changed.filter(field => !fields.includes(field))]
    for (const field of ordered) {
      differences.push({ stage, kind, type: 'changed', id, field, expected: record[field] ?? null, actual: next[field] ?? null })
    }
    if (kind === 'transaction' && Math.sign(record.amount) !== Math.sign(next.amount)) {
      differences.push({ stage, kind, type: 'sign-flipped', id, expected: record.amount, actual: next.amount })
    }
  }
  for (const [id, [record]] of afterIds) {
    if (!beforeIds.has(id)) differences.push({ stage, kind, type: 'added', id, amount: record.amount ?? null, actual: record })
  }
}

function compareDuplicates(before, after, stage, differences) {
  const count = list => list.reduce((map, transaction) => map.set(duplicateKey(transaction), (map.get(duplicateKey(transaction)) ?? 0) + 1), new Map())
  const beforeCounts = count(before)
  for (const [key, total] of count(after)) {
    if (total > (beforeCounts.get(key) ?? 0) && total > 1) {
      const ids = after.filter(transaction => duplicateKey(transaction) === key).map(transaction => transaction.id)
      differences.push({ stage, kind: 'transaction', type: 'duplicated', ids, expectedCount: beforeCounts.get(key) ?? 0, actualCount: total })
    }
  }
}

function compareClassification(before, after, stage, differences) {
  for (const [id, was] of before.classification) {
    const now = after.classification.get(id)
    if (!now) continue
    if (was.categoryType !== now.categoryType || was.kind !== now.kind) {
      const transaction = after.transactions.find(item => item.id === id)
      differences.push({ stage, kind: 'transaction', type: 'reclassified', id, amount: transaction?.amount ?? null, expected: was, actual: now })
    }
  }
}

export function compareSnapshots(before, after, stage = 'compare') {
  const differences = []
  compareRecords('account', ACCOUNT_FIELDS, before.accounts, after.accounts, stage, differences)
  compareRecords('transaction', TRANSACTION_FIELDS, before.transactions, after.transactions, stage, differences)
  compareDuplicates(before.transactions, after.transactions, stage, differences)
  compareClassification(before, after, stage, differences)
  compareRecords('bill', [], before.bills, after.bills, stage, differences)
  compareRecords('income-schedule', [], before.incomes, after.incomes, stage, differences)
  compareRecords('debt', [], before.debts, after.debts, stage, differences)
  if (!same(before.categoryConfig, after.categoryConfig)) {
    differences.push({ stage, kind: 'categories', type: 'changed', expected: before.categoryConfig, actual: after.categoryConfig })
  }
  for (const [id, totals] of Object.entries(before.balances)) {
    const next = after.balances[id]
    for (const field of ['cleared', 'available']) {
      if (totals[field] !== next?.[field]) {
        differences.push({ stage, kind: 'balance', type: 'changed', id: Number(id), field, expected: totals[field] / 100, actual: (next?.[field] ?? 0) / 100, delta: ((next?.[field] ?? 0) - totals[field]) / 100 })
      }
    }
  }
  return differences
}

function incomeSummary(snapshot) {
  const summary = { positiveCents: 0, clearedPositiveCents: 0, classifiedIncomeCents: 0 }
  for (const transaction of snapshot.transactions) {
    if (!(transaction.amount > 0)) continue
    summary.positiveCents += cents(transaction.amount)
    if (transaction.cleared) summary.clearedPositiveCents += cents(transaction.amount)
    if (snapshot.classification.get(transaction.id)?.kind === 'income') summary.classifiedIncomeCents += cents(transaction.amount)
  }
  return summary
}

// Facts about a single backup (not caused by import) that commonly explain an unexpected balance.
export function describeBalanceExclusions(snapshot) {
  const accounts = new Map(snapshot.accounts.map(account => [account.id, account]))
  const notes = []
  for (const transaction of snapshot.transactions) {
    const account = accounts.get(transaction.accountId)
    if (!account) {
      notes.push({ kind: 'no-account', id: transaction.id, amount: transaction.amount, detail: `Account ${transaction.accountId ?? '(none)'} does not exist, so this transaction is in no account balance.` })
    } else if (transaction.date < (account.openingDate ?? '0000-01-01')) {
      notes.push({ kind: 'before-opening-date', id: transaction.id, amount: transaction.amount, detail: `Dated ${transaction.date}, before ${account.name}'s opening date ${account.openingDate}, so no balance counts it.` })
    } else if (!transaction.cleared) {
      notes.push({ kind: 'uncleared', id: transaction.id, amount: transaction.amount, detail: 'Uncleared: counted in Available but not in the cleared Balance.' })
    }
    const type = snapshot.classification.get(transaction.id)
    if (transaction.amount > 0 && type?.kind !== 'income') {
      notes.push({ kind: `money-in-as-${type?.kind}`, id: transaction.id, amount: transaction.amount, detail: `Money in that reports treat as "${type?.kind}" rather than income.` })
    }
  }
  const transactionIds = new Set(snapshot.transactions.map(transaction => transaction.id))
  for (const debt of snapshot.debts) {
    for (const payment of debt.paymentHistory ?? []) {
      if (payment.transactionId != null && !payment.reversedAt && !transactionIds.has(payment.transactionId)) {
        notes.push({ kind: 'dangling-debt-link', id: payment.transactionId, detail: `Debt "${debt.name}" payment ${payment.id} points to a transaction that is not in this backup.` })
      }
    }
  }
  return notes
}

// Finds one set of money-in transactions whose amounts add up to targetCents exactly (a hint, not proof).
export function findAmountCombination(transactions, targetCents, limit = 400) {
  const items = transactions.filter(transaction => cents(transaction.amount) > 0 && cents(transaction.amount) <= targetCents).slice(0, limit)
  if (!(targetCents > 0) || targetCents > 5_000_000) return null
  const via = new Int32Array(targetCents + 1).fill(-1)
  const reached = new Uint8Array(targetCents + 1)
  reached[0] = 1
  items.forEach((transaction, index) => {
    const value = cents(transaction.amount)
    for (let total = targetCents; total >= value; total -= 1) {
      if (!reached[total] && reached[total - value]) {
        reached[total] = 1
        via[total] = index
      }
    }
  })
  if (!reached[targetCents]) return null
  const found = []
  for (let total = targetCents; total > 0; total -= cents(items[via[total]].amount)) found.push(items[via[total]])
  return found
}

function parseBackupFile(text) {
  let file
  try {
    file = JSON.parse(text)
  } catch (error) {
    throw new Error('The backup file is not valid JSON.', { cause: error })
  }
  if (!file || typeof file !== 'object' || !file.data || typeof file.data !== 'object') throw new Error('This is not a Money Honey backup file.')
  return file
}

// A -> B -> C -> D: original file, validated in-memory import, persisted storage, and data as the app reloads it.
export function diagnoseBackupRoundTrip(text) {
  const original = snapshotFromValues(parseBackupFile(text).data)

  const target = memoryStorage()
  const { backup } = parseBackup(text, target)
  const imported = snapshotFromValues(backup.data)

  restoreBackup(backup, target)
  const persisted = snapshotFromValues(Object.fromEntries(BACKUP_STORAGE_KEYS.map(key => [key, target.getItem(key)])))

  const has = key => target.getItem(key) !== null
  const reloaded = buildSnapshot(
    has(ACCOUNT_STORAGE_KEY) ? loadAccountData([], [], target) : null,
    has(BILL_STORAGE_KEY) ? loadBillData([], target) : null,
    has(DEBT_STORAGE_KEY) ? loadDebtData(target) : null,
    loadCategoryConfig(target)
  )

  return {
    mode: 'round-trip',
    original,
    result: reloaded,
    differences: [
      ...compareSnapshots(original, imported, 'A→B import'),
      ...compareSnapshots(imported, persisted, 'B→C persist'),
      ...compareSnapshots(persisted, reloaded, 'C→D reload')
    ],
    income: { original: incomeSummary(original), result: incomeSummary(reloaded) },
    notes: describeBalanceExclusions(original)
  }
}

// Compares an original backup with a later export (for example, one taken right after importing it).
export function compareBackupFiles(originalText, currentText) {
  const original = snapshotFromValues(parseBackupFile(originalText).data)
  const current = snapshotFromValues(parseBackupFile(currentText).data)
  return {
    mode: 'compare',
    original,
    result: current,
    differences: compareSnapshots(original, current, 'original→current'),
    income: { original: incomeSummary(original), result: incomeSummary(current) },
    notes: describeBalanceExclusions(original)
  }
}
