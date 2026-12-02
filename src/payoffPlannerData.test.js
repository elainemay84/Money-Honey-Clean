import assert from 'node:assert/strict'
import test from 'node:test'
import {
  calculatePayoffProjections,
  getPlannerDebtIssue,
  isFixedInstallmentDebt,
  loadPayoffPlan,
  savePayoffPlan
} from './payoffPlannerData.js'

function debt(id, currentBalance, interestRate, minimumPayment, changes = {}) {
  return {
    id, name: `Debt ${id}`, currentBalance, interestRate, minimumPayment,
    nextPaymentDue: '2027-01-15', ...changes
  }
}

const projection = (debts, changes = {}) => calculatePayoffProjections({
  debts, startDate: '2026-12-01', ...changes
})

test('snowball and avalanche prioritize balance and APR respectively', () => {
  const result = projection([
    debt(1, 500, 5, 50),
    debt(2, 1000, 25, 50)
  ], { extraMonthlyPayment: 100 })
  assert.equal(result.snowball.paidOrder[0].id, 1)
  assert.equal(result.avalanche.paidOrder[0].id, 2)
})

test('one monthly extra pool is shared across ten selected debts', () => {
  const debts = Array.from({ length: 10 }, (_, index) => debt(index + 1, 1000, 0, 10))
  const result = projection(debts, { extraMonthlyPayment: 100 })

  assert.equal(result.selected.monthlyBudget, 200)
  assert.equal(result.selected.balances[1], 9800)
})

test('unused extra rolls to the next priority debt in the same month', () => {
  const result = projection([
    debt(1, 50, 0, 10),
    debt(2, 500, 0, 10)
  ], { extraMonthlyPayment: 100, method: 'custom', customOrder: [1, 2] })

  assert.equal(result.selected.payoffDates.find(item => item.id === 1).month, 1)
  assert.equal(result.selected.balances[1], 430)
})

test('custom payoff order is followed and freed minimum payments roll forward', () => {
  const result = projection([
    debt(1, 100, 0, 100),
    debt(2, 300, 0, 50)
  ], { extraMonthlyPayment: 0, method: 'custom', customOrder: [2, 1] })
  assert.equal(result.custom.paidOrder[0].id, 1)
  assert.equal(result.custom.payoffDates.find(item => item.id === 2).month, 3)
  assert.deepEqual(result.custom.balances, [400, 250, 100, 0])
})

test('custom payoff uses the selected priority order for the shared extra pool', () => {
  const result = projection([
    debt(1, 1000, 0, 10),
    debt(2, 100, 0, 10)
  ], { extraMonthlyPayment: 100, method: 'custom', customOrder: [1, 2] })

  assert.equal(result.custom.payoffDates.find(item => item.id === 2).month, 10)
  assert.equal(result.snowball.payoffDates.find(item => item.id === 2).month, 1)
})

test('more extra payment shortens a payoff and zero APR accrues no interest', () => {
  const debts = [debt(1, 1200, 0, 100)]
  const ordinary = projection(debts, { extraMonthlyPayment: 0 })
  const accelerated = projection(debts, { extraMonthlyPayment: 100 })
  assert.equal(ordinary.selected.interest, 0)
  assert.ok(accelerated.selected.months < ordinary.selected.months)
})

test('missing APR is flagged and fixed installment plans do not accrue interest', () => {
  const missingApr = debt(1, 500, null, 50)
  const fixedPlan = debt(2, 500, null, 50, {
    paymentSchedule: { kind: 'payment-plan', totalInstallments: 10 }
  })
  assert.match(getPlannerDebtIssue(missingApr), /APR is missing/)
  assert.equal(isFixedInstallmentDebt(fixedPlan), true)
  const result = projection([missingApr, fixedPlan])
  assert.deepEqual(result.included.map(item => item.id), [2])
  assert.equal(result.selected.interest, 0)
})

test('minimum payment below monthly interest is reported as not payable', () => {
  const result = projection([debt(1, 1000, 24, 10)])
  assert.equal(result.baseline.paidOff, false)
  assert.equal(result.interestSavings, null)
})

test('payments smaller than a debt balance cap at the payoff amount', () => {
  const result = projection([debt(1, 20, 0, 50)], { extraMonthlyPayment: 100 })
  assert.deepEqual(result.selected.balances, [20, 0])
  assert.equal(result.selected.monthlyBudget, 150)
})

test('saving and reloading planner settings does not touch debt records', () => {
  const values = new Map()
  const storage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value)
  }
  values.set('money-honey-debts', '{"debts":[{"id":1,"currentBalance":123}]}')
  const originalDebts = values.get('money-honey-debts')
  const saved = savePayoffPlan({
    method: 'custom', extraMonthlyPayment: 25.5,
    debtChoices: [{ id: 1, included: true }], customOrder: [1]
  }, storage)
  assert.deepEqual(loadPayoffPlan(storage), saved)
  assert.equal(values.get('money-honey-debts'), originalDebts)
})
