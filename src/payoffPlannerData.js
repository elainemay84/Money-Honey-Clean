export const PAYOFF_PLAN_STORAGE_KEY = 'money-honey-payoff-plan'
const MAX_PROJECTION_MONTHS = 600

const roundCents = amount => Math.round((amount + Number.EPSILON) * 100) / 100

export function isFixedInstallmentDebt(debt) {
  return ['payment-plan', 'pay-in-4'].includes(debt.paymentSchedule?.kind)
    || debt.paymentSchedule?.totalInstallments != null
}

export function getPlannerDebtIssue(debt) {
  if (!Number.isFinite(debt.currentBalance) || debt.currentBalance <= 0) return 'No outstanding balance.'
  if (!Number.isFinite(debt.minimumPayment) || debt.minimumPayment <= 0) return 'A positive minimum payment is required.'
  if (!isFixedInstallmentDebt(debt) && !Number.isFinite(debt.interestRate)) return 'APR is missing; enter an APR or exclude this debt.'
  if (Number.isFinite(debt.interestRate) && debt.interestRate < 0) return 'APR must be zero or more.'
  return ''
}

export function loadPayoffPlan(storage = localStorage) {
  const saved = storage.getItem(PAYOFF_PLAN_STORAGE_KEY)
  if (saved === null) return null
  let plan
  try {
    plan = JSON.parse(saved)
  } catch (error) {
    throw new Error('Saved payoff planner settings could not be read.', { cause: error })
  }
  if (!plan || plan.version !== 1 || typeof plan !== 'object') {
    throw new Error('Saved payoff planner settings have an unsupported format.')
  }
  return plan
}

export function savePayoffPlan(plan, storage = localStorage) {
  const extraMonthlyPayment = Number(plan.extraMonthlyPayment)
  if (!Number.isFinite(extraMonthlyPayment) || extraMonthlyPayment < 0) {
    throw new Error('Enter a valid non-negative monthly extra payment.')
  }
  if (!Array.isArray(plan.debtChoices) || !Array.isArray(plan.customOrder)) {
    throw new Error('Payoff planner debt preferences are invalid.')
  }
  const saved = {
    version: 1,
    method: ['snowball', 'avalanche', 'custom'].includes(plan.method) ? plan.method : 'snowball',
    extraMonthlyPayment: roundCents(extraMonthlyPayment),
    debtChoices: plan.debtChoices.filter(choice =>
      choice && (typeof choice.id === 'number' || typeof choice.id === 'string') && typeof choice.included === 'boolean'
    ),
    customOrder: plan.customOrder.filter(id => typeof id === 'number' || typeof id === 'string')
  }
  storage.setItem(PAYOFF_PLAN_STORAGE_KEY, JSON.stringify(saved))
  return saved
}

function compareDebtId(left, right) {
  return String(left.id).localeCompare(String(right.id), 'en', { numeric: true })
}

function orderDebts(debts, method, customOrder) {
  if (method === 'snowball') {
    return [...debts].sort((a, b) => a.currentBalance - b.currentBalance
      || a.name.localeCompare(b.name) || compareDebtId(a, b))
  }
  if (method === 'avalanche') {
    return [...debts].sort((a, b) => b.interestRate - a.interestRate
      || a.currentBalance - b.currentBalance || a.name.localeCompare(b.name) || compareDebtId(a, b))
  }
  const positions = new Map(customOrder.map((id, index) => [id, index]))
  return [...debts].sort((a, b) =>
    (positions.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (positions.get(b.id) ?? Number.MAX_SAFE_INTEGER)
    || a.name.localeCompare(b.name) || compareDebtId(a, b))
}

function addMonths(date, amount) {
  const result = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + amount, 1))
  const lastDay = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate()
  result.setUTCDate(Math.min(date.getUTCDate(), lastDay))
  return result
}

function payoffDate(debt, months, startDate) {
  const today = new Date(`${startDate}T00:00:00Z`)
  const savedDueDate = /^\d{4}-\d{2}-\d{2}$/.test(debt.nextPaymentDue ?? '')
    ? new Date(`${debt.nextPaymentDue}T00:00:00Z`) : null
  let firstPayment = savedDueDate && savedDueDate >= today
    ? savedDueDate
    : savedDueDate ? addMonths(savedDueDate, 1) : addMonths(today, 1)
  if (!savedDueDate && Number.isInteger(debt.paymentDueDay) && debt.paymentDueDay > 0) {
    const lastDay = new Date(Date.UTC(firstPayment.getUTCFullYear(), firstPayment.getUTCMonth() + 1, 0)).getUTCDate()
    firstPayment.setUTCDate(Math.min(debt.paymentDueDay, lastDay))
  }
  return addMonths(firstPayment, months - 1).toISOString().slice(0, 10)
}

function project(debts, method, extraMonthlyPayment, customOrder, startDate) {
  if (!debts.length) return {
    method, debtFreeDate: null, months: 0, interest: 0, monthlyBudget: 0,
    payoffDates: [], balances: [0], paidOrder: [], paidOff: true
  }
  const rows = debts.map(debt => ({
    debt,
    balance: roundCents(debt.currentBalance),
    minimumPayment: roundCents(debt.minimumPayment),
    rate: isFixedInstallmentDebt(debt) ? 0 : debt.interestRate,
    interest: 0,
    payoffMonth: null
  }))
  const ordered = orderDebts(rows.map(row => row.debt), method, customOrder)
  const positions = new Map(ordered.map((debt, index) => [debt.id, index]))
  const rowOrder = [...rows].sort((a, b) => positions.get(a.debt.id) - positions.get(b.debt.id))
  const monthlyBudget = roundCents(rows.reduce((sum, row) => sum + row.minimumPayment, extraMonthlyPayment))
  const balances = [roundCents(rows.reduce((sum, row) => sum + row.balance, 0))]

  for (let month = 1; month <= MAX_PROJECTION_MONTHS; month += 1) {
    for (const row of rows) {
      if (row.balance <= 0) continue
      const interest = roundCents(row.balance * row.rate / 1200)
      row.balance = roundCents(row.balance + interest)
      row.interest = roundCents(row.interest + interest)
    }

    let remainingBudget = monthlyBudget
    for (const row of rows) {
      if (row.balance <= 0) continue
      const payment = Math.min(row.balance, row.minimumPayment)
      row.balance = roundCents(Math.max(0, row.balance - payment))
      remainingBudget = roundCents(remainingBudget - payment)
      if (row.balance === 0 && row.payoffMonth === null) row.payoffMonth = month
    }

    for (const row of rowOrder) {
      if (remainingBudget <= 0) break
      if (row.balance <= 0) continue
      const payment = Math.min(row.balance, remainingBudget)
      row.balance = roundCents(Math.max(0, row.balance - payment))
      remainingBudget = roundCents(remainingBudget - payment)
      if (row.balance === 0 && row.payoffMonth === null) row.payoffMonth = month
    }

    const total = roundCents(rows.reduce((sum, row) => sum + row.balance, 0))
    balances.push(total)
    if (total === 0) {
      const payoffDates = rows.map(row => ({
        id: row.debt.id,
        name: row.debt.name,
        date: payoffDate(row.debt, row.payoffMonth, startDate),
        month: row.payoffMonth
      }))
      const paidOrder = [...payoffDates].sort((a, b) => a.month - b.month
        || positions.get(a.id) - positions.get(b.id))
      return {
        method, debtFreeDate: paidOrder.at(-1)?.date ?? null, months: month,
        interest: roundCents(rows.reduce((sum, row) => sum + row.interest, 0)),
        monthlyBudget, payoffDates, balances, paidOrder, paidOff: true
      }
    }
  }

  return {
    method, debtFreeDate: null, months: null,
    interest: roundCents(rows.reduce((sum, row) => sum + row.interest, 0)),
    monthlyBudget, payoffDates: [], balances, paidOrder: [], paidOff: false
  }
}

export function calculatePayoffProjections({
  debts,
  extraMonthlyPayment = 0,
  method = 'snowball',
  customOrder = [],
  startDate = new Date().toISOString().slice(0, 10)
}) {
  const included = debts.filter(debt => !getPlannerDebtIssue(debt))
  const excluded = debts.filter(debt => getPlannerDebtIssue(debt))
  const extra = Number(extraMonthlyPayment)
  if (!Number.isFinite(extra) || extra < 0) throw new Error('Enter a valid non-negative monthly extra payment.')
  const snowball = project(included, 'snowball', extra, customOrder, startDate)
  const avalanche = project(included, 'avalanche', extra, customOrder, startDate)
  const custom = project(included, 'custom', extra, customOrder, startDate)
  const baseline = project(included, 'minimums', 0, customOrder, startDate)
  const selected = method === 'avalanche' ? avalanche : method === 'custom' ? custom : snowball
  return {
    included, excluded, snowball, avalanche, custom, baseline, selected,
    interestSavings: baseline.paidOff && selected.paidOff
      ? roundCents(baseline.interest - selected.interest) : null
  }
}
