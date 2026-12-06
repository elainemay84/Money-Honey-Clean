import assert from 'node:assert/strict'
import { test } from 'node:test'
import { auditDebtIntegrity } from './debtIntegrityAudit.js'
import { createPaymentPlan } from './debtSchedule.js'

const today = '2026-06-01'
const plan = () => createPaymentPlan([
  { dueDate: '2026-05-01', amount: 25.01, paid: true },
  { dueDate: '2026-07-01', amount: 25, paid: false },
  { dueDate: '2026-08-01', amount: 25, paid: false }
])
const debt = changes => ({
  id: 1, name: 'Loan', currentBalance: 50, paymentHistory: [],
  paymentSchedule: plan(), statementDetails: { totalRepayment: 75.01 },
  ...changes
})
const run = (debts, transactions = [], bills = []) => auditDebtIntegrity(debts, transactions, bills, today)
const issues = result => result.flatMap(item => item.issues)

test('compares cents, both directions, balance, and preserves input', () => {
  const debts = [debt({ currentBalance: 49.99, statementDetails: { totalRepayment: 75 } })]
  const before = structuredClone(debts)
  let result = run(debts)
  assert.match(issues(result).find(item => item.type === 'Schedule total differs').detail, /exceeds \$0\.01/)
  assert.match(issues(result).find(item => item.type === 'Balance comparison needs review').detail, /\$49\.99.*\$50\.00.*does not confirm an error/)
  assert.deepEqual(debts, before)
  result = run([debt({ statementDetails: { totalRepayment: 76 } })])
  assert.match(issues(result)[0].detail, /falls short by \$0\.99/)
  assert.deepEqual(run([debt()]), [])
})

test('handles finite baselines, paid and pending rows, overrides and incomplete totals', () => {
  const schedule = {
    kind: 'custom', frequency: 'monthly', startDate: '2026-07-01',
    totalInstallments: 4, completedInstallments: 1, remainingTotal: 60, installmentAmount: 20
  }
  const history = [{ id: 'p', date: '2026-05-10', total: 20, installmentNumber: 2, scheduledDueDate: '2026-07-01' }]
  const item = debt({ billId: 7, currentBalance: 40, paymentSchedule: schedule, paymentHistory: history, statementDetails: { totalRepayment: 80, amountAlreadyPaid: 20 } })
  assert.deepEqual(issues(run([item])).map(issue => issue.type), ['Future installment marked paid'])
  const bill = { id: 7, debtId: 1, occurrenceOverrides: [{ scheduledDate: '2026-08-01', amount: 25, debtAmountOverride: true }] }
  const overridden = issues(run([item], [], [bill]))
  assert.match(overridden.find(issue => issue.type === 'Balance comparison needs review').detail, /\$45\.00/)
  assert.match(overridden.find(issue => issue.type === 'Schedule total differs').detail, /exceeds \$5\.00/)
  assert.ok(!issues(run([debt({ paymentSchedule: schedule, statementDetails: { totalRepayment: 100 } })])).some(issue => issue.type === 'Schedule total differs'))
  const pending = plan()
  pending.installments[1].status = 'pending'
  assert.deepEqual(run([debt({ paymentSchedule: pending })]), [])
})

test('interest, fees and extra payments do not hide an invalid payment allocation', () => {
  const paymentHistory = [{
    id: 'extra', date: '2026-05-01', total: 15, principal: 10, interest: 4, fees: 2, extraPayment: true
  }]
  const item = debt({ currentBalance: 40, paymentHistory, statementDetails: { totalRepayment: 75.01, totalInterest: 5 } })
  const found = issues(run([item]))
  assert.match(found.find(issue => issue.type === 'Balance comparison needs review').detail, /\$40\.00.*\$50\.00/)
  assert.match(found.find(issue => issue.type === 'Payment allocation exceeds amount').detail, /\$10\.00.*\$4\.00.*\$2\.00.*\$15\.00/)
  paymentHistory[0].fees = 1
  assert.ok(!issues(run([item])).some(issue => issue.type === 'Payment allocation exceeds amount'))
})

test('flags future marked payments, not reversed records, and count discrepancies', () => {
  const schedule = plan()
  schedule.installments[1].paid = true
  schedule.totalInstallments = 4
  const history = [
    { id: 'reversed', date: '2026-12-01', total: 25, installmentNumber: 3, reversedAt: '2026-05-01' },
    { id: 'future', date: '2026-09-01', total: 25, installmentNumber: 3 }
  ]
  const types = issues(run([debt({ paymentSchedule: schedule, paymentHistory: history })])).map(item => item.type)
  assert.ok(types.includes('Installment counts differ'))
  assert.ok(types.includes('Future installment marked paid'))
  assert.equal(types.filter(type => type === 'Future payment recorded').length, 1)
  assert.match(issues(run([debt({ paymentSchedule: { kind: 'custom', totalInstallments: 3, completedInstallments: 4 } })]))[0].detail, /completed 4; total 3/)
})

test('flags duplicate installment records and transactions, and inconsistent debt links', () => {
  const history = [
    { id: 'a', date: '2026-05-01', total: 25, transactionId: 10, installmentNumber: 2 },
    { id: 'b', date: '2026-05-02', total: 25, transactionId: 11, scheduledDueDate: '2026-07-01' },
    { id: 'c', date: '2026-05-03', total: 25, transactionId: 12, installmentNumber: 2, reversedAt: '2026-05-04' }
  ]
  const transactions = [
    { id: 10, date: '2026-05-01', amount: -25, linkedDebtId: 2, linkedBillOccurrenceId: 'bill:7:2026-07-01' },
    { id: 11, date: '2026-05-02', amount: -25, linkedDebtId: 1, linkedBillOccurrenceId: 'bill:7:2026-07-01' }
  ]
  const result = run([debt({ billId: 7, paymentHistory: history }), debt({ id: 2, name: 'Other', paymentSchedule: null })], transactions, [{ id: 7, debtId: 1 }])
  const found = issues(result)
  assert.ok(found.some(item => item.type === 'Payment linked to a different debt' && item.detail.includes('Other')))
  assert.match(found.find(item => item.type === 'Possible duplicate installment payments').detail, /2 active payment records/)
  assert.deepEqual(found.find(item => item.type === 'Possible duplicate installment payments').transactionIds, [10, 11])
  assert.equal(found.filter(item => item.type.startsWith('Possible duplicate installment')).length, 1)
  const conflicting = run([debt({ billId: 7 }), debt({ id: 2, name: 'Other', paymentSchedule: null })], [], [{ id: 7, debtId: 2 }])
  assert.match(issues(conflicting).find(item => item.type === 'Bill linked to a different debt').detail, /Other/)
})
