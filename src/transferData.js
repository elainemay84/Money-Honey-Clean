import { loadSavedAccountData, saveAccountData } from './accountStorage.js'
import { getNextTransactionSequence } from './accountBalances.js'
import { BILL_STORAGE_KEY, loadBillData } from './billData.js'
import { loadDebts } from './debtData.js'
import { isScheduleDate } from './debtSchedule.js'

export function getTransferPair(transactions, transaction) {
  if (!transaction.transferId) throw new Error('This transfer has no pair identifier. Review it before changing it.')
  const pair = transactions.filter(item => item.transferId === transaction.transferId)
  if (pair.length !== 2 || pair[0].accountId === pair[1].accountId
    || !pair.some(item => item.amount < 0) || !pair.some(item => item.amount > 0)
    || pair[0].amount !== -pair[1].amount) {
    throw new Error('This transfer pair is incomplete or inconsistent. Review it before changing it.')
  }
  return pair
}

function assertUnlinked(pair, storage) {
  const accountData = loadSavedAccountData(storage)
  if (pair.some(item => !accountData?.accounts.some(account => account.id === item.accountId))) {
    throw new Error('This transfer references a missing account. Review it before changing it.')
  }
  const billData = storage.getItem(BILL_STORAGE_KEY) === null
    ? { bills: [], incomes: [] } : loadBillData([], storage)
  const debts = loadDebts(storage)
  if (pair.some(item => item.linkedDebtId != null || item.linkedDebtPaymentId != null
    || item.linkedOccurrenceType || item.linkedOccurrenceId || item.linkedBillOccurrenceId
    || item.linkedIncomeOccurrenceId || item.legacyLinkedIncomeOccurrenceId
    || debts.some(debt => debt.paymentHistory.some(payment => payment.transactionId === item.id))
    || [...billData.bills, ...billData.incomes].some(schedule =>
      schedule.paymentHistory?.some(entry => entry.transactionId === item.id)))) {
    throw new Error('This transfer is linked to other financial records. Review its links before changing it.')
  }
}

function validateAmountAndDate(amount, date) {
  if (!Number.isFinite(amount) || amount <= 0 || !isScheduleDate(date)) {
    throw new Error('Enter a positive transfer amount and a valid date.')
  }
}

export function createTransfer({ fromAccountId, toAccountId, amount, date, name, cleared, notes }, storage) {
  validateAmountAndDate(amount, date)
  if (typeof name !== 'string' || !name.trim()) throw new Error('Enter a transfer description.')
  const data = loadSavedAccountData(storage)
  const from = data?.accounts.find(account => account.id === fromAccountId && !account.archived)
  const to = data?.accounts.find(account => account.id === toAccountId && !account.archived)
  if (!from || !to || from.id === to.id) throw new Error('Choose two different active accounts for the transfer.')
  const transferId = `transfer:${crypto.randomUUID()}`
  if (data.transactions.some(item => item.transferId === transferId)) throw new Error('Transfer identifier already exists. Try again.')
  const id = data.transactions.reduce((max, item) => Math.max(max, item.id), 0) + 1
  const sequence = getNextTransactionSequence(data.transactions)
  if (!Number.isSafeInteger(id + 1) || !Number.isSafeInteger(sequence + 1)) {
    throw new Error('No safe transaction identifiers are available for this transfer.')
  }
  const common = { name: name.trim(), date, transferId, type: 'transfer', ...(notes ? { notes } : {}) }
  const outgoing = { ...common, id, sequence, accountId: from.id, amount: -amount, cleared: Boolean(cleared ?? from.defaultCleared),
    categoryType: 'expense' }
  const incoming = { ...common, id: id + 1, sequence: sequence + 1, accountId: to.id, amount,
    cleared: Boolean(to.defaultCleared), categoryType: 'income' }
  saveAccountData(data.accounts, [...data.transactions, outgoing, incoming], storage)
  return outgoing
}

export function updateTransfer(transactionId, expectedPair, changes, storage) {
  const data = loadSavedAccountData(storage)
  const transaction = data?.transactions.find(item => item.id === transactionId)
  if (!transaction) throw new Error('This transfer no longer exists.')
  const pair = getTransferPair(data.transactions, transaction)
  if (JSON.stringify(pair) !== expectedPair) throw new Error('This transfer changed. Reopen it before editing.')
  assertUnlinked(pair, storage)
  validateAmountAndDate(changes.amount, changes.date)
  if (changes.name !== undefined && (typeof changes.name !== 'string' || !changes.name.trim())) {
    throw new Error('Enter a transfer description.')
  }
  const nextSequence = getNextTransactionSequence(data.transactions)
  const dateChanged = transaction.date !== changes.date
  if (dateChanged && !Number.isSafeInteger(nextSequence + 1)) {
    throw new Error('No safe transaction sequence is available for this transfer.')
  }
  let offset = 0
  const transactions = data.transactions.map(item => {
    if (item.transferId !== transaction.transferId) return item
    const changedDate = dateChanged && item.date !== changes.date
    return {
      ...item,
      ...(item.id === transactionId && changes.name !== undefined ? { name: changes.name } : {}),
      amount: item.amount < 0 ? -changes.amount : changes.amount,
      date: changedDate ? changes.date : item.date,
      ...(changedDate ? { sequence: nextSequence + offset++ } : {})
    }
  })
  saveAccountData(data.accounts, transactions, storage)
  return transactions.find(item => item.id === transactionId)
}

export function deleteTransfer(transactionId, expectedPair, storage) {
  const data = loadSavedAccountData(storage)
  const transaction = data?.transactions.find(item => item.id === transactionId)
  if (!transaction) throw new Error('This transfer no longer exists.')
  const pair = getTransferPair(data.transactions, transaction)
  if (JSON.stringify(pair) !== expectedPair) throw new Error('This transfer changed. Reopen it before deleting.')
  assertUnlinked(pair, storage)
  saveAccountData(data.accounts, data.transactions.filter(item => item.transferId !== transaction.transferId), storage)
}
