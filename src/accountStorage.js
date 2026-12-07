export const ACCOUNT_STORAGE_KEY = 'money-honey-account-data'
export const ACCOUNT_STORAGE_VERSION = 1
import { getDefaultCategoryForFlow, getScheduleTransactionCategoryFields } from './categoryData.js'
import { setDebtTransactionCleared } from './debtData.js'
import { isFinancialDraft } from './financialTransaction.js'
import { isScheduleDate } from './debtSchedule.js'

export function assertAccountData(data) {
  if (!data || !Array.isArray(data.accounts) || !Array.isArray(data.transactions)) {
    throw new Error('Saved Money Honey account data is invalid.')
  }
  for (const [label, records] of [['accounts', data.accounts], ['transactions', data.transactions]]) {
    if (records.some(record => !record || typeof record !== 'object' || Array.isArray(record)
      || !Number.isInteger(record.id))) {
      throw new Error(`Saved Money Honey ${label} contain an invalid record.`)
    }
    if (new Set(records.map(record => record.id)).size !== records.length) {
      throw new Error(`Saved Money Honey ${label} contain duplicate IDs.`)
    }
    if (data.accounts.some(account =>
      (account.openingBalance != null && !Number.isFinite(account.openingBalance))
      || (account.openingDate && !isScheduleDate(account.openingDate)))) {
      throw new Error('Saved Money Honey accounts contain an invalid balance or date.')
    }
    if (data.transactions.some(transaction =>
      (transaction.amount != null && !Number.isFinite(transaction.amount))
      || (transaction.date != null && !isScheduleDate(transaction.date))
      || (transaction.accountId != null && !Number.isInteger(transaction.accountId))
      || (transaction.cleared != null && typeof transaction.cleared !== 'boolean'))) {
      throw new Error('Saved Money Honey transactions contain an invalid amount, date, account or clearing status.')
    }
  }
}

export function saveAccountData(accounts, transactions, storage = localStorage) {
  if (storage.getItem(ACCOUNT_STORAGE_KEY) !== null) loadSavedAccountData(storage)
  const data = {
    version: ACCOUNT_STORAGE_VERSION,
    accounts,
    transactions
  }
  assertAccountData(data)
  storage.setItem(ACCOUNT_STORAGE_KEY, JSON.stringify(data))
  if (typeof window !== 'undefined' && !isFinancialDraft(storage)) {
    window.dispatchEvent(new Event('money-honey-accounts-updated'))
  }
}

export function loadAccountData(defaultAccounts, defaultTransactions, storage = localStorage) {
  const savedData = storage.getItem(ACCOUNT_STORAGE_KEY)
  if (savedData === null) {
    saveAccountData(defaultAccounts, defaultTransactions, storage)
    return { accounts: defaultAccounts, transactions: defaultTransactions }
  }

  let data
  try {
    data = JSON.parse(savedData)
  } catch (error) {
    throw new Error('Saved Money Honey account data could not be read.', { cause: error })
  }

  assertAccountData(data)
  return { accounts: data.accounts, transactions: data.transactions }
}

export function loadSavedAccountData(storage = localStorage) {
  const savedData = storage.getItem(ACCOUNT_STORAGE_KEY)
  if (savedData === null) return null

  let data
  try {
    data = JSON.parse(savedData)
  } catch (error) {
    throw new Error('Saved Money Honey account data could not be read.', { cause: error })
  }
  assertAccountData(data)
  return { accounts: data.accounts, transactions: data.transactions }
}

export function getMainAccountId(accounts = []) {
  return accounts.find(account => account.isMain === true && !account.archived)?.id ?? null
}

// Keeps at most one Main Account; pass null to clear the designation.
export function setMainAccount(accounts, accountId) {
  return accounts.map(account => {
    const isMain = account.id === accountId
    if (isMain === (account.isMain === true)) return account
    if (isMain) return { ...account, isMain: true }
    const rest = { ...account }
    delete rest.isMain
    return rest
  })
}

// A bill's own linked account comes first, then the Main Account; only active accounts are chosen.
export function getDefaultPaymentAccountId(accounts = [], linkedAccountId = null) {
  const active = accounts.filter(account => !account.archived)
  if (active.some(account => account.id === linkedAccountId)) return linkedAccountId
  return getMainAccountId(active)
}

function getOccurrenceLinkFields(flow, occurrenceId) {
  return flow === 'out'
    ? { linkedOccurrenceType: 'bill', linkedOccurrenceId: occurrenceId, linkedBillOccurrenceId: occurrenceId }
    : { linkedOccurrenceType: 'income', linkedOccurrenceId: occurrenceId, linkedIncomeOccurrenceId: occurrenceId }
}

export function getLinkedOccurrenceTransaction(transactions, flow, occurrence) {
  const occurrenceId = occurrence.occurrenceId
  const legacyIncomeLink = flow === 'in' ? `${occurrence.id}:${occurrence.scheduledDate ?? occurrence.dueDate}` : null
  return transactions.find(transaction =>
    (transaction.linkedOccurrenceType === (flow === 'out' ? 'bill' : 'income')
      && transaction.linkedOccurrenceId === occurrenceId)
    || (flow === 'out' && transaction.linkedBillOccurrenceId === occurrenceId)
    || (flow === 'in' && transaction.linkedIncomeOccurrenceId === legacyIncomeLink)
    || (flow === 'in' && transaction.linkedIncomeOccurrenceId === occurrenceId)
    || (
      occurrence.transactionId === transaction.id
      && !transaction.unlinkedOccurrenceIds?.includes(occurrenceId)
      && !transaction.unlinkedOccurrenceIds?.includes(legacyIncomeLink)
      && (!transaction.linkedOccurrenceId || transaction.linkedOccurrenceId === occurrenceId)
      && (!transaction.linkedOccurrenceType || transaction.linkedOccurrenceType === (flow === 'out' ? 'bill' : 'income'))
      && (!transaction.linkedBillOccurrenceId || transaction.linkedBillOccurrenceId === occurrenceId)
      && (!transaction.linkedIncomeOccurrenceId || transaction.linkedIncomeOccurrenceId === legacyIncomeLink || transaction.linkedIncomeOccurrenceId === occurrenceId)
    )
  ) ?? null
}

function readAccountDataForMutation(storage) {
  const data = loadSavedAccountData(storage)
  if (!data) throw new Error('No saved account is available for this occurrence.')
  return data
}

export function createOccurrenceTransaction(flow, occurrence, actualDate, storage = localStorage) {
  if (!occurrence.accountId) throw new Error('Choose an associated account before recording this occurrence.')
  if (!actualDate) throw new Error('Choose the actual payment or received date.')
  const data = readAccountDataForMutation(storage)
  const occurrenceId = occurrence.occurrenceId
  const linked = data.transactions.filter(transaction =>
    getLinkedOccurrenceTransaction([transaction], flow, occurrence))
  if (linked.length > 1) throw new Error('This occurrence has multiple linked transactions. Review them before continuing.')
  const existing = linked[0]
  if (existing) return { status: 'linked', transaction: existing }

  const account = data.accounts.find(item => item.id === occurrence.accountId && !item.archived)
  if (!account) throw new Error('The associated account is unavailable or archived.')

  const matches = data.transactions.filter(transaction =>
    transaction.accountId === occurrence.accountId
    && transaction.amount === (flow === 'out' ? -Math.abs(occurrence.amount) : Math.abs(occurrence.amount))
    && !transaction.linkedOccurrenceId
    && !transaction.linkedBillOccurrenceId
    && !transaction.linkedIncomeOccurrenceId
    && (
      (
        transaction.name.trim().toLocaleLowerCase() === occurrence.name.trim().toLocaleLowerCase()
        && transaction.date === actualDate
      )
      || transaction.unlinkedOccurrenceIds?.includes(occurrenceId)
      || transaction.unlinkedOccurrenceIds?.includes(`${occurrence.id}:${occurrence.scheduledDate ?? occurrence.dueDate}`)
    )
  )
  if (matches.length) return { status: 'matches', transactions: matches }

  const id = data.transactions.reduce((max, transaction) => Math.max(max, transaction.id), 0) + 1
  const sequence = data.transactions.reduce(
    (max, transaction) => Math.max(max, transaction.sequence ?? transaction.id),
    0
  ) + 1
  if (!Number.isSafeInteger(id) || !Number.isSafeInteger(sequence)) {
    throw new Error('No safe transaction identifier is available for this occurrence.')
  }
  const linkedFields = getOccurrenceLinkFields(flow, occurrenceId)
  const transaction = {
    id,
    sequence,
    accountId: occurrence.accountId,
    name: occurrence.name,
    amount: flow === 'out' ? -Math.abs(occurrence.amount) : Math.abs(occurrence.amount),
    date: actualDate,
    cleared: false,
    category: getDefaultCategoryForFlow(flow),
    ...getScheduleTransactionCategoryFields(flow, occurrence.category, storage),
    ...linkedFields
  }
  data.transactions.push(transaction)
  saveAccountData(data.accounts, data.transactions, storage)
  return { status: 'created', transaction }
}

export function linkExistingOccurrenceTransaction(flow, occurrence, transactionId, storage = localStorage) {
  const data = readAccountDataForMutation(storage)
  const transaction = data.transactions.find(item => item.id === transactionId)
  if (!transaction) throw new Error('The selected account transaction is unavailable.')

  const signedAmount = flow === 'out' ? -Math.abs(occurrence.amount) : Math.abs(occurrence.amount)
  if (transaction.accountId !== occurrence.accountId || transaction.amount !== signedAmount) {
    throw new Error('The selected transaction does not match this occurrence account and amount.')
  }
  const links = data.transactions.filter(item => getLinkedOccurrenceTransaction([item], flow, occurrence))
  if (links.length > 1) throw new Error('This occurrence has multiple linked transactions. Review them before continuing.')
  const existingLink = links[0]
  if (existingLink && existingLink.id !== transactionId) {
    throw new Error('This occurrence is already linked to a different transaction.')
  }
  const isAlreadyLinked = transaction.linkedOccurrenceType
    || transaction.linkedOccurrenceId
    || transaction.linkedBillOccurrenceId
    || transaction.linkedIncomeOccurrenceId
    || transaction.legacyLinkedIncomeOccurrenceId
  if (isAlreadyLinked) {
    if (getLinkedOccurrenceTransaction([transaction], flow, occurrence)) return transaction
    throw new Error('This account transaction is already linked to another occurrence.')
  }

  transaction.unlinkedOccurrenceIds = (transaction.unlinkedOccurrenceIds ?? [])
    .filter(id => id !== occurrence.occurrenceId && id !== `${occurrence.id}:${occurrence.scheduledDate ?? occurrence.dueDate}`)
  Object.assign(
    transaction,
    getScheduleTransactionCategoryFields(flow, occurrence.category, storage),
    getOccurrenceLinkFields(flow, occurrence.occurrenceId)
  )
  saveAccountData(data.accounts, data.transactions, storage)
  return transaction
}

export function setOccurrenceTransactionCleared(transactionId, cleared, storage = localStorage) {
  const data = readAccountDataForMutation(storage)
  const transaction = data.transactions.find(item => item.id === transactionId)
  if (!transaction) throw new Error('The linked account transaction no longer exists.')
  if (transaction.linkedDebtId != null || transaction.linkedDebtPaymentId != null) {
    return setDebtTransactionCleared(transactionId, cleared, storage)
  }
  if (transaction.cleared !== cleared) {
    transaction.cleared = cleared
    saveAccountData(data.accounts, data.transactions, storage)
  }
  return transaction
}

export function unlinkOccurrenceTransaction(transactionId, storage = localStorage) {
  const data = readAccountDataForMutation(storage)
  const transaction = data.transactions.find(item => item.id === transactionId)
  if (!transaction) throw new Error('The linked account transaction no longer exists.')
  const occurrenceId = transaction.linkedOccurrenceId
    ?? transaction.linkedBillOccurrenceId
    ?? transaction.linkedIncomeOccurrenceId
  if (occurrenceId) {
    transaction.unlinkedOccurrenceIds = [...new Set([
      ...(transaction.unlinkedOccurrenceIds ?? []),
      occurrenceId
    ])]
  }
  delete transaction.linkedOccurrenceType
  delete transaction.linkedOccurrenceId
  delete transaction.linkedBillOccurrenceId
  delete transaction.linkedIncomeOccurrenceId
  delete transaction.legacyLinkedIncomeOccurrenceId
  saveAccountData(data.accounts, data.transactions, storage)
  return transaction
}

export function removeOccurrenceTransaction(flow, occurrence, storage = localStorage) {
  const data = readAccountDataForMutation(storage)
  const transaction = getLinkedOccurrenceTransaction(data.transactions, flow, occurrence)
  if (!transaction) throw new Error('The linked account transaction no longer exists.')

  data.transactions = data.transactions.filter(item => item.id !== transaction.id)
  saveAccountData(data.accounts, data.transactions, storage)
  return transaction
}

export function updateOccurrenceTransaction(transactionId, changes, storage = localStorage) {
  return updateOccurrenceTransactions([transactionId], changes, storage)[0]
}

export function updateOccurrenceTransactions(transactionIds, changes, storage = localStorage) {
  const data = readAccountDataForMutation(storage)
  const transactions = transactionIds.map(transactionId =>
    data.transactions.find(item => item.id === transactionId)
  )
  if (transactions.some(transaction => !transaction)) {
    throw new Error('A linked account transaction no longer exists.')
  }
  if (
    changes.accountId != null
    && !data.accounts.some(account => account.id === changes.accountId && !account.archived)
  ) {
    throw new Error('The selected account is unavailable or archived.')
  }
  let nextSequence = data.transactions.reduce(
    (max, transaction) => Math.max(max, transaction.sequence ?? transaction.id),
    0
  ) + 1
  for (const transaction of transactions) {
    const dateChanged = changes.date && changes.date !== transaction.date
    Object.assign(transaction, changes)
    if (dateChanged) transaction.sequence = nextSequence++
  }
  saveAccountData(data.accounts, data.transactions, storage)
  return transactions
}
