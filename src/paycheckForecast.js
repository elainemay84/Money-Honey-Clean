import { calculateAccountBalances } from './accountBalances.js'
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

function hasOccurrenceLink(transaction) {
  return Boolean(
    transaction.linkedOccurrenceId
    || transaction.linkedBillOccurrenceId
    || transaction.linkedIncomeOccurrenceId
    || transaction.linkedOccurrenceType
  )
}

function matchesUnlinkedOccurrenceTransaction(occurrence, transaction, flow) {
  const expectedAmount = Math.round(Math.abs(Number(occurrence.amount || 0)) * 100)
  const transactionAmount = Math.round(Math.abs(Number(transaction.amount || 0)) * 100)
  const expectedSign = flow === 'in' ? transaction.amount > 0 : transaction.amount < 0
  if (!expectedSign || !transactionAmount || transaction.date !== occurrence.dueDate) return false
  if (occurrence.accountId != null && transaction.accountId !== occurrence.accountId) return false
  if (transaction.unlinkedOccurrenceIds?.includes(occurrence.occurrenceId)) return false
  if (hasOccurrenceLink(transaction)) return false
  const sameName = String(transaction.name ?? '').trim().toLowerCase()
    === String(occurrence.name ?? '').trim().toLowerCase()
  const sameCategory = occurrence.category
    && transaction.category === occurrence.category
  return sameName || (sameCategory && expectedAmount === transactionAmount)
}

function getRepresentingTransactions(occurrence, transactions, flow, usedTransactionIds) {
  const linked = occurrence.linkedTransaction
  const candidates = linked
    ? [linked]
    : transactions.filter(transaction =>
      !usedTransactionIds.has(transaction.id)
      && matchesUnlinkedOccurrenceTransaction(occurrence, transaction, flow)
    )
  const representing = candidates.filter(transaction => !usedTransactionIds.has(transaction.id))
  representing.forEach(transaction => usedTransactionIds.add(transaction.id))
  return representing
}

function roundMoney(value) {
  return Math.round(value * 100) / 100
}

export function calculatePayPeriodForecast({
  accounts = [],
  transactions = [],
  bills = [],
  debts = [],
  incomes = [],
  today
}) {
  const spendingAccounts = accounts.filter(isSpendingAccount)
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

  if (!startDate || !nextPayday || !spendingAccounts.length) {
    return {
      hasPayPeriod: false,
      startDate,
      endDate: null,
      nextPayday: null,
      message: !spendingAccounts.length
        ? 'Add an active cash account to see a pay-period forecast.'
        : 'Paycheck dates are not clear yet. Add Paycheck-category transaction history or a recurring Paycheck income schedule.'
    }
  }

  const endDate = addDays(nextPayday, -1)
  const includedTransactions = transactions.filter(transaction =>
    transaction.date >= startDate
    && transaction.date <= endDate
    && isForecastAccountTransaction(transaction, spendingAccounts)
  )
  const openingFunds = roundMoney(spendingAccounts.reduce((total, account) => {
    const balanceBeforePeriod = transactions
      .filter(transaction =>
        transaction.accountId === account.id
        && transaction.date >= (account.openingDate ?? '0000-01-01')
        && transaction.date < startDate
        && !isTransferTransaction(transaction)
      )
      .reduce((balance, transaction) => balance + Number(transaction.amount || 0), Number(account.openingBalance || 0))
    return total + balanceBeforePeriod
  }, 0))
  const actualStartingPaychecks = includedTransactions
    .filter(transaction => transaction.date === startDate && isPaycheckTransaction(transaction))
  const startingPaycheckIds = new Set(actualStartingPaychecks.map(transaction => transaction.id))
  const startingPaycheck = roundMoney(actualStartingPaychecks.reduce(
    (total, transaction) => total + Number(transaction.amount || 0), 0
  ))
  const additionalIncomeTransactions = includedTransactions.filter(transaction =>
    Number(transaction.amount) > 0 && !startingPaycheckIds.has(transaction.id)
  )
  const outgoingTransactions = roundMoney(includedTransactions
    .filter(transaction => Number(transaction.amount) < 0)
    .reduce((total, transaction) => total + Math.abs(Number(transaction.amount)), 0))

  const paycheckScheduleIds = new Set(paycheckSchedules.map(schedule => schedule.id))
  const incomeOccurrences = [
    ...getIncomeOccurrencesInRange(
      paycheckSchedules.map(schedule => normalizeScheduleAnchor(schedule, startDate)),
      startDate,
      endDate,
      transactions
    ),
    ...getIncomeOccurrencesInRange(
      activeIncomeSchedules.filter(schedule => !paycheckScheduleIds.has(schedule.id)),
      startDate,
      endDate,
      transactions
    )
  ].filter(occurrence => belongsToForecast(occurrence, spendingAccounts))
  const usedIncomeTransactions = new Set()
  let scheduledStartingPaycheck = 0
  let scheduledAdditionalIncome = 0
  const activity = includedTransactions.map(transaction => ({
    date: transaction.date,
    name: transaction.name || 'Transaction',
    amount: Number(transaction.amount || 0),
    kind: isPaycheckTransaction(transaction) && transaction.date === startDate
      ? 'starting-paycheck'
      : Number(transaction.amount) >= 0 ? 'income' : 'expense'
  }))

  for (const occurrence of incomeOccurrences) {
    const matched = getRepresentingTransactions(
      occurrence,
      transactions,
      'in',
      usedIncomeTransactions
    )
    const alreadyRepresented = matched.length > 0 || occurrence.legacyReceived
    if (alreadyRepresented) continue
    const amount = Math.abs(Number(occurrence.amount || 0))
    if (occurrence.category === 'Paycheck' && occurrence.dueDate === startDate) {
      scheduledStartingPaycheck += amount
      activity.push({
        date: occurrence.dueDate,
        name: `Expected ${occurrence.name}`,
        amount,
        kind: 'starting-paycheck'
      })
    } else {
      scheduledAdditionalIncome += amount
      activity.push({
        date: occurrence.dueDate,
        name: `Expected ${occurrence.name}`,
        amount,
        kind: 'scheduled-income'
      })
    }
  }

  const forecastBills = getDebtForecastBills(bills, debts)
  const billOccurrences = getOutstandingBillOccurrences(
    forecastBills,
    startDate,
    endDate,
    transactions
  ).filter(occurrence => belongsToForecast(occurrence, spendingAccounts))
  const usedBillTransactions = new Set()
  let scheduledBills = 0
  for (const occurrence of billOccurrences) {
    if (occurrence.skipped) continue
    const representingTransactions = getRepresentingTransactions(
      occurrence,
      transactions,
      'out',
      usedBillTransactions
    )
    const reflected = representingTransactions
      .filter(transaction => transaction.date < nextPayday
        && isForecastAccountTransaction(transaction, spendingAccounts))
      .reduce((total, transaction) => total + Math.max(0, -Number(transaction.amount || 0)), 0)
    const remaining = roundMoney(Math.max(0, Math.abs(Number(occurrence.amount || 0)) - reflected))
    if (!remaining) continue
    scheduledBills = roundMoney(scheduledBills + remaining)
    activity.push({
      date: occurrence.dueDate,
      name: `${occurrence.name} · scheduled`,
      amount: -remaining,
      kind: 'scheduled-expense'
    })
  }

  const additionalIncome = roundMoney(
    additionalIncomeTransactions.reduce((total, transaction) => total + Number(transaction.amount || 0), 0)
    + scheduledAdditionalIncome
  )
  const totalStartingFunds = roundMoney(openingFunds + startingPaycheck + scheduledStartingPaycheck)
  const projectedRemainingFunds = roundMoney(
    totalStartingFunds + additionalIncome - outgoingTransactions - scheduledBills
  )
  activity.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name))

  return {
    hasPayPeriod: true,
    startDate,
    endDate,
    nextPayday,
    openingFunds,
    startingPaycheck: roundMoney(startingPaycheck + scheduledStartingPaycheck),
    startingFunds: totalStartingFunds,
    additionalIncome,
    outgoingTransactions,
    scheduledBills,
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
  const forecastBills = getDebtForecastBills(bills, debts)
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
