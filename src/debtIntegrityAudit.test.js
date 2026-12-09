import assert from 'node:assert/strict'
import { test } from 'node:test'
import { auditDebtIntegrity } from './debtIntegrityAudit.js'
import { createPaymentPlan, getDebtInstallmentProgress } from './debtSchedule.js'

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
const clearedBaselinePayment = {
  id: 'baseline', transactionId: 1, date: '2026-05-01', total: 25.01, principal: 25.01,
  interest: 0, fees: 0, installmentNumber: 1, scheduledDueDate: '2026-05-01', status: 'completed'
}
const clearedBaselineTransaction = {
  id: 1, date: '2026-05-01', amount: -25.01, cleared: true,
  linkedDebtId: 1, linkedDebtPaymentId: 'baseline'
}
const withClearedBaseline = changes => debt({ paymentHistory: [clearedBaselinePayment], ...changes })
const run = (debts, transactions = [], bills = []) => auditDebtIntegrity(debts, transactions, bills, today)
const issues = result => result.flatMap(item => item.issues)

test('compares cents, both directions, balance, and preserves input', () => {
  const debts = [withClearedBaseline({ currentBalance: 49.99, statementDetails: { totalRepayment: 75 } })]
  const before = structuredClone(debts)
  let result = run(debts, [clearedBaselineTransaction])
  assert.match(issues(result).find(item => item.type === 'Schedule total differs').detail, /exceeds \$0\.01/)
  assert.match(issues(result).find(item => item.type === 'Balance comparison needs review').detail, /\$49\.99.*\$50\.00.*does not confirm an error/)
  assert.deepEqual(debts, before)
  result = run([withClearedBaseline({ statementDetails: { totalRepayment: 76 } })], [clearedBaselineTransaction])
  assert.match(issues(result).find(item => item.type === 'Schedule total differs').detail, /falls short by \$0\.99/)
  assert.deepEqual(run([withClearedBaseline({})], [clearedBaselineTransaction]), [])
})

test('handles finite baselines, paid and pending rows, overrides and incomplete totals', () => {
  const schedule = {
    kind: 'custom', frequency: 'monthly', startDate: '2026-07-01',
    totalInstallments: 4, completedInstallments: 1, remainingTotal: 60, installmentAmount: 20
  }
  const history = [
    { id: 'baseline', transactionId: 19, date: '2026-06-01', total: 20, principal: 20,
      installmentNumber: 1, scheduledDueDate: '2026-06-01', status: 'completed' },
    { id: 'p', transactionId: 20, date: '2026-05-10', total: 20, principal: 20,
      installmentNumber: 2, scheduledDueDate: '2026-07-01', status: 'completed' }
  ]
  const item = debt({ billId: 7, currentBalance: 40, paymentSchedule: schedule, paymentHistory: history, statementDetails: { totalRepayment: 80, amountAlreadyPaid: 20 } })
  const clearedTransaction = {
    id: 20, date: '2026-05-10', amount: -20, cleared: true,
    linkedDebtId: 1, linkedDebtPaymentId: 'p'
  }
  const clearedBaseline = {
    id: 19, date: '2026-06-01', amount: -20, cleared: true,
    linkedDebtId: 1, linkedDebtPaymentId: 'baseline'
  }
  assert.deepEqual(issues(run([item], [clearedBaseline, clearedTransaction])).map(issue => issue.type), ['Future installment marked paid'])
  const bill = { id: 7, debtId: 1, occurrenceOverrides: [{ scheduledDate: '2026-08-01', amount: 25, debtAmountOverride: true }] }
  const overridden = issues(run([item], [clearedBaseline, clearedTransaction], [bill]))
  assert.match(overridden.find(issue => issue.type === 'Balance comparison needs review').detail, /\$45\.00/)
  assert.match(overridden.find(issue => issue.type === 'Schedule total differs').detail, /exceeds \$5\.00/)
  assert.ok(!issues(run([withClearedBaseline({ paymentSchedule: schedule, statementDetails: { totalRepayment: 100 } })],
    [clearedBaselineTransaction])).some(issue => issue.type === 'Schedule total differs'))
  const pending = plan()
  pending.installments[1].status = 'pending'
  assert.deepEqual(run([withClearedBaseline({ paymentSchedule: pending })], [clearedBaselineTransaction]), [])
})

test('validates payment status against its linked Accounts cleared state without mutating records', () => {
  const payment = status => ({
    id: 'payment-1', transactionId: 10, date: '2026-05-01', total: 25, principal: 25,
    installmentNumber: 1, scheduledDueDate: '2026-05-01', status
  })
  const transaction = cleared => ({
    id: 10, date: '2026-05-01', amount: -25, cleared,
    linkedDebtId: 1, linkedDebtPaymentId: 'payment-1'
  })
  const statusIssueTypes = [
    'Completed payment is not verified cleared',
    'Cleared transaction is still Pending',
    'Linked uncleared payment is not Pending',
    'Pending payment cannot be verified',
    'Debt payment transaction link needs review'
  ]
  const statusIssues = (recordedPayment, linkedTransaction) =>
    issues(run([debt({ paymentHistory: [recordedPayment] })], linkedTransaction ? [linkedTransaction] : []))
      .filter(issue => statusIssueTypes.includes(issue.type))
      .map(issue => issue.type)

  const validPending = {
    payment: payment('pending'),
    transaction: transaction(false)
  }
  const before = structuredClone(validPending)
  assert.deepEqual(statusIssues(validPending.payment, validPending.transaction), [])
  assert.deepEqual(validPending, before)

  const completedWithUncleared = payment('completed')
  const uncleared = transaction(false)
  const untouched = structuredClone({ debt: debt({ paymentHistory: [completedWithUncleared] }), transaction: uncleared })
  assert.ok(statusIssues(completedWithUncleared, uncleared).includes('Completed payment is not verified cleared'))
  assert.deepEqual({ debt: debt({ paymentHistory: [completedWithUncleared] }), transaction: uncleared }, untouched)
  assert.ok(statusIssues(payment('completed'), null)
    .includes('Completed payment is not verified cleared'))
  assert.ok(statusIssues(payment('pending'), transaction(true))
    .includes('Cleared transaction is still Pending'))
  assert.ok(statusIssues(payment('scheduled'), transaction(false))
    .includes('Linked uncleared payment is not Pending'))

  const broken = transaction(false)
  broken.linkedDebtPaymentId = 'different-payment'
  const brokenIssues = statusIssues(payment('pending'), broken)
  assert.ok(brokenIssues.includes('Debt payment transaction link needs review'))
  assert.ok(brokenIssues.includes('Pending payment cannot be verified'))
  const orphanTransaction = {
    id: 10, date: '2026-05-01', amount: -25, cleared: false,
    linkedDebtId: 1, linkedDebtPaymentId: 'missing-payment'
  }
  assert.ok(issues(run([debt({ paymentSchedule: null })], [orphanTransaction]))
    .some(issue => issue.type === 'Debt payment transaction link needs review'))
})

test('requires a cleared linked transaction and stable installment identity', () => {
  const schedule = createPaymentPlan([
    { dueDate: '2026-05-01', amount: 25 },
    { dueDate: '2026-07-01', amount: 25 }
  ])
  const payment = {
    id: 'moved-payment', transactionId: 20, date: '2026-06-15', total: 25, principal: 25,
    status: 'completed', scheduledDueDate: '2026-06-15'
  }
  const transaction = {
    id: 20, date: '2026-06-15', amount: -25, cleared: true,
    linkedDebtId: 1, linkedDebtPaymentId: 'moved-payment'
  }
  const item = debt({ currentBalance: 25, paymentSchedule: schedule, paymentHistory: [payment] })
  const before = structuredClone({ item, transaction })
  assert.equal(getDebtInstallmentProgress(item, [transaction]).completed, 0)
  assert.ok(issues(run([item], [transaction])).some(issue => issue.type === 'Payment installment identity needs review'))
  assert.deepEqual({ item, transaction }, before)

  payment.installmentNumber = 1
  payment.scheduledDueDate = '2026-06-15'
  assert.equal(getDebtInstallmentProgress(item, [transaction]).completed, 1)
  assert.ok(!issues(run([item], [transaction])).some(issue => issue.type === 'Payment installment identity needs review'))
})

test('flags scheduled installments marked paid without cleared links and preserves financial records', () => {
  const item = debt({
    paymentSchedule: createPaymentPlan([
      { dueDate: '2026-05-01', amount: 25, paid: true },
      { dueDate: '2026-07-01', amount: 25 }
    ]),
    currentBalance: 49
  })
  const before = structuredClone(item)
  const result = issues(run([item]))
  assert.ok(result.some(issue => issue.type === 'Scheduled installment marked paid without cleared transaction'))
  assert.ok(result.some(issue => issue.type === 'Balance comparison needs review'))
  assert.ok(result.some(issue => issue.type === 'Balance comparison needs review'))
  assert.deepEqual(item, before)
})

test('interest, fees and extra payments do not hide an invalid payment allocation', () => {
  const paymentHistory = [{
    id: 'extra', date: '2026-05-01', total: 15, principal: 10, interest: 4, fees: 2, extraPayment: true
  }]
  const item = debt({
    currentBalance: 40, paymentHistory: [clearedBaselinePayment, ...paymentHistory],
    statementDetails: { totalRepayment: 75.01, totalInterest: 5 }
  })
  const found = issues(run([item], [clearedBaselineTransaction]))
  assert.match(found.find(issue => issue.type === 'Balance comparison needs review').detail, /\$40\.00.*\$50\.00/)
  assert.match(found.find(issue => issue.type === 'Payment allocation exceeds amount').detail, /\$10\.00.*\$4\.00.*\$2\.00.*\$15\.00/)
  paymentHistory[0].fees = 1
  assert.ok(!issues(run([item], [clearedBaselineTransaction])).some(issue => issue.type === 'Payment allocation exceeds amount'))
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
    { id: 'b', date: '2026-05-02', total: 25, transactionId: 11, installmentNumber: 2, scheduledDueDate: '2026-07-01' },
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
