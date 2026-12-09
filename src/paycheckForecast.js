import { calculateAccountBalances } from './accountBalances.js'
import { getMainAccountId } from './accountStorage.js'
import {
  getOutstandingBillOccurrences,
  getIncomeOccurrencesInRange,
  getPaySchedulePeriod
} from './billData.js'
import { getDebtForecastBills } from './debtData.js'
import { isTransferTransaction } from './transactionRules.js'

const FORECAST_HORIZON_DAYS = 731
const DAY_MS = 24 * 60 * 60 * 1000

function addDays(date, days) {
  const value = new Date(`${date}T00:00:00Z`)
  value.setUTCDate(value.getUTCDate() + days)
  return value.toISOString().slice(0, 10)
}

function isSpendingAccount(account) {
  const type = String(account.type ?? 'Other').toLowerCase()
  return !account.archived
    && ['checking', 'savings', 'cash', 'other'].includes(type)
}

function sumAmounts(items) {
  return items.reduce((total, item) => total + Math.round(Number(item.amount || 0) * 100), 0) / 100
}

function dateFromParts(year, monthIndex, day) {
  const lastDay = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate()
  return new Date(Date.UTC(year, monthIndex, Math.min(day, lastDay)))
}

function normalizeScheduleAnchor(schedule, searchStart) {
  if (schedule.frequency === 'one-time') return schedule
  const anchor = new Date(`${schedule.dueDate}T00:00:00Z`)
  const start = new Date(`${searchStart}T00:00:00Z`)
  if (!Number.isFinite(anchor.getTime()) || !Number.isFinite(start.getTime())) return schedule
  const intervalDays = {
    weekly: 7,
    biweekly: 14
  }[schedule.frequency] ?? (schedule.frequency === 'interval' ? Number(schedule.intervalDays) : null)
  let shiftedAnchor
  if (Number.isInteger(intervalDays) && intervalDays > 0) {
    const intervals = Math.max(0, Math.ceil((anchor.getTime() - start.getTime()) / (intervalDays * DAY_MS)))
    shiftedAnchor = new Date(anchor.getTime() - intervals * intervalDays * DAY_MS)
  } else {
    shiftedAnchor = dateFromParts(
      start.getUTCFullYear(),
      start.getUTCMonth() - 36,
      anchor.getUTCDate()
    )
  }
  return { ...schedule, dueDate: shiftedAnchor.toISOString().slice(0, 10) }
}

function isPaycheckTransaction(transaction) {
  return transaction.category === 'Paycheck'
    && (transaction.categoryType == null || transaction.categoryType === 'income')
    && Number(transaction.amount) > 0
}

function isForecastAccountTransaction(transaction, accounts) {
  const account = accounts.find(item => item.id === transaction.accountId)
  return Boolean(account
    && transaction.date >= (account.openingDate ?? '0000-01-01')
    && !isTransferTransaction(transaction))
}

function inferNextPayday(paydayDates) {
  if (paydayDates.length < 2) return null
  const last = paydayDates.at(-1)
  const previous = paydayDates.at(-2)
  const daysBetween = Math.round(
    (new Date(`${last}T00:00:00Z`) - new Date(`${previous}T00:00:00Z`)) / DAY_MS
  )
  if (daysBetween === 7 || daysBetween === 14) return addDays(last, daysBetween)
  if (daysBetween >= 28 && daysBetween <= 31) {
    const date = new Date(`${last}T00:00:00Z`)
    return dateFromParts(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate())
      .toISOString().slice(0, 10)
  }
  return null
}

function roundMoney(value) {
  return Math.round(value * 100) / 100
}

export function calculatePayPeriodForecast({
  accounts = [],
  transactions = [],
  incomes = [],
  today
}) {
  const spendingAccounts = accounts.filter(isSpendingAccount)
  const mainAccountId = getMainAccountId(accounts)
  const mainAccount = accounts.find(account => account.id === mainAccountId)
  const activeIncomeSchedules = incomes.filter(income =>
    !income.archived && income.active !== false
    && (income.accountId == null || spendingAccounts.some(account => account.id === income.accountId))
  )
  const historyStart = addDays(today, -FORECAST_HORIZON_DAYS)
  const historyEnd = addDays(today, FORECAST_HORIZON_DAYS)
  const paycheckSchedules = activeIncomeSchedules.filter(income =>
    income.category === 'Paycheck'
  )
  const paydayOccurrences = getIncomeOccurrencesInRange(
    paycheckSchedules.map(schedule => normalizeScheduleAnchor(schedule, historyStart)),
    historyStart,
    historyEnd,
    transactions
  )
  const validTransactions = transactions.filter(transaction =>
    isPaycheckTransaction(transaction)
    && isForecastAccountTransaction(transaction, spendingAccounts)
  )
  const paycheckDates = [...new Set([
    ...validTransactions.map(transaction => transaction.date),
    ...paydayOccurrences.map(occurrence =>
      occurrence.linkedTransaction?.date ?? occurrence.dueDate
    )
  ])].filter(date => /^\d{4}-\d{2}-\d{2}$/.test(date)).sort()
  const startDate = paycheckDates.filter(date => date <= today).at(-1) ?? null
  const nextPayday = paycheckDates.find(date => date > today)
    ?? inferNextPayday(paycheckDates.filter(date => date <= today))

  if (!startDate || !nextPayday || !mainAccount) {
    return {
      hasPayPeriod: false,
      startDate,
      endDate: null,
      nextPayday: null,
      message: !mainAccount
        ? 'Choose a Main Account to see a pay-period forecast.'
        : 'Paycheck dates are not clear yet. Add Paycheck-category transaction history or a recurring Paycheck income schedule.'
    }
  }

  const endDate = addDays(nextPayday, -1)
  const referenceDate = mainAccount.openingDate ?? '0000-01-01'
  const registerTransactions = transactions.filter(transaction =>
    transaction.accountId === mainAccount.id && transaction.date < nextPayday)
  const balances = calculateAccountBalances(
    Number(mainAccount.openingBalance || 0), registerTransactions, 'asc', referenceDate
  )
  const eligibleTransactions = registerTransactions.filter(transaction => transaction.date >= referenceDate)
  const periodIncoming = sumAmounts(eligibleTransactions.filter(transaction =>
    transaction.date >= startDate && transaction.amount > 0
    && transaction.categoryType !== 'expense' && !isTransferTransaction(transaction)))
  const pendingOutgoing = -sumAmounts(eligibleTransactions.filter(transaction =>
    !transaction.cleared && transaction.amount < 0))
  const projectedRemainingFunds = roundMoney(balances.available)
  const activity = eligibleTransactions
    .filter(transaction => transaction.date >= startDate || !transaction.cleared)
    .map(transaction => ({
      id: transaction.id,
      date: transaction.date,
      name: transaction.name || 'Transaction',
      amount: Number(transaction.amount || 0),
      cleared: Boolean(transaction.cleared)
    }))
    .sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id)

  return {
    hasPayPeriod: true,
    startDate,
    endDate,
    nextPayday,
    periodIncoming,
    pendingOutgoing,
    projectedRemainingFunds,
    activity
  }
}

function getAvailableFunds(accounts, transactions, today) {
  return Math.round(accounts
    .filter(isSpendingAccount)
    .reduce((total, account) => {
      const accountTransactions = transactions.filter(
        transaction => transaction.accountId === account.id && transaction.date <= today
      )
      const balance = calculateAccountBalances(
        Number(account.openingBalance || 0),
        accountTransactions,
        'asc',
        account.openingDate ?? '0000-01-01'
      )
      return total + Math.round(balance.available * 100)
    }, 0)) / 100
}

function belongsToForecast(occurrence, accounts) {
  return occurrence.accountId == null || accounts.some(account => account.id === occurrence.accountId)
}

function isIncludedTransaction(transaction, accounts, endDate) {
  const account = accounts.find(account => account.id === transaction.accountId)
  return Boolean(account && transaction.date >= (account.openingDate ?? '0000-01-01')
    && transaction.date <= endDate)
}

function unrepresentedBillAmount(occurrence, accounts, endDate) {
  const transaction = occurrence.linkedTransaction
  const reflected = transaction && isIncludedTransaction(transaction, accounts, endDate)
    ? Math.max(0, -transaction.amount) : 0
  return Math.max(0, Math.round((Math.abs(occurrence.amount) - reflected) * 100)) / 100
}

function isAllowanceAccount(account) {
  const type = String(account.type ?? '').toLowerCase()
  return type.includes('checking') || type.includes('cash') || type === 'other'
}

export function calculateCashFlowSafety({
  accounts = [],
  transactions = [],
  bills = [],
  incomes = [],
  today,
  forecastEndDate
}) {
  if (!forecastEndDate) return null
  const spendingAccounts = accounts.filter(isSpendingAccount)
  if (!spendingAccounts.length) return null
  const activeIncomeSchedules = incomes.filter(income =>
    !income.archived && income.active !== false
  )
  const incomeOccurrences = getIncomeOccurrencesInRange(
    activeIncomeSchedules,
    today,
    forecastEndDate,
    transactions
  )
  const billOccurrences = getOutstandingBillOccurrences(
    bills,
    today,
    forecastEndDate,
    transactions
  )
  const accountBalances = new Map()
  const events = new Map()

  for (const account of spendingAccounts) {
    const openingDate = account.openingDate ?? '0000-01-01'
    const balance = Number(account.openingBalance || 0) + transactions
      .filter(transaction =>
        transaction.accountId === account.id
        && transaction.date >= openingDate
        && transaction.date <= today
      )
      .reduce((total, transaction) => total + Number(transaction.amount || 0), 0)
    accountBalances.set(account.id, balance)
  }

  function addEvent(date, accountId, amount, priority, sequence = 0) {
    if (!accountBalances.has(accountId)) return
    if (!events.has(date)) events.set(date, [])
    events.get(date).push({ accountId, amount, priority, sequence })
  }

  for (const transaction of transactions) {
    if (transaction.date > today && isIncludedTransaction(transaction, spendingAccounts, forecastEndDate)) {
      addEvent(transaction.date, transaction.accountId, Number(transaction.amount || 0), 1, transaction.sequence ?? transaction.id)
    }
  }
  for (const occurrence of billOccurrences) {
    if (!occurrence.skipped) {
      const amount = unrepresentedBillAmount(occurrence, spendingAccounts, forecastEndDate)
      addEvent(occurrence.dueDate < today ? today : occurrence.dueDate, occurrence.accountId, -amount, 0)
    }
  }
  for (const occurrence of incomeOccurrences) {
    if (!occurrence.linkedTransaction && !occurrence.legacyReceived) {
      addEvent(occurrence.dueDate, occurrence.accountId, Math.abs(occurrence.amount), 2)
    }
  }

  const minimumBalances = new Map(accountBalances)
  const minimumBalanceDates = new Map(
    [...accountBalances.keys()].map(accountId => [accountId, today])
  )
  const dates = [...events.keys()].sort()
  for (const date of dates) {
    const dateEvents = [...events.get(date)].sort((a, b) =>
      a.priority - b.priority || a.sequence - b.sequence
    )
    for (const event of dateEvents) {
      const nextBalance = accountBalances.get(event.accountId) + event.amount
      accountBalances.set(event.accountId, nextBalance)
      const previousMinimum = minimumBalances.get(event.accountId)
      minimumBalances.set(event.accountId, Math.min(previousMinimum, nextBalance))
      if (nextBalance < previousMinimum) {
        minimumBalanceDates.set(event.accountId, date)
      }
    }
  }

  const minimumValues = [...minimumBalances.values()]
  const hasNegativeBalance = minimumValues.some(balance => balance < 0)
  const allowanceBalances = spendingAccounts
    .filter(isAllowanceAccount)
    .map(account => minimumBalances.get(account.id))
  const unassignedBills = billOccurrences.filter(occurrence =>
    occurrence.accountId == null && !occurrence.skipped
  ).map(occurrence => ({
    amount: unrepresentedBillAmount(occurrence, spendingAccounts, forecastEndDate)
  }))
  const safetyCapacity = hasNegativeBalance
    ? 0
    : Math.max(0, allowanceBalances.reduce((total, balance) => total + Math.max(0, balance), 0)
      - sumAmounts(unassignedBills))

  const lowestAccount = [...minimumBalances.entries()]
    .sort(([, first], [, second]) => first - second)[0]?.[0]
  const lowestAccountDetails = spendingAccounts.find(account => account.id === lowestAccount)
  return {
    minimumBalances: Object.fromEntries(minimumBalances),
    lowestProjectedBalance: Math.min(...minimumValues),
    lowestProjectedAccountId: lowestAccount ?? null,
    lowestProjectedAccountName: lowestAccountDetails?.name ?? null,
    lowestProjectedBalanceDate: lowestAccount == null
      ? null
      : minimumBalanceDates.get(lowestAccount) ?? null,
    safetyCapacity
  }
}

export function calculatePaycheckForecast({
  accounts = [],
  transactions = [],
  bills = [],
  debts = [],
  incomes = [],
  paySchedule = null,
  today,
  forecastEndDate
}) {
  const spendingAccounts = accounts.filter(isSpendingAccount)
  const forecastBills = getDebtForecastBills(bills, debts, transactions)
  const activeIncomeSchedules = incomes.filter(income =>
    !income.archived && income.active !== false
  )
  const searchEndDate = addDays(today, FORECAST_HORIZON_DAYS)
  const incomeSearch = getIncomeOccurrencesInRange(
    activeIncomeSchedules,
    today,
    searchEndDate,
    transactions
  ).filter(occurrence => belongsToForecast(occurrence, spendingAccounts))
  const nextPayday = getPaySchedulePeriod(paySchedule, today)?.endDate
    ?? incomeSearch.find(occurrence => occurrence.dueDate >= today)?.dueDate ?? null
  const endpoint = forecastEndDate ?? nextPayday
  const availableFunds = getAvailableFunds(spendingAccounts, transactions, today)
  const cashFlowSafety = calculateCashFlowSafety({
    accounts,
    transactions,
    bills: forecastBills,
    incomes: activeIncomeSchedules,
    today,
    forecastEndDate: endpoint
  })

  if (!endpoint) {
    return {
      hasIncomeSchedule: activeIncomeSchedules.length > 0,
      nextPayday: null,
      startDate: today,
      endDate: null,
      availableFunds,
      upcomingIncome: 0,
      nextPaydayIncome: 0,
      scheduledBills: 0,
      projectedRemainingFunds: availableFunds,
      cashFlowSafety
    }
  }

  const incomeOccurrences = getIncomeOccurrencesInRange(
    activeIncomeSchedules,
    today,
    endpoint,
    transactions
  )
  const futureTransactions = transactions.filter(transaction =>
    transaction.date > today && isIncludedTransaction(transaction, spendingAccounts, endpoint)
  )
  const expectedIncome = incomeOccurrences.filter(occurrence =>
    !occurrence.linkedTransaction && !occurrence.legacyReceived
    && belongsToForecast(occurrence, spendingAccounts)
  )
  const upcomingIncome = sumAmounts([
    ...futureTransactions.filter(transaction => transaction.amount > 0),
    ...expectedIncome
  ])
  const nextPaydayIncome = sumAmounts([
    ...futureTransactions.filter(transaction => transaction.amount > 0 && transaction.date === nextPayday),
    ...expectedIncome.filter(occurrence => occurrence.dueDate === nextPayday)
  ])
  const billOccurrences = getOutstandingBillOccurrences(forecastBills, today, endpoint, transactions)
  const scheduledBills = sumAmounts([
    ...futureTransactions.filter(transaction => transaction.amount < 0)
      .map(transaction => ({ amount: -transaction.amount })),
    ...billOccurrences.filter(occurrence =>
      !occurrence.skipped && belongsToForecast(occurrence, spendingAccounts)
    ).map(occurrence => ({ amount: unrepresentedBillAmount(occurrence, spendingAccounts, endpoint) }))
  ])

  return {
    hasIncomeSchedule: activeIncomeSchedules.length > 0,
    nextPayday,
    startDate: today,
    endDate: endpoint,
    availableFunds,
    upcomingIncome,
    nextPaydayIncome,
    scheduledBills,
    projectedRemainingFunds: Math.round((availableFunds + upcomingIncome - scheduledBills) * 100) / 100,
    cashFlowSafety
  }
}
