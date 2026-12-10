import assert from 'node:assert/strict'
import { after, afterEach, beforeEach, test } from 'node:test'
import { Window } from 'happy-dom'
import { createServer } from 'vite'
import { readFile } from 'node:fs/promises'
import { createWorker, PSM } from 'tesseract.js'
import { getReliableOcrLines, parseBillStatement, parseDebtStatement, parsePaymentPlanScan } from './statementData.js'
import { electricScooterMarkerOcrData, homeDepotOcrData, loveseatActivityLines, onePayCheckoutOcrData, onePaySegmentedCheckoutOcrData } from './statementOcrFixture.js'
import { createDebtPayment, loadDebts, saveDebts, synchronizeDebtBills } from './debtData.js'
import { createPayInFourSchedule, createPaymentPlan, createRecurringSchedule, generatePaymentPlan, getDebtInstallmentProgress, getDebtScheduledPayments, getInstallmentStatus, scheduleFromForm } from './debtSchedule.js'
import { createBackupSnapshot, parseBackup, restoreBackup } from './backupData.js'
import { loadPayees, savePayees } from './payeeData.js'
import { rememberPayeeCategory, suggestRememberedCategory } from './categoryMemoryData.js'
import { getBillOccurrencesInRange, saveBillData } from './billData.js'
import { createOccurrenceTransaction, saveAccountData, setOccurrenceTransactionCleared, updateOccurrenceTransaction } from './accountStorage.js'
import { getSpendingByCategory } from './reportData.js'
import { getBudgetSpendingByCategory } from './budgetData.js'
import { EXPENSE_CATEGORIES } from './categoryData.js'

const browser = new Window({ url: 'http://localhost/' })
for (const key of [
  'window',
  'document',
  'navigator',
  'localStorage',
  'Event',
  'MouseEvent',
  'KeyboardEvent',
  'HTMLElement',
  'Node'
]) {
  Object.defineProperty(globalThis, key, {
    configurable: true,
    value: key === 'window' ? browser
      : key === 'document' ? browser.document
        : key === 'navigator' ? browser.navigator
          : key === 'localStorage' ? browser.localStorage
            : browser[key]
  })
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const React = await import('react')
const { act } = React
const { createRoot } = await import('react-dom/client')
const vite = await createServer({
  configFile: new URL('../vite.config.js', import.meta.url).pathname,
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'silent'
})
const [{ default: Bills }, { default: Accounts }, { default: Debt }, { default: App }, { default: Settings }, { default: PayoffPlanner }, { default: DebtIntegrityAudit }] = await Promise.all([
  vite.ssrLoadModule('/src/Bills.jsx'),
  vite.ssrLoadModule('/src/Accounts.jsx'),
  vite.ssrLoadModule('/src/Debt.jsx'),
  vite.ssrLoadModule('/src/App.jsx'),
  vite.ssrLoadModule('/src/Settings.jsx'),
  vite.ssrLoadModule('/src/PayoffPlanner.jsx'),
  vite.ssrLoadModule('/src/DebtIntegrityAudit.jsx')
])
const roots = new Set()
const rootContainers = new Map()

function localDate(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function shiftDate(date, days) {
  const shifted = new Date(`${date}T00:00:00Z`)
  shifted.setUTCDate(shifted.getUTCDate() + days)
  return shifted.toISOString().slice(0, 10)
}

function nextMonthlyDate(date) {
  const anchor = new Date(`${date}T00:00:00Z`)
  const year = anchor.getUTCFullYear()
  const month = anchor.getUTCMonth() + 1
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  return new Date(Date.UTC(year, month, Math.min(anchor.getUTCDate(), lastDay)))
    .toISOString()
    .slice(0, 10)
}

function displayDate(date) {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC'
  })
}

function seedData({ recurring = false, recurringIncome = false } = {}) {
  const date = localDate()
  browser.localStorage.clear()
  browser.localStorage.setItem('money-honey-account-data', JSON.stringify({
    version: 1,
    accounts: [{
      id: 1,
      name: 'Checking',
      type: 'Checking',
      openingBalance: 1000,
      openingDate: date,
      defaultCleared: false,
      archived: false
    }],
    transactions: []
  }))
  browser.localStorage.setItem('money-honey-bills', JSON.stringify({
    version: 1,
    bills: [{
      id: 1,
      name: recurring ? 'Repeating' : 'Electric',
      amount: 80,
      dueDate: date,
      frequency: recurring ? 'monthly' : 'one-time',
      autopay: false,
      accountId: 1,
      paymentHistory: []
    }],
    incomes: [{
      id: 2,
      name: 'Paycheck',
      amount: 1200,
      dueDate: date,
      frequency: recurringIncome ? 'monthly' : 'one-time',
      accountId: 1,
      active: true,
      archived: false,
      paymentHistory: []
    }]
  }))
  browser.localStorage.removeItem('money-honey-transaction-sort')
}

async function render(Component) {
  const container = browser.document.createElement('div')
  browser.document.body.append(container)
  const root = createRoot(container)
  roots.add(root)
  rootContainers.set(container, root)
  await act(async () => root.render(React.createElement(Component)))
  return container
}

async function reload(Component, container) {
  const root = rootContainers.get(container)
  assert.ok(root, 'Expected rendered component root')
  await act(async () => root.unmount())
  roots.delete(root)
  rootContainers.delete(container)
  container.remove()
  return render(Component)
}

async function click(element) {
  await act(async () => {
    element.dispatchEvent(new browser.MouseEvent('click', { bubbles: true, cancelable: true }))
  })
}

async function changeValue(element, value) {
  await act(async () => {
    const prototype = element instanceof browser.HTMLSelectElement
      ? browser.HTMLSelectElement.prototype
      : browser.HTMLInputElement.prototype
    const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set
    setter?.call(element, value)
    element.dispatchEvent(new browser.Event('input', { bubbles: true }))
    element.dispatchEvent(new browser.Event('change', { bubbles: true }))
  })
}

async function submit(form) {
  await act(async () => {
    form.dispatchEvent(new browser.Event('submit', { bubbles: true, cancelable: true }))
  })
}

function button(container, label) {
  const found = [...container.querySelectorAll('button')].find(item =>
    item.getAttribute('aria-label') === label || item.textContent.trim() === label
  )
  assert.ok(found, `Expected button "${label}"`)
  return found
}

function buttonContaining(container, label) {
  const found = [...container.querySelectorAll('button')].find(item => item.textContent.includes(label))
  assert.ok(found, `Expected button containing "${label}"`)
  return found
}

function readAccountData() {
  return JSON.parse(browser.localStorage.getItem('money-honey-account-data'))
}

async function chooseStatementFile(container, label, name = 'statement.png', type = 'image/png', contents = 'synthetic test document', completion) {
  const input = container.querySelector(`[aria-label="${label}"]`)
  Object.defineProperty(input, 'files', { configurable: true, value: [new browser.File([contents], name, { type })] })
  await act(async () => {
    input.dispatchEvent(new browser.Event('change', { bubbles: true }))
    await completion
  })
}

async function openManualDebt(container) {
  await click(button(container, 'Add debt'))
  await click(button(container, 'Add Manually'))
}

async function openPaymentPlan(container, scan = false) {
  await click(button(container, 'Add debt'))
  await click(button(container, 'Add Payment Plan'))
  await click(button(container, scan ? 'Scan / Upload Payment Plan' : 'Enter Manually'))
}

test('Payment History shows scheduled and linked payments once in date order without writing data', async () => {
  const today = localDate()
  const dates = [10, 20, 30, 40, 50, 60].map(days => shiftDate(today, days))
  saveDebts([{
    id: 7, name: 'Future plan', type: 'Other', startingBalance: 160, currentBalance: 160,
    minimumPayment: 20, interestRate: 0, paymentHistory: [{
      id: 'already-recorded', total: 20.03, principal: 20.03, date: today,
      scheduledDueDate: dates[2], installmentNumber: 5, status: 'scheduled'
    }],
    paymentSchedule: createPaymentPlan([
      { dueDate: dates[4], amount: 20.05, installmentNumber: 1 },
      { dueDate: dates[0], amount: 20.01, paid: true, installmentNumber: 2 },
      { dueDate: dates[1], amount: 20.02, status: 'pending', installmentNumber: 3 },
      { dueDate: today, amount: 20, installmentNumber: 4 },
      { dueDate: dates[2], amount: 20.03, installmentNumber: 5 },
      { dueDate: shiftDate(today, -1), amount: 19.99, installmentNumber: 6 },
      { dueDate: dates[3], amount: 20.04, installmentNumber: 7 }
    ])
  }])
  const container = await render(Debt)
  const snapshot = () => Object.fromEntries(Array.from({ length: localStorage.length }, (_, index) => {
    const key = localStorage.key(index)
    return [key, localStorage.getItem(key)]
  }))
  const before = snapshot()
  await click(container.querySelector('[aria-label="Debt row: Future plan"]'))
  const dialog = container.querySelector('[aria-label="Future plan debt details"]')
  const history = dialog.querySelector('[aria-label="Payment History"]')
  assert.ok(history)
  assert.equal(dialog.querySelector('.debt-future-payments'), null)
  assert.equal(dialog.querySelector('[aria-label="Pending payments"]'), null)
  const rows = () => [...history.querySelectorAll('[role="listitem"]')].map(row => [
    row.querySelector('time').dateTime,
    row.querySelector('strong').textContent,
    row.querySelector('time').nextElementSibling.textContent
  ])
  assert.deepEqual(rows(), [
    [today, '$20.00', 'Scheduled'],
    [dates[1], '$20.02', 'Scheduled'],
    [dates[2], '$20.03', 'Scheduled'],
    [dates[3], '$20.04', 'Scheduled'],
    [dates[4], '$20.05', 'Scheduled']
  ])
  assert.equal(rows().length, 5)
  assert.deepEqual(snapshot(), before)
  await act(async () => {
    saveDebts(loadDebts().map(debt => ({
      ...debt,
      paymentSchedule: createPaymentPlan(debt.paymentSchedule.installments.map(row =>
        row.installmentNumber === 7 ? { ...row, dueDate: dates[5], amount: 20.07 } : row))
    })))
  })
  assert.deepEqual(rows(), [
    [today, '$20.00', 'Scheduled'],
    [dates[1], '$20.02', 'Scheduled'],
    [dates[2], '$20.03', 'Scheduled'],
    [dates[4], '$20.05', 'Scheduled'],
    [dates[5], '$20.07', 'Scheduled']
  ])
  await act(async () => {
    createDebtPayment(7, 'overdue-payment', { total: 19.99, principal: 19.99, date: today, accountId: 1 })
    createDebtPayment(7, 'today-payment', { total: 20, principal: 20, date: today, accountId: 1 })
  })
  assert.deepEqual(rows(), [
    [today, '$20.00', 'Pending'],
    [today, '$19.99', 'Pending'],
    [dates[1], '$20.02', 'Scheduled'],
    [dates[2], '$20.03', 'Scheduled'],
    [dates[4], '$20.05', 'Scheduled'],
    [dates[5], '$20.07', 'Scheduled']
  ])
  const after = snapshot()
  await click(button(dialog, 'Close debt details'))
  await click(container.querySelector('[aria-label="Debt row: Future plan"]'))
  assert.equal(container.querySelector('[aria-label="Payment History"]').querySelectorAll('[role="listitem"]').length, 6)
  assert.deepEqual(snapshot(), after)
})

test('Payment History keeps ordinary debts compact and lists finite plan installments and completed records', async () => {
  const firstDate = shiftDate(localDate(), 10)
  const base = { type: 'Other', startingBalance: 100.03, currentBalance: 100.03, minimumPayment: 25, interestRate: 0, paymentHistory: [] }
  saveDebts([
    { ...base, id: 1, name: 'Ordinary loan' },
    { ...base, id: 4, name: 'Recurring loan', paymentSchedule: scheduleFromForm(createRecurringSchedule('monthly', firstDate), firstDate) },
    { ...base, id: 2, name: 'Saved Pay in 4', paymentSchedule: createPayInFourSchedule('100.03', firstDate) },
    { ...base, id: 3, name: 'Completed plan', currentBalance: 0, paymentHistory: [{
      id: 'completed-plan-payment', transactionId: 99, date: firstDate, total: 100.03,
      principal: 100.03, interest: 0, fees: 0, status: 'completed', installmentNumber: 1,
      scheduledDueDate: firstDate
    }], paymentSchedule: createPaymentPlan([
      { dueDate: firstDate, amount: 100.03, paid: true }
    ]) }
  ])
  const accountData = readAccountData()
  accountData.transactions.push({
    id: 99, accountId: 1, name: 'Completed plan', amount: -100.03, date: firstDate,
    cleared: true, linkedDebtId: 3, linkedDebtPaymentId: 'completed-plan-payment'
  })
  saveAccountData(accountData.accounts, accountData.transactions)
  const container = await render(Debt)
  for (const name of ['Ordinary loan', 'Recurring loan']) {
    await click(container.querySelector(`[aria-label="Debt row: ${name}"]`))
    const details = container.querySelector(`[aria-label="${name} debt details"]`)
    assert.ok(details.querySelector('[aria-label="Payment History"]'))
    assert.equal(details.querySelector('.debt-future-payments'), null)
    await click(button(container, 'Close debt details'))
  }
  await click(container.querySelector('[aria-label="Debt row: Saved Pay in 4"]'))
  const paymentHistory = container.querySelector('[aria-label="Payment History"]')
  assert.equal(paymentHistory.querySelectorAll('[role="listitem"]').length, 4)
  assert.deepEqual([...paymentHistory.querySelectorAll('[role="listitem"] strong')].map(item => item.textContent), ['$25.00', '$25.00', '$25.00', '$25.03'])
  assert.equal([...paymentHistory.querySelectorAll('[role="listitem"]')].filter(row =>
    row.querySelector('time').nextElementSibling.textContent === 'Scheduled').length, 4)
  await click(button(container, 'Close debt details'))
  await click(button(container, 'Paid Off 1'))
  await click(container.querySelector('[aria-label="Debt row: Completed plan"]'))
  const completedHistory = container.querySelector('[aria-label="Payment History"]')
  assert.equal(completedHistory.querySelectorAll('[role="listitem"]').length, 1)
  assert.match(completedHistory.textContent, /Completed/)
})

test('Debt Details records one pending payoff from the selected account and hides the canceled schedule rows', async () => {
  const firstDate = shiftDate(localDate(), 10)
  saveDebts([{
    id: 7, name: 'Payoff loan', type: 'Other', startingBalance: 100,
    currentBalance: 100, accountId: 1, interestRate: 0,
    paymentHistory: [],
    paymentSchedule: createPaymentPlan([
      { dueDate: firstDate, amount: 50, installmentNumber: 1 },
      { dueDate: shiftDate(firstDate, 14), amount: 50, installmentNumber: 2 }
    ])
  }])
  createDebtPayment(7, 'scheduled-payoff-payment', {
    total: 50, principal: 50, date: firstDate, accountId: 1
  })
  const container = await render(Debt)
  await click(container.querySelector('[aria-label="Debt row: Payoff loan"]'))
  const details = container.querySelector('[aria-label="Payoff loan debt details"]')
  assert.ok(button(details, 'Pay Off Balance'))
  await click(button(details, 'Pay Off Balance'))
  const form = details.querySelector('form')
  assert.ok(form)
  assert.equal(form.querySelector('[aria-label="Payoff Amount"]').value, '100.00')
  assert.equal(form.querySelector('[aria-label="Pay From Account"]').value, '1')
  const upcomingPayments = form.querySelector('fieldset')
  assert.equal(upcomingPayments.querySelector('legend').textContent.trim(), 'Upcoming Payments')
  assert.match(upcomingPayments.textContent, new RegExp(displayDate(firstDate)))
  assert.match(upcomingPayments.textContent, /\$50\.00/)
  assert.match(upcomingPayments.textContent, /Replacing 0 upcoming payments\./)
  assert.doesNotMatch(upcomingPayments.textContent, /Confirm each payment/)
  const paymentDecision = upcomingPayments.querySelector('[aria-label="Decision for upcoming payment scheduled-payoff-payment"]')
  assert.equal(paymentDecision.parentElement.children[0].textContent, displayDate(firstDate))
  assert.equal(paymentDecision.parentElement.children[1].textContent, '$50.00')
  assert.equal(paymentDecision.parentElement.children[2], paymentDecision)
  assert.deepEqual([...paymentDecision.querySelectorAll('option')]
    .filter(option => option.value)
    .map(option => option.textContent), ['Replace', 'Keep'])
  const confirmButton = button(form, 'Confirm Payoff')
  assert.equal(confirmButton.disabled, true)
  await changeValue(paymentDecision, 'scheduled-not-sent')
  assert.match(form.textContent, /Replacing 1 upcoming payment\./)
  assert.equal(confirmButton.disabled, false)
  await submit(form)

  const savedDebt = loadDebts()[0]
  const savedTransactions = readAccountData().transactions
  assert.equal(savedDebt.currentBalance, 0)
  assert.equal(savedDebt.paymentHistory.length, 1)
  assert.equal(savedDebt.paymentHistory[0].status, 'pending')
  assert.equal(savedTransactions.length, 1)
  assert.equal(savedTransactions[0].amount, -100)
  assert.equal(savedTransactions[0].accountId, 1)
  assert.equal(savedTransactions[0].cleared, false)
  assert.equal(details.querySelector('[aria-label="Pay Off Balance"]'), null)
  assert.equal(details.querySelector('[aria-label="Payment History"]').querySelectorAll('[role="listitem"]').length, 1)
  assert.match(details.querySelector('[aria-label="Payment History"]').textContent, /Pending/)
})

test('a failed payoff keeps Confirm Payoff available and preserves the original linked payment', async () => {
  const firstDate = shiftDate(localDate(), 10)
  saveDebts([{
    id: 7, name: 'Payoff loan', type: 'Other', startingBalance: 100,
    currentBalance: 100, accountId: 1, interestRate: 0,
    paymentHistory: [],
    paymentSchedule: createPaymentPlan([
      { dueDate: firstDate, amount: 100, installmentNumber: 1 }
    ])
  }])
  createDebtPayment(7, 'scheduled-payoff-payment', {
    total: 100, principal: 100, date: firstDate, accountId: 1
  })
  const accountData = readAccountData()
  accountData.transactions[0].linkedOccurrenceType = 'income'
  accountData.transactions[0].linkedIncomeOccurrenceId = `income:2:${firstDate}`
  saveAccountData(accountData.accounts, accountData.transactions)
  const before = [
    browser.localStorage.getItem('money-honey-account-data'),
    browser.localStorage.getItem('money-honey-debts'),
    browser.localStorage.getItem('money-honey-bills')
  ]

  const container = await render(Debt)
  await click(container.querySelector('[aria-label="Debt row: Payoff loan"]'))
  const details = container.querySelector('[aria-label="Payoff loan debt details"]')
  await click(button(details, 'Pay Off Balance'))
  const form = details.querySelector('form')
  await changeValue(form.querySelector('[aria-label="Decision for upcoming payment scheduled-payoff-payment"]'), 'scheduled-not-sent')
  const confirmButton = button(form, 'Confirm Payoff')
  assert.equal(confirmButton.disabled, false)

  await submit(form)

  assert.match(form.querySelector('[role="alert"]').textContent, /also linked to an Income occurrence/)
  assert.equal(button(form, 'Confirm Payoff').disabled, false)
  assert.deepEqual([
    browser.localStorage.getItem('money-honey-account-data'),
    browser.localStorage.getItem('money-honey-debts'),
    browser.localStorage.getItem('money-honey-bills')
  ], before)
})

test('real Wayfair image OCR populates all Add Payment Plan amounts, survives rerenders and saves exact cents', { timeout: 30000 }, async () => {
  saveDebts([{
    id: 7, name: 'Existing debt', type: 'Other', startingBalance: 100, currentBalance: 100,
    interestRate: 0, minimumPayment: 10, accountId: 1, paymentHistory: []
  }])
  createDebtPayment(7, 'existing-payment', { total: 10, principal: 10, date: localDate(), accountId: 1 })
  const existing = loadDebts()[0]
  const accounts = readAccountData()
  const bills = JSON.parse(browser.localStorage.getItem('money-honey-bills')).bills
  const categories = browser.localStorage.getItem('money-honey-categories')
  const image = await readFile(new URL('./fixtures/wayfair-payment-plan.png', import.meta.url))
  let finishScan
  const completion = new Promise(resolve => { finishScan = resolve })
  const container = await render(() => React.createElement(Debt, {
    statementExtractor: async file => {
      let worker
      try {
        worker = await createWorker('eng', 1, {
          langPath: new URL('../node_modules/@tesseract.js-data/eng/4.0.0', import.meta.url).pathname,
          cacheMethod: 'none'
        })
        await worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO })
        const { data } = await worker.recognize(Buffer.from(await file.arrayBuffer()), {}, { text: false, blocks: true })
        return parsePaymentPlanScan(getReliableOcrLines(data, { paymentPlan: true }))
      } finally {
        await worker?.terminate()
        finishScan()
      }
    }
  }))
  const dates = ['2026-11-24', '2026-12-24', '2027-01-24', '2027-02-24']
  const amounts = ['51.53', '51.53', '51.53', '51.57']
  await openPaymentPlan(container, true)
  await chooseStatementFile(container, 'Statement image', 'wayfair.png', 'image/png', image, completion)
  const form = container.querySelector('[aria-label="Add payment plan form"] form')
  assert.ok(form)
  const assertRows = () => {
    assert.deepEqual([...form.querySelectorAll('input[aria-label^="Installment"][type="date"]')].map(input => input.value), dates)
    const values = [...form.querySelectorAll('input[aria-label^="Installment"][aria-label$="amount"]')].map(input => input.value)
    assert.deepEqual(values, amounts)
    assert.equal(values.reduce((sum, value) => sum + Math.round(Number(value) * 100), 0), 20616)
    assert.equal(form.querySelector('[aria-label="Balance Owing"]').value, '206.16')
  }
  assert.equal(form.querySelector('[aria-label="Debt name"]').value, 'Wayfair')
  assertRows()
  await changeValue(form.querySelector('[aria-label="Debt name"]'), 'Wayfair reviewed')
  await changeValue(form.querySelector('[aria-label="Generated schedule frequency"]'), 'weekly')
  await act(async () => {
    form.querySelector('[aria-label="Installment 4 amount"]').dispatchEvent(new browser.FocusEvent('blur', { bubbles: true }))
    window.dispatchEvent(new browser.Event('pageshow'))
    document.dispatchEvent(new browser.Event('visibilitychange'))
  })
  assertRows()
  assert.deepEqual(loadDebts(), [existing])
  assert.deepEqual(readAccountData(), accounts)
  await click(form.querySelector('input[type="checkbox"]'))
  await submit(form)
  const saved = loadDebts().find(debt => debt.name === 'Wayfair reviewed')
  assert.ok(saved)
  assert.equal(saved.currentBalance, 206.16)
  assert.equal(saved.statementDetails.purchaseAmount, 363)
  assert.deepEqual(saved.paymentSchedule.installments.map(row => [row.dueDate, row.amount]), dates.map((date, index) => [date, Number(amounts[index])]))
  assert.deepEqual(loadDebts().find(debt => debt.id === existing.id), existing)
  assert.deepEqual(readAccountData(), accounts)
  assert.equal(browser.localStorage.getItem('money-honey-categories'), categories)
  const savedBills = JSON.parse(browser.localStorage.getItem('money-honey-bills')).bills
  assert.deepEqual(savedBills.filter(bill => bill.debtId !== saved.id), bills)
  await click(container.querySelector('[aria-label="Debt row: Wayfair reviewed"]'))
  await click(button(container, 'Edit Debt'))
  assert.deepEqual([...container.querySelectorAll('input[aria-label^="Installment"][aria-label$="amount"]')].map(input => Number(input.value)), amounts.map(Number))
})

test('activity timeline OCR scan fills the payment plan form and saves exact scanned rows only on confirmation', async () => {
  const dates = ['2026-12-15', ...Array.from({ length: 11 }, (_, index) => `2027-${String(index + 1).padStart(2, '0')}-15`)]
  const container = await render(() => React.createElement(Debt, {
    statementExtractor: async () => parsePaymentPlanScan(getReliableOcrLines(electricScooterMarkerOcrData))
  }))
  await openPaymentPlan(container, true)
  assert.match(container.textContent, /fill in your payment plan details/)
  await chooseStatementFile(container, 'Statement image')
  const form = container.querySelector('form')
  assert.equal(form.querySelector('[aria-label="Debt name"]').value, 'Electric Scooter')
  assert.equal(form.querySelector('[aria-label="Balance Owing"]').value, '628.98')
  assert.equal(form.querySelector('[aria-label="Number of payments"]').value, '12')
  assert.equal(form.querySelector('[aria-label="First payment date"]').value, dates[0])
  assert.equal(form.querySelector('[aria-label="Generated schedule frequency"]').value, 'monthly')
  assert.equal(form.querySelector('[aria-label="Purchase Category"]').value, '')
  assert.match(form.textContent, /Schedule found from statement\. Review before saving\./)
  assert.doesNotMatch(form.textContent, /visible rows do not match|no dates or amounts were generated|parser|diagnostic/i)
  assert.deepEqual([...form.querySelectorAll('input[aria-label^="Installment"][type="date"]')].map(input => input.value), dates)
  assert.deepEqual([...form.querySelectorAll('input[aria-label^="Installment"][aria-label$="amount"]')].map(input => input.value),
    dates.map((_, index) => index === 11 ? '52.36' : '52.42'))
  await changeValue(form.querySelector('[aria-label="Generated schedule frequency"]'), 'weekly')
  assert.equal(form.querySelector('[aria-label="Installment 2 date"]').value, dates[1])
  assert.equal(loadDebts().length, 0)
  await submit(form)
  const saved = loadDebts()[0]
  assert.equal(saved.purchaseCategory, '')
  assert.equal(saved.name, 'Electric Scooter')
  assert.equal(saved.minimumPayment, 52.42)
  assert.equal(saved.nextPaymentDue, dates[0])
  assert.deepEqual(saved.paymentSchedule.installments.map(row => row.dueDate), dates)
  assert.equal(saved.paymentSchedule.installments.at(-1).amount, 52.36)
})

test('Loveseat scan reviews all six statuses, saves history without transactions and confirms pending only once', async () => {
  saveDebts([{
    id: 7, name: 'Existing debt', type: 'Other', startingBalance: 100, currentBalance: 100,
    interestRate: 0, minimumPayment: 10, accountId: 1, paymentHistory: []
  }])
  createDebtPayment(7, 'existing-payment', { total: 10, principal: 10, date: localDate(), accountId: 1 })
  const existing = loadDebts()[0]
  const accounts = readAccountData()
  const categories = browser.localStorage.getItem('money-honey-categories')
  const expected = [
    ['2026-09-16', 64.24, 'paid'],
    ['2026-10-16', 64.24, 'paid'],
    ['2026-11-13', 64.24, 'pending'],
    ['2026-12-13', 64.24, 'due'],
    ['2027-01-13', 64.24, 'due'],
    ['2027-02-13', 63.82, 'due']
  ]
  const billsWhileStatementPending = [
    ['2026-11-13', 64.24],
    ['2026-12-13', 64.24],
    ['2027-01-13', 64.24],
    ['2027-02-13', 63.82]
  ]
  const billsAfterStatementPaid = [
    ['2026-12-13', 64.24],
    ['2027-01-13', 64.24],
    ['2027-02-13', 63.82]
  ]
  let container = await render(() => React.createElement(Debt, {
    statementExtractor: async () => parsePaymentPlanScan(loveseatActivityLines)
  }))
  await openPaymentPlan(container, true)
  await chooseStatementFile(container, 'Statement image')
  let form = container.querySelector('[aria-label="Add payment plan form"] form')
  assert.ok(form)
  assert.equal(form.querySelector('[aria-label="Balance Owing"]').value, '197.38')
  assert.equal(form.querySelector('[aria-label="Number of payments"]').value, '6')
  assert.equal(form.querySelector('[aria-label="First payment date"]').value, expected[0][0])
  const summaries = [...form.querySelectorAll('details > summary')].filter(row => row.textContent.startsWith('Installment '))
  assert.equal(summaries.length, 6)
  expected.forEach(([date, amount, status], index) => {
    assert.equal(form.querySelector(`[aria-label="Installment ${index + 1} date"]`).value, date)
    assert.equal(Number(form.querySelector(`[aria-label="Installment ${index + 1} amount"]`).value), amount)
    assert.equal(form.querySelector(`[aria-label="Installment ${index + 1} status"]`).value, status)
    assert.match(summaries[index].textContent, new RegExp(`${date}.*\\$${String(amount).replace('.', '\\.')}.*${status}`, 'i'))
  })
  assert.equal(loadDebts().length, 1)
  assert.deepEqual(readAccountData(), accounts)
  await submit(form)
  assert.equal(container.querySelector('form'), null)
  const saved = loadDebts().find(debt => debt.name === 'Christopher Knight Loveseat')
  assert.ok(saved)
  assert.equal(saved.currentBalance, 197.38)
  assert.deepEqual(saved.paymentHistory, [])
  assert.deepEqual(saved.paymentSchedule.installments.map(row => [row.dueDate, row.amount, getInstallmentStatus(row)]), expected)
  assert.deepEqual(getDebtInstallmentProgress(saved, readAccountData().transactions), { completed: 0, total: 6, remaining: 6 })
  assert.deepEqual(loadDebts().find(debt => debt.id === existing.id), existing)
  assert.deepEqual(readAccountData(), accounts)
  assert.equal(browser.localStorage.getItem('money-honey-categories'), categories)
  const assertDueBills = expectedOccurrences => {
    const bills = JSON.parse(browser.localStorage.getItem('money-honey-bills')).bills.filter(bill => bill.debtId === saved.id)
    assert.equal(bills.length, 1)
    assert.deepEqual(getBillOccurrencesInRange(bills, '2026-09-01', '2027-03-01').map(row => [row.dueDate, row.amount]),
      expectedOccurrences)
  }
  assertDueBills(billsWhileStatementPending)
  const snapshot = createBackupSnapshot(browser.localStorage)
  const imported = parseBackup(JSON.stringify(snapshot), browser.localStorage).backup
  assert.deepEqual(JSON.parse(imported.data['money-honey-debts']), JSON.parse(snapshot.data['money-honey-debts']))
  container = await reload(Debt, container)
  await click(container.querySelector('[aria-label="Debt row: Christopher Knight Loveseat"]'))
  let history = container.querySelector('[aria-label="Payment History"]')
  assert.equal(history.querySelectorAll('[role="listitem"]').length, 3)
  assert.equal([...history.querySelectorAll('[role="listitem"]')].every(row =>
    row.querySelector('time').nextElementSibling.textContent === 'Scheduled'), true)
  assert.equal(container.querySelector('[aria-label="Pending payments"]'), null)
  assert.match(container.textContent, /0 of 6 cleared/)
  await click(button(container, 'Edit Debt'))
  form = container.querySelector('form')
  assert.equal(form.querySelector('[aria-label="Installment 3 status"]').value, 'pending')
  await changeValue(form.querySelector('[aria-label="Installment 3 status"]'), 'paid')
  await submit(form)
  assert.equal(container.querySelector('form'), null)
  // Reopening and saving again must not record a second payment or change the balance.
  await click(container.querySelector('[aria-label="Debt row: Christopher Knight Loveseat"]'))
  await click(button(container, 'Edit Debt'))
  await submit(container.querySelector('form'))
  await click(container.querySelector('[aria-label="Debt row: Christopher Knight Loveseat"]'))
  history = container.querySelector('[aria-label="Payment History"]')
  assert.equal(history.querySelectorAll('[role="listitem"]').length, 3)
  assert.equal([...history.querySelectorAll('[role="listitem"]')].every(row =>
    row.querySelector('time').nextElementSibling.textContent === 'Scheduled'), true)
  assert.equal(container.querySelector('[aria-label="Pending payments"]'), null)
  assert.match(container.textContent, /0 of 6 cleared/)
  assert.equal(loadDebts().find(debt => debt.id === saved.id).currentBalance, 197.38)
  assert.deepEqual(loadDebts().find(debt => debt.id === saved.id).paymentHistory, [])
  assert.deepEqual(readAccountData(), accounts)
  assertDueBills(billsAfterStatementPaid)
})

test('debt details show linked payment statuses in Payment History without changing records', async () => {
  const schedule = createPaymentPlan([
    { dueDate: '2026-05-01', amount: 25 },
    { dueDate: '2026-06-01', amount: 30 },
    { dueDate: '2026-07-01', amount: 35 }
  ])
  saveDebts([{
    id: 77, name: 'Clearing status plan', type: 'Other', startingBalance: 90, currentBalance: 0,
    interestRate: 0, accountId: 1, paymentSchedule: schedule,
    paymentHistory: [
      { id: 'uncleared', transactionId: 1, date: '2026-05-01', total: 25, principal: 25,
        installmentNumber: 1, scheduledDueDate: '2026-05-01', status: 'completed' },
      { id: 'cleared', transactionId: 2, date: '2026-06-01', total: 30, principal: 30,
        installmentNumber: 2, scheduledDueDate: '2026-06-01', status: 'pending' },
      { id: 'missing', transactionId: 3, date: '2026-07-01', total: 35, principal: 35,
        installmentNumber: 3, scheduledDueDate: '2026-07-01', status: 'completed' }
    ]
  }])
  saveAccountData([{ id: 1, name: 'Checking', openingBalance: 100 }], [
    { id: 1, accountId: 1, name: 'Pending', amount: -25, date: '2026-05-01', cleared: false,
      linkedDebtId: 77, linkedDebtPaymentId: 'uncleared' },
    { id: 2, accountId: 1, name: 'Cleared', amount: -30, date: '2026-06-01', cleared: true,
      linkedDebtId: 77, linkedDebtPaymentId: 'cleared' }
  ])
  const debtsBefore = loadDebts()
  const accountsBefore = readAccountData()
  const container = await render(Debt)
  assert.equal(container.querySelector('.debt-paid-off-toggle'), null)
  assert.ok(container.querySelector('[aria-label="Debt row: Clearing status plan"]'))
  await click(container.querySelector('[aria-label="Debt row: Clearing status plan"]'))
  const history = container.querySelector('[aria-label="Payment History"]')
  assert.deepEqual([...history.querySelectorAll('[role="listitem"]')].map(row => [
    row.querySelector('time').nextElementSibling.textContent,
    row.querySelector('strong').textContent
  ]), [
    ['Pending', '$25.00'],
    ['Completed', '$30.00']
  ])
  assert.equal(container.querySelector('[aria-label="Pending payments"]'), null)
  assert.deepEqual(loadDebts(), debtsBefore)
  assert.deepEqual(readAccountData(), accountsBefore)
})

test('zero-balance debt details keep integrity findings read-only', async () => {
  const date = shiftDate(localDate(), 30)
  saveDebts([{
    id: 78, name: 'Unverified plan', type: 'Other', startingBalance: 60, currentBalance: 0,
    interestRate: 0, accountId: 1,
    paymentSchedule: createPaymentPlan([
      { dueDate: date, amount: 20 },
      { dueDate: shiftDate(date, 1), amount: 20, status: 'pending' },
      { dueDate: shiftDate(date, 2), amount: 20, paid: true }
    ]),
    paymentHistory: [
      { id: 'no-identity', transactionId: 11, date, scheduledDueDate: date, total: 20, principal: 20,
        status: 'completed', balanceReviewRequired: true }
    ]
  }])
  saveAccountData([{ id: 1, name: 'Checking', openingBalance: 100 }], [
    { id: 11, accountId: 1, name: 'Payment', amount: -20, date, cleared: true,
      linkedDebtId: 78, linkedDebtPaymentId: 'no-identity' }
  ])
  const before = [browser.localStorage.getItem('money-honey-debts'), browser.localStorage.getItem('money-honey-account-data'),
    browser.localStorage.getItem('money-honey-bills')]
  const container = await render(Debt)
  await click(container.querySelector('[aria-label="Debt row: Unverified plan"]'))
  const history = container.querySelector('[aria-label="Payment History"]')
  const statuses = [...history.querySelectorAll('[role="listitem"]')]
    .map(row => row.querySelector('time').nextElementSibling.textContent)
  assert.equal(statuses.filter(status => status === 'Completed').length, 1)
  assert.equal(statuses.filter(status => status === 'Scheduled').length, 2)
  assert.deepEqual([browser.localStorage.getItem('money-honey-debts'), browser.localStorage.getItem('money-honey-account-data'),
    browser.localStorage.getItem('money-honey-bills')], before)
})

test('scanned payment plan rows are editable before save and Bills records one linked payment with the chosen date', async () => {
  const date = localDate()
  const previous = shiftDate(date, -14)
  const following = shiftDate(date, 17)
  const Component = () => React.createElement(Debt, {
    statementExtractor: async () => parseDebtStatement([
      'Afterpay', 'Merchant: Example Store', 'Purchase amount: $100', 'Remaining balance: $80', 'Category: Shopping', 'APR: 15%',
      `Installment 1 ${previous} $20 Paid`, `Installment 2 ${date} $29.99 Unpaid`,
      `Installment 3 ${following} $50.01 Unpaid`
    ])
  })
  const before = readAccountData()
  let container = await render(Component)
  await openPaymentPlan(container, true)
  await chooseStatementFile(container, 'Statement image')
  let form = container.querySelector('form')
  assert.ok(container.querySelector('[aria-label="Add payment plan form"]'))
  assert.equal(form.querySelector('[aria-label="Purchase Category"]').value, 'Shopping')
  assert.equal(form.querySelector('[aria-label="Installment 1 status"]').value, 'paid')
  await changeValue(form.querySelector('[aria-label="Installment 2 amount"]'), '30')
  await changeValue(form.querySelector('[aria-label="Installment 3 amount"]'), '50')
  await changeValue(form.querySelector('[aria-label="Installment 3 date"]'), shiftDate(following, 1))
  await click(button(form, 'Add installment'))
  assert.ok(form.querySelector('[aria-label="Installment 4 date"]'))
  await click(button(form, 'Remove installment 4'))
  assert.equal(form.querySelector('[aria-label="Installment 4 date"]'), null)
  assert.deepEqual(readAccountData(), before)
  await submit(form)
  assert.equal(container.querySelector('form'), null)
  assert.equal(loadDebts()[0].currentBalance, 80)
  assert.equal(loadDebts()[0].interestRate, 15)
  assert.equal(loadDebts()[0].paymentCalculationMethod, 'principal-only')
  assert.equal(loadDebts()[0].paymentSchedule.installments[0].paid, true)
  assert.equal(loadDebts()[0].paymentSchedule.installments[2].dueDate, shiftDate(following, 1))
  assert.deepEqual(readAccountData(), before)
  container = await reload(Bills, container)
  await click(button(container, 'Pay Afterpay - Example Store'))
  const dialog = container.querySelector('[role="dialog"]')
  await changeValue(dialog.querySelector('[aria-label="Payment account"]'), '1')
  const actual = shiftDate(date, -1)
  await changeValue(dialog.querySelector('input[type="date"]'), actual)
  await click(button(dialog, 'Confirm'))
  const transactions = readAccountData().transactions
  assert.equal(transactions.length, before.transactions.length + 1)
  assert.equal(transactions.at(-1).amount, -30)
  assert.equal(transactions.at(-1).date, actual)
  assert.equal(transactions.at(-1).cleared, false)
  assert.equal(loadDebts()[0].currentBalance, 80)
  assert.equal(loadDebts()[0].paymentHistory.length, 1)
  assert.equal(loadDebts()[0].paymentHistory[0].status, 'pending')
  setOccurrenceTransactionCleared(transactions.at(-1).id, true)
  assert.equal(loadDebts()[0].currentBalance, 50)
  container = await reload(Debt, container)
  await click(container.querySelector('[aria-label="Debt row: Afterpay - Example Store"]'))
  assert.match(container.textContent, /1 of 3 cleared/)
  assert.match(container.querySelector('[aria-label="Payment History"]').textContent, /Completed/)
  assert.doesNotMatch(container.querySelector('[aria-label="Payment History"]').textContent, /Needs Review/)
  await click(button(container, 'Edit Debt'))
  form = container.querySelector('form')
  assert.equal(form.querySelector('[aria-label="Installment 2 date"]').disabled, true)
  assert.equal(button(form, 'Remove installment 2').disabled, true)
  assert.doesNotMatch(form.textContent, /Generate Schedule/)
})

test('partial scanned cards populate recognized fields and preserve missing values for correction', async () => {
  const date = localDate()
  const previous = shiftDate(date, -14)
  const Component = () => React.createElement(Debt, {
    statementExtractor: async () => parseDebtStatement([
      'PayPal Pay Later', 'Purchase amount: $75', 'Remaining balance: $50',
      'Payment 1', previous, '$25.00', 'Completed',
      'Payment 2', date, '$20.01', 'Upcoming',
      `Payment 3 ${shiftDate(date, 14)}`
    ])
  })
  const before = readAccountData()
  const container = await render(Component)
  await openPaymentPlan(container, true)
  await chooseStatementFile(container, 'Statement PDF', 'plan.pdf', 'application/pdf')
  const form = container.querySelector('form')
  assert.equal(form.querySelector('[aria-label="Installment 1 date"]').value, previous)
  assert.equal(form.querySelector('[aria-label="Installment 1 amount"]').value, '25')
  assert.equal(form.querySelector('[aria-label="Installment 2 date"]').value, date)
  assert.equal(form.querySelector('[aria-label="Installment 2 amount"]').value, '20.01')
  assert.equal(form.querySelector('[aria-label="Installment 3 amount"]').value, '')
  assert.equal(form.querySelector('[aria-label="Installment 1 status"]').value, 'paid')
  await changeValue(form.querySelector('[aria-label="Debt name"]'), 'PayPal plan')
  await changeValue(form.querySelector('[aria-label="Purchase Category"]'), 'Shopping')
  await changeValue(form.querySelector('[aria-label="Installment 3 amount"]'), '29.99')
  await submit(form)
  assert.equal(container.querySelector('form'), null)
  assert.equal(loadDebts()[0].paymentSchedule.installments[2].amount, 29.99)
  assert.deepEqual(readAccountData(), before)
})

test('partial payment plan scans never generate unseen installments and rows expand one at a time', async () => {
  const before = readAccountData()
  const container = await render(() => React.createElement(Debt, {
    statementExtractor: async () => parsePaymentPlanScan(['Provider: Example Finance', 'Remaining balance: $40'])
  }))
  await openPaymentPlan(container, true)
  await chooseStatementFile(container, 'Statement image')
  const form = container.querySelector('[aria-label="Add payment plan form"] form')
  await changeValue(form.querySelector('[aria-label="Number of payments"]'), '2')
  await changeValue(form.querySelector('[aria-label="First payment date"]'), '2027-01-01')
  await changeValue(form.querySelector('[aria-label="Generated schedule frequency"]'), 'monthly')
  assert.equal(form.querySelectorAll('.payment-plan-row').length, 0)
  await click(button(form, 'Add installment'))
  await click(button(form, 'Add installment'))
  let rows = form.querySelectorAll('.payment-plan-row')
  assert.ok([...rows].every(row => !row.open))
  await click(rows[0].querySelector('summary'))
  assert.equal(rows[0].open, true)
  await click(rows[1].querySelector('summary'))
  assert.equal(rows[0].open, false)
  assert.equal(rows[1].open, true)
  await changeValue(form.querySelector('[aria-label="Installment 2 amount"]'), '12.34')
  await changeValue(form.querySelector('[aria-label="Installment 2 status"]'), 'pending')
  await changeValue(form.querySelector('[aria-label="Installment 2 date"]'), '2027-01-02')
  rows = form.querySelectorAll('.payment-plan-row')
  assert.equal(rows[0].open, true)
  assert.equal(form.querySelector('[aria-label="Installment 1 amount"]').value, '12.34')
  assert.equal(form.querySelector('[aria-label="Installment 1 status"]').value, 'pending')
  assert.deepEqual(readAccountData(), before)
  assert.equal(loadDebts().length, 0)
})

test('scanned and manually inserted installments reorder automatically, keeping expansion and payment details attached', async () => {
  const container = await render(() => React.createElement(Debt, {
    statementExtractor: async () => ({
      ...parseDebtStatement(['Afterpay', 'Remaining balance: $90', 'Installment 1 2027-06-14 $20 Unpaid']),
      installments: [
        { dueDate: '2027-10-14', amount: 40, paid: true },
        { dueDate: '2027-06-14', amount: 20, paid: false }
      ]
    })
  }))
  await openPaymentPlan(container, true)
  await chooseStatementFile(container, 'Statement image')
  let form = container.querySelector('form')
  const dates = () => [...form.querySelectorAll('input[aria-label^="Installment"][type="date"]')].map(input => input.value)
  assert.deepEqual(dates(), ['2027-06-14', '2027-10-14'])
  await changeValue(form.querySelector('[aria-label="Debt name"]'), 'Ordering plan')
  await click(button(form, 'Add installment'))
  await changeValue(form.querySelector('[aria-label="Installment 3 amount"]'), '30')
  const addedDetails = form.querySelector('[aria-label="Installment 3 date"]').closest('details')
  addedDetails.open = true
  await changeValue(form.querySelector('[aria-label="Installment 3 date"]'), '2027-07-14')
  assert.deepEqual(dates(), ['2027-06-14', '2027-07-14', '2027-10-14'])
  assert.equal(form.querySelector('[aria-label="Installment 2 date"]').closest('details'), addedDetails)
  assert.equal(addedDetails.open, true)
  assert.match(addedDetails.querySelector('summary').textContent, /Installment 2/)
  assert.equal(form.querySelector('[aria-label="Installment 2 amount"]').value, '30')
  assert.equal(form.querySelector('[aria-label="Installment 3 status"]').value, 'paid')
  await submit(form)
  assert.equal(container.querySelector('form'), null)
  await click(container.querySelector('[aria-label="Debt row: Ordering plan"]'))
  await click(button(container, 'Edit Debt'))
  form = container.querySelector('form')
  await changeValue(form.querySelector('[aria-label="Installment 1 date"]'), '2027-11-14')
  assert.deepEqual(dates(), ['2027-07-14', '2027-10-14', '2027-11-14'])
  assert.equal(form.querySelector('[aria-label="Installment 3 amount"]').value, '20')
  await submit(form)
  const saved = loadDebts()[0]
  assert.deepEqual(saved.paymentSchedule.installments.map(row => [row.dueDate, row.amount, row.paid, row.installmentNumber]), [
    ['2027-07-14', 30, false, 3], ['2027-10-14', 40, true, 1], ['2027-11-14', 20, false, 2]
  ])
})

test('payment plan history shows statement and linked payments once without changing balances, transactions or bills', async () => {
  saveDebts([{
    id: 7, name: 'History plan', type: 'Other', startingBalance: 100, currentBalance: 90,
    interestRate: 0, minimumPayment: null, accountId: 1, paymentHistory: [],
    paymentSchedule: createPaymentPlan([
      { dueDate: '2027-08-14', amount: 70 },
      { dueDate: '2027-06-14', amount: 10, paid: true },
      { dueDate: '2027-07-14', amount: 20 }
    ])
  }])
  synchronizeDebtBills()
  createDebtPayment(7, 'history-payment', { total: 20, principal: 20, date: '2027-07-12', accountId: 1 })
  setOccurrenceTransactionCleared(loadDebts()[0].paymentHistory[0].transactionId, true)
  const debts = loadDebts()
  debts[0].paymentSchedule = createPaymentPlan(debts[0].paymentSchedule.installments.map(row =>
    row.dueDate === '2027-07-14' ? { ...row, paid: true } : row))
  saveDebts(debts)
  synchronizeDebtBills()
  const accounts = readAccountData()
  const savedDebts = loadDebts()
  const savedBills = JSON.parse(browser.localStorage.getItem('money-honey-bills'))
  const linkedTransaction = accounts.transactions.find(transaction =>
    transaction.id === savedDebts[0].paymentHistory[0].transactionId)
  assert.ok(linkedTransaction)
  assert.equal(linkedTransaction.cleared, true)
  const container = await render(Debt)
  await click(container.querySelector('[aria-label="Debt row: History plan"]'))
  const details = container.querySelector('[aria-label="History plan debt details"]')
  const history = details.querySelector('[aria-label="Payment History"]')
  assert.equal(history.children.length, 1)
  assert.match(history.children[0].textContent, new RegExp(`${displayDate('2027-07-12')}.*\\$20\\.00.*Completed`))
  assert.doesNotMatch(history.textContent, /Scheduled|Paid |Money Honey|Bills \/ Accounts|Review balance/)
  assert.match(details.textContent, /1 of 3 cleared/)
  assert.match(details.textContent, /30% of balance paid off/)
  assert.equal(details.querySelector('[role="progressbar"]').getAttribute('aria-valuenow'), '30')
  assert.deepEqual(readAccountData(), accounts)
  assert.deepEqual(loadDebts(), savedDebts)
  assert.deepEqual(JSON.parse(browser.localStorage.getItem('money-honey-bills')), savedBills)
  await click(button(details, 'Edit Debt'))
  await submit(container.querySelector('form'))
  assert.equal(loadDebts()[0].currentBalance, 70)
  assert.deepEqual(loadDebts()[0].paymentHistory, savedDebts[0].paymentHistory)
  assert.deepEqual(readAccountData(), accounts)
})

test('manual payment plans generate immediately and save using only the required fields', async () => {
  const before = readAccountData()
  const container = await render(Debt)
  await openPaymentPlan(container)
  const form = container.querySelector('form')
  assert.equal(form.querySelector('[aria-label="Number of payments"]').value, '4')
  await changeValue(form.querySelector('[aria-label="Debt name"]'), 'Example Store')
  await changeValue(form.querySelector('[aria-label="Purchase Category"]'), 'Shopping')
  await changeValue(form.querySelector('[aria-label="Balance Owing"]'), '188.28')
  await changeValue(form.querySelector('[aria-label="First payment date"]'), '2026-11-20')
  assert.deepEqual([...form.querySelectorAll('input[aria-label^="Installment"][type="date"]')].map(input => input.value),
    ['2026-11-20', '2026-12-04', '2026-12-18', '2027-01-01'])
  assert.deepEqual([...form.querySelectorAll('input[aria-label^="Installment"][inputmode="decimal"]')].map(input => input.value),
    ['47.07', '47.07', '47.07', '47.07'])
  assert.deepEqual([...form.querySelector('[aria-label="Generated schedule frequency"]').options].map(option => option.value),
    ['', 'weekly', 'biweekly', 'twice-monthly', 'monthly', 'quarterly', 'semiannual', 'annual'])
  await changeValue(form.querySelector('[aria-label="Generated schedule frequency"]'), 'monthly')
  assert.equal(form.querySelector('[aria-label="Installment 2 date"]').value, '2026-12-20')
  await changeValue(form.querySelector('[aria-label="Generated schedule frequency"]'), 'biweekly')
  assert.doesNotMatch(form.textContent, /Generate Schedule|Preview Schedule/)
  assert.equal(loadDebts().length, 0)
  await submit(form)
  assert.equal(container.querySelector('form'), null)
  assert.equal(loadDebts()[0].currentBalance, 188.28)
  assert.equal(loadDebts()[0].paymentSchedule.installments.length, 4)
  assert.deepEqual(readAccountData(), before)
})

test('a matching payment schedule can be reviewed and intentionally saved without changing the existing debt', async () => {
  const schedule = generatePaymentPlan('100', 4, '2098-01-01')
  saveDebts([{ id: 7, name: 'Existing plan', type: 'Other', startingBalance: 100, currentBalance: 100,
    interestRate: 0, accountId: 1, paymentHistory: [], paymentSchedule: schedule }])
  const existing = structuredClone(loadDebts()[0])
  const container = await render(Debt)
  await openPaymentPlan(container)
  const form = container.querySelector('form')
  await changeValue(form.querySelector('[aria-label="Debt name"]'), 'Another plan')
  await changeValue(form.querySelector('[aria-label="Balance Owing"]'), '100')
  await changeValue(form.querySelector('[aria-label="First payment date"]'), '2098-01-01')
  let prompt = ''
  browser.confirm = message => { prompt = message; return false }
  await submit(form)
  assert.match(prompt, /matches Existing plan.*can be legitimate/)
  assert.deepEqual(loadDebts(), [existing])
  browser.confirm = () => true
  await submit(form)
  const saved = loadDebts()
  assert.equal(saved.length, 2)
  assert.deepEqual(saved[0], existing)
  assert.notEqual(saved[0].id, saved[1].id)
  assert.deepEqual(saved[1].paymentSchedule.installments, schedule.installments)
})

test('a changed installment total is reviewed against the stated repayment without rewriting either value', async () => {
  const schedule = generatePaymentPlan('100', 4, '2098-01-01')
  saveDebts([{ id: 7, name: 'Statement plan', type: 'Other', startingBalance: 90, currentBalance: 100,
    interestRate: 0, accountId: 1, paymentHistory: [], paymentSchedule: schedule,
    statementDetails: { purchaseAmount: 90, totalInterest: 11, totalRepayment: 101 } }])
  const before = structuredClone(loadDebts()[0])
  const container = await render(Debt)
  await click(container.querySelector('[aria-label="Debt row: Statement plan"]'))
  await click(button(container, 'Edit Debt'))
  const form = container.querySelector('form')
  await changeValue(form.querySelector('[aria-label="Installment 1 amount"]'), '27')
  let prompt = ''
  browser.confirm = message => { prompt = message; return false }
  await submit(form)
  assert.match(prompt, /Installments total \$102\.00.*stated total repayment is \$101\.00/)
  assert.deepEqual(loadDebts()[0], before)
  browser.confirm = () => true
  await submit(form)
  const saved = loadDebts()[0]
  assert.equal(saved.paymentSchedule.installments[0].amount, 27)
  assert.equal(saved.statementDetails.totalRepayment, 101)
  assert.equal(saved.statementDetails.purchaseAmount, 90)
  assert.equal(saved.statementDetails.totalInterest, 11)
})

test('editing a partially paid plan keeps its verified balance, legacy totals, linked history and backup', async () => {
  saveDebts([{
    id: 7, name: 'Verified plan', provider: 'Example Finance', type: 'Other',
    startingBalance: 100, currentBalance: 67.42, interestRate: 0, minimumPayment: 30,
    accountId: 1, nextPaymentDue: '2027-01-18', paymentHistory: [],
    statementDetails: { purchaseAmount: 100, totalRepayment: 110, totalInterest: 10 },
    paymentSchedule: createPaymentPlan([
      { dueDate: '2027-01-18', amount: 20, paid: true },
      { dueDate: '2027-02-18', amount: 30 },
      { dueDate: '2027-03-18', amount: 50 }
    ])
  }])
  synchronizeDebtBills()
  createDebtPayment(7, 'verified-payment', { total: 30, principal: 30, date: '2027-02-17', accountId: 1 })
  setOccurrenceTransactionCleared(loadDebts()[0].paymentHistory[0].transactionId, true)
  const before = loadDebts()[0]
  const accounts = readAccountData()
  const container = await render(Debt)
  await click(container.querySelector('[aria-label="Debt row: Verified plan"]'))
  await click(button(container, 'Edit Debt'))
  let form = container.querySelector('form')
  assert.equal(form.querySelector('[aria-label="Balance Owing"]').value, '37.42')
  assert.equal(form.querySelector('[aria-label="Plan provider"]').value, 'Example Finance')
  assert.equal(form.querySelector('[aria-label="Total interest"]').value, '10')
  for (const label of ['Purchase amount', 'Total repayment', 'Current balance · amount still owed', 'Starting balance · original amount borrowed or owed']) {
    assert.equal(form.querySelector(`[aria-label="${label}"]`), null)
  }
  assert.ok(button(form, 'Use unpaid installment balance ($50.00)'))
  assert.equal(form.querySelector('[aria-label="Installment 2 status"]').disabled, true)
  await submit(form)
  assert.equal(container.querySelector('form'), null)
  let saved = loadDebts()[0]
  assert.equal(saved.currentBalance, before.currentBalance)
  assert.equal(saved.startingBalance, before.startingBalance)
  assert.equal(saved.nextPaymentDue, before.nextPaymentDue)
  assert.deepEqual(saved.statementDetails, before.statementDetails)
  assert.deepEqual(saved.paymentHistory, before.paymentHistory)
  assert.deepEqual(saved.paymentSchedule, before.paymentSchedule)
  await click(container.querySelector('[aria-label="Debt row: Verified plan"]'))
  await click(button(container, 'Edit Debt'))
  form = container.querySelector('form')
  await changeValue(form.querySelector('[aria-label="Balance Owing"]'), '40.17')
  await changeValue(form.querySelector('[aria-label="Installment 3 amount"]'), '55')
  assert.equal(form.querySelector('[aria-label="Balance Owing"]').value, '40.17')
  assert.ok(button(form, 'Use unpaid installment balance ($55.00)'))
  await submit(form)
  saved = loadDebts()[0]
  assert.equal(saved.currentBalance, 40.17)
  assert.deepEqual(saved.paymentHistory, before.paymentHistory)
  assert.deepEqual(readAccountData(), accounts)
  const backup = parseBackup(JSON.stringify(createBackupSnapshot(browser.localStorage)), browser.localStorage).backup
  await act(async () => restoreBackup(backup, browser.localStorage))
  assert.deepEqual(loadDebts()[0], saved)
})

test('debt edits preserve newer changes to other debts and reject a stale edit to the same debt', async () => {
  const plan = createPaymentPlan([
    { dueDate: '2098-01-01', amount: 40 },
    { dueDate: '2098-02-01', amount: 60 }
  ])
  saveDebts([1, 2].map(id => ({
    id, name: `Plan ${id}`, type: 'Other', startingBalance: 100, currentBalance: 100,
    interestRate: 0, accountId: 1, paymentHistory: [], paymentSchedule: structuredClone(plan)
  })))
  synchronizeDebtBills()
  const container = await render(Debt)
  await click(container.querySelector('[aria-label="Debt row: Plan 1"]'))
  await click(button(container, 'Edit Debt'))
  let form = container.querySelector('form')
  await changeValue(form.querySelector('[aria-label="Debt name"]'), 'Plan 1 edited')
  const stored = JSON.parse(browser.localStorage.getItem('money-honey-debts'))
  stored.debts[1].name = 'Plan 2 updated elsewhere'
  browser.localStorage.setItem('money-honey-debts', JSON.stringify(stored))
  await submit(form)
  assert.equal(loadDebts()[0].name, 'Plan 1 edited')
  assert.equal(loadDebts()[1].name, 'Plan 2 updated elsewhere')
  assert.deepEqual(loadDebts()[1].paymentSchedule, plan)

  await click(container.querySelector('[aria-label="Debt row: Plan 1 edited"]'))
  await click(button(container, 'Edit Debt'))
  form = container.querySelector('form')
  await changeValue(form.querySelector('[aria-label="Debt name"]'), 'Stale name')
  const changed = JSON.parse(browser.localStorage.getItem('money-honey-debts'))
  changed.debts[0].currentBalance = 80
  browser.localStorage.setItem('money-honey-debts', JSON.stringify(changed))
  await submit(form)
  assert.match(form.textContent, /changed while you were editing/)
  assert.equal(loadDebts()[0].name, 'Plan 1 edited')
  assert.equal(loadDebts()[0].currentBalance, 80)
  assert.equal(loadDebts()[1].name, 'Plan 2 updated elsewhere')
})

test('partial scanned schedules are preserved when plan inputs change', async () => {
  const Component = () => React.createElement(Debt, {
    statementExtractor: async () => parseDebtStatement([
      'Klarna', 'Merchant: Example Store', 'Category: Shopping', 'Remaining balance: $100.03',
      'Number of installments: 4', 'Payment 1 2026-11-20 $30 Unpaid', 'Payment 2 2026-12-04'
    ])
  })
  const container = await render(Component)
  await openPaymentPlan(container, true)
  await chooseStatementFile(container, 'Statement PDF', 'plan.pdf', 'application/pdf')
  const form = container.querySelector('form')
  assert.equal(form.querySelector('[aria-label="Installment 1 amount"]').value, '30')
  assert.equal(form.querySelector('[aria-label="Installment 2 amount"]').value, '')
  assert.equal(form.querySelector('[aria-label="Installment 3 date"]'), null)
  assert.equal(form.querySelector('[aria-label="Number of payments"]').value, '2')
  await submit(form)
  assert.ok(form.querySelector('[role="alert"]'))
  assert.equal(loadDebts().length, 0)
  await changeValue(form.querySelector('[aria-label="Balance Owing"]'), '110.03')
  assert.equal(form.querySelector('[aria-label="Installment 1 amount"]').value, '30')
  assert.equal(form.querySelector('[aria-label="Installment 2 amount"]').value, '')
  assert.equal(loadDebts().length, 0)
})

test('a provider summary without installment dates does not invent a schedule', async () => {
  const Component = () => React.createElement(Debt, {
    statementExtractor: async () => parseDebtStatement(['Afterpay', 'Remaining balance: $100.03'])
  })
  const container = await render(Component)
  await openPaymentPlan(container, true)
  await chooseStatementFile(container, 'Statement image')
  const form = container.querySelector('form')
  assert.equal(form.querySelector('[aria-label="Installment 1 date"]'), null)
  assert.equal(loadDebts().length, 0)
})

test('regular Debt stays free of installment editors and Bill scanning fills a reviewed draft', async () => {
  let container = await render(Debt)
  await openManualDebt(container)
  let form = container.querySelector('form')
  assert.equal(form.querySelector('[aria-label="Installment 1 date"]'), null)
  assert.equal(form.querySelector('[aria-label="Payment setup"]'), null)
  const Component = () => React.createElement(Bills, {
    statementExtractor: async () => parseBillStatement([
      'Biller: City Electric', 'Amount due: $81.23', `Due date: ${localDate()}`, 'Category: Housing & Utilities'
    ])
  })
  container = await reload(Component, container)
  await click(button(container, 'Add bill'))
  form = container.querySelector('form')
  const before = readAccountData()
  await click(button(form, 'Scan / Upload Statement'))
  await chooseStatementFile(form, 'Statement image')
  await click(button(form, 'Apply Suggestions to Form'))
  assert.equal(form.querySelector('[aria-label="Bill name"]').value, 'City Electric')
  assert.equal(form.querySelector('[aria-label="Amount"]').value, '81.23')
  assert.equal(form.querySelector('[aria-label="Category"]').value, 'Housing & Utilities')
  assert.equal(form.querySelector('[aria-label="Due date"]').value, localDate())
  assert.deepEqual(readAccountData(), before)
  await submit(form)
  assert.equal(container.querySelector('form'), null)
  assert.ok(button(container, 'Pay City Electric'))
  assert.deepEqual(readAccountData(), before)
})

test('Debt floating menu toggles, dismisses outside or with Escape, and never opens a choice dialog or saves data', async () => {
  const container = await render(Debt)
  const before = ['money-honey-debts', 'money-honey-account-data', 'money-honey-bills'].map(key => browser.localStorage.getItem(key))
  const trigger = button(container, 'Add debt')
  assert.equal(trigger.getAttribute('aria-expanded'), 'false')
  assert.equal(container.querySelector('#debt-add-actions'), null)
  await click(trigger)
  assert.equal(trigger.getAttribute('aria-expanded'), 'true')
  assert.equal(trigger.getAttribute('aria-controls'), 'debt-add-actions')
  assert.equal(container.querySelector('[role="dialog"]'), null)
  assert.deepEqual([...container.querySelectorAll('#debt-add-actions button')].map(item => item.getAttribute('aria-label') || item.textContent.trim()), ['Add Manually', 'Scan / Upload', 'Add Payment Plan'])
  await click(button(container, 'Close add debt menu'))
  assert.equal(trigger.getAttribute('aria-expanded'), 'false')
  assert.equal(container.querySelector('#debt-add-actions'), null)
  await click(trigger)
  await act(async () => container.querySelector('h1').dispatchEvent(new browser.Event('pointerdown', { bubbles: true })))
  assert.equal(trigger.getAttribute('aria-expanded'), 'false')
  await click(trigger)
  await act(async () => browser.document.dispatchEvent(new browser.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
  assert.equal(trigger.getAttribute('aria-expanded'), 'false')
  assert.equal(browser.document.activeElement, trigger)
  assert.deepEqual(['money-honey-debts', 'money-honey-account-data', 'money-honey-bills'].map(key => browser.localStorage.getItem(key)), before)
})

test('floating actions open the existing forms directly and stay closed after forms or scanning close', async () => {
  const container = await render(Debt)
  await openManualDebt(container)
  assert.ok(container.querySelector('[aria-label="Add debt form"] form'))
  assert.equal(container.querySelector('[aria-label="Statement autofill"]'), null)
  assert.equal(container.querySelector('#debt-add-actions'), null)
  await click(button(container.querySelector('form'), 'Cancel'))
  assert.equal(button(container, 'Add debt').getAttribute('aria-expanded'), 'false')
  await click(button(container, 'Add debt'))
  await click(button(container, 'Scan / Upload'))
  assert.ok(container.querySelector('[role="dialog"][aria-labelledby="statement-scan-title"]'))
  assert.equal(container.querySelector('#debt-add-actions'), null)
  await click(button(container, 'Cancel'))
  assert.equal(container.querySelector('[role="dialog"]'), null)
  assert.equal(button(container, 'Add debt').getAttribute('aria-expanded'), 'false')
})

test('compact scanner has labeled upload rows, concise copy and accessible keyboard dismissal', async () => {
  const container = await render(Debt)
  await click(button(container, 'Add debt'))
  await click(button(container, 'Scan / Upload'))
  const dialog = container.querySelector('.statement-scan-dialog')
  assert.equal(dialog.getAttribute('aria-modal'), 'true')
  assert.equal(dialog.querySelector('h2').textContent.trim(), 'Scan Statement')
  assert.equal(dialog.querySelector(`#${dialog.getAttribute('aria-describedby')}`).textContent.trim(), 'Add a photo or PDF to fill in your debt details.')
  assert.equal(dialog.querySelector('.statement-scan-privacy').textContent, 'Processed privately on your device · 15 MB max')
  assert.doesNotMatch(dialog.textContent, /English summary|5 PDF pages|nothing is saved automatically/i)
  const before = browser.localStorage.getItem('money-honey-debts')
  for (const [label, inputLabel] of [
    ['Take Photo', 'Statement camera photo'], ['Choose Image', 'Statement image'], ['Choose PDF', 'Statement PDF']
  ]) {
    const action = button(dialog, label)
    assert.ok(action.classList.contains('statement-scan-choice'))
    assert.equal(action.querySelectorAll('svg[aria-hidden="true"]').length, 2)
    let clicked = false
    dialog.querySelector(`[aria-label="${inputLabel}"]`).addEventListener('click', () => { clicked = true })
    await click(action)
    assert.equal(clicked, true)
  }
  assert.equal(browser.localStorage.getItem('money-honey-debts'), before)
  const camera = button(dialog, 'Take Photo')
  const cancel = button(dialog, 'Cancel')
  await act(async () => camera.focus())
  await act(async () => document.dispatchEvent(new browser.KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true })))
  assert.equal(document.activeElement, cancel)
  await act(async () => document.dispatchEvent(new browser.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })))
  assert.equal(document.activeElement, camera)
  await act(async () => document.dispatchEvent(new browser.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })))
  assert.equal(container.querySelector('.statement-scan-dialog'), null)
  assert.equal(document.activeElement, button(container, 'Add debt'))
})

test('navigating away from Debt discards an expanded floating menu', async () => {
  const container = await render(App)
  const nav = container.querySelector('nav')
  await click(nav.children[4])
  await click(button(container, 'Add debt'))
  assert.ok(container.querySelector('#debt-add-actions'))
  await click(nav.children[0])
  assert.equal(container.querySelector('.debt-fab:not(.home-fab)'), null)
  await click(nav.children[4])
  assert.equal(container.querySelector('#debt-add-actions'), null)
  assert.equal(button(container, 'Add debt').getAttribute('aria-expanded'), 'false')
})

test('Debt floating scan action opens the existing scanner and extracted suggestions open the unsaved normal form', async () => {
  let scannedFile
  const Component = () => React.createElement(Debt, {
    statementExtractor: async file => {
      scannedFile = file
      return parseDebtStatement([
        'Creditor: Example Bank', 'Credit Card Statement', 'Account ending in 0012',
        'Current Balance: $800.15', 'Minimum Payment Due: $25.50'
      ])
    }
  })
  const container = await render(Component)
  const before = ['money-honey-debts', 'money-honey-account-data', 'money-honey-bills'].map(key => browser.localStorage.getItem(key))
  assert.equal(container.querySelector('[aria-label="Statement autofill"]'), null)
  await click(button(container, 'Add debt'))
  assert.equal(container.querySelector('form'), null)
  assert.equal(container.querySelector('[role="dialog"]'), null)
  assert.ok(button(container, 'Add Manually'))
  await click(button(container, 'Scan / Upload'))
  assert.equal(container.querySelector('#debt-add-actions'), null)
  assert.equal(container.querySelector('[aria-label="Statement camera photo"]').getAttribute('capture'), 'environment')
  assert.equal(container.querySelector('[aria-label="Statement image"]').hasAttribute('capture'), false)
  assert.match(container.querySelector('[aria-label="Statement PDF"]').accept, /application\/pdf/)
  await chooseStatementFile(container, 'Statement image')
  const form = container.querySelector('form')
  assert.equal(button(container, 'Add debt').getAttribute('aria-expanded'), 'false')
  assert.equal(scannedFile.name, 'statement.png')
  assert.equal(form.querySelector('[aria-label="Debt name"]').value, 'Example Bank')
  assert.equal(form.querySelector('[aria-label="Current balance · amount still owed"]').value, '800.15')
  assert.match(form.textContent, /Statement scanned\. Review your information before saving\./)
  assert.doesNotMatch(form.textContent, /Not determined:/)
  assert.equal(form.querySelector('[aria-label="Statement autofill"]'), null)
  await changeValue(form.querySelector('[aria-label="Current balance · amount still owed"]'), '912.34')
  assert.equal(form.querySelector('[aria-label="Debt name"]').value, 'Example Bank')
  assert.equal(form.querySelector('[aria-label="Account Last 4 Digits"]').value, '0012')
  assert.equal(form.querySelector('[aria-label="Current balance · amount still owed"]').value, '912.34')
  assert.equal(form.querySelector('[aria-label="Minimum payment · amount due each cycle (optional)"]').value, '25.5')
  assert.equal(form.querySelector('[aria-label="Credit Limit"]').value, '')
  assert.equal(form.querySelector('[aria-label="Assigned To"]').value, '')
  assert.deepEqual(['money-honey-debts', 'money-honey-account-data', 'money-honey-bills'].map(key => browser.localStorage.getItem(key)), before)
})

test('editing a scanned debt requires overwrite approval and preserves payoff history and assignments', async () => {
  const debt = {
    id: 8, name: 'Existing card', type: 'Credit Card', startingBalance: 2000, currentBalance: 800,
    creditLimit: 5000, assignedTo: 'Joint', accountLast4: '0042',
    paymentHistory: [{ id: 'old-payment', total: 1200, principal: 1200, date: localDate() }]
  }
  browser.localStorage.setItem('money-honey-debts', JSON.stringify({ version: 1, debts: [debt] }))
  const Component = () => React.createElement(Debt, {
    statementExtractor: async () => parseDebtStatement(['Creditor: Detected Bank', 'Current Balance: $900.25', 'Credit Limit: $6,000'])
  })
  const container = await render(Component)
  await click(container.querySelector('[aria-label="Debt row: Existing card"]'))
  await click(button(container, 'Edit Debt'))
  const before = browser.localStorage.getItem('money-honey-debts')
  const accountsBefore = browser.localStorage.getItem('money-honey-account-data')
  await click(button(container, 'Scan / Upload Statement'))
  await chooseStatementFile(container, 'Statement PDF', 'statement.pdf', 'application/pdf')
  const form = container.querySelector('form')
  await click(form.querySelector('[aria-label="Use Creditor / Debt Name"]'))
  let confirmation = ''
  browser.confirm = message => { confirmation = message; return false }
  await click(button(form, 'Apply Suggestions to Form'))
  assert.match(confirmation, /Credit Limit, Current Balance/)
  assert.doesNotMatch(confirmation, /Creditor/)
  assert.equal(form.querySelector('[aria-label="Current balance · amount still owed"]').value, '800')
  assert.ok(form.querySelector('[aria-label="Review statement suggestions"]'))
  browser.confirm = () => true
  await click(button(form, 'Apply Suggestions to Form'))
  assert.equal(form.querySelector('[aria-label="Current balance · amount still owed"]').value, '900.25')
  assert.equal(form.querySelector('[aria-label="Credit Limit"]').value, '6000')
  assert.equal(form.querySelector('[aria-label="Debt name"]').value, 'Existing card')
  assert.equal(browser.localStorage.getItem('money-honey-debts'), before)
  await submit(form)
  const saved = JSON.parse(browser.localStorage.getItem('money-honey-debts')).debts[0]
  assert.equal(saved.startingBalance, 2000)
  assert.deepEqual(saved.paymentHistory, debt.paymentHistory)
  assert.equal(saved.assignedTo, 'Joint')
  assert.equal(saved.accountLast4, '0042')
  assert.equal(saved.currentBalance, 900.25)
  assert.equal(browser.localStorage.getItem('money-honey-account-data'), accountsBefore)
})

test('cancelled scans ignore late results and unsupported files show an error without changing the draft', async () => {
  let finish
  let scanSignal
  const Component = () => React.createElement(Debt, {
    statementExtractor: (file, { signal, onProgress }) => {
      scanSignal = signal
      onProgress('Reading image on your device...')
      return new Promise(resolve => { finish = resolve })
    }
  })
  let container = await render(Component)
  await click(button(container, 'Add debt'))
  await click(button(container, 'Scan / Upload'))
  await chooseStatementFile(container, 'Statement image')
  assert.match(container.querySelector('[role="status"]').textContent, /Reading image on your device/)
  assert.equal(button(container, 'Take Photo').disabled, true)
  assert.equal(button(container, 'Enter Manually').disabled, false)
  await click(button(container, 'Cancel Reading'))
  assert.equal(scanSignal.aborted, true)
  await openManualDebt(container)
  assert.equal(container.querySelector('[aria-label="Statement autofill"]'), null)
  await changeValue(container.querySelector('[aria-label="Debt name"]'), 'Manual draft')
  await act(async () => finish(parseDebtStatement(['Creditor: Late Bank'])))
  assert.equal(container.querySelector('[aria-label="Debt name"]').value, 'Manual draft')
  assert.equal(container.querySelector('[aria-label="Review statement suggestions"]'), null)
  container = await render(Debt)
  await click(button(container, 'Add debt'))
  await click(button(container, 'Scan / Upload'))
  await chooseStatementFile(container, 'Statement PDF', 'unsupported.txt', 'text/plain')
  assert.match(container.querySelector('[role="alert"]').textContent, /Unsupported file/)
  assert.doesNotMatch(container.textContent, /Not determined:/)
  assert.equal(container.querySelector('form'), null)
  assert.ok(button(container, 'Retry Reading'))
  await click(button(container, 'Enter Manually'))
  assert.equal(container.querySelector('[aria-label="Debt name"]').value, '')
})

test('a failed scanner can retry or return to manual entry without saving a debt', async () => {
  let attempts = 0
  const container = await render(() => React.createElement(Debt, {
    statementExtractor: async () => {
      attempts += 1
      if (attempts === 1) throw Object.assign(new Error('Reader initialization failed: local assets unavailable.'), { name: 'StatementScanError' })
      return parseDebtStatement(['Creditor: Recovered Bank', 'Current Balance: $123.45'])
    }
  }))
  const before = browser.localStorage.getItem('money-honey-debts')
  await click(button(container, 'Add debt'))
  await click(button(container, 'Scan / Upload'))
  await chooseStatementFile(container, 'Statement image')
  assert.match(container.querySelector('[role="alert"]').textContent, /initialization failed/)
  assert.ok(button(container, 'Enter Manually'))
  await click(button(container, 'Retry Reading'))
  assert.equal(attempts, 2)
  assert.equal(container.querySelector('[aria-label="Debt name"]').value, 'Recovered Bank')
  assert.equal(container.querySelector('[aria-label="Current balance · amount still owed"]').value, '123.45')
  assert.equal(browser.localStorage.getItem('money-honey-debts'), before)
})

test('one-field and two-field scans fill the normal Add Debt form while uncertain fields stay blank', async () => {
  for (const [lines, balance, apr, date] of [
    [['APR: 24.99%'], '', '24.99', ''],
    [['Current remaining balance', '$296.74', 'Next payment date', 'November 16, 2026'], '296.74', '', '2026-11-16']
  ]) {
    const container = await render(() => React.createElement(Debt, {
      statementExtractor: async () => parseDebtStatement(lines)
    }))
    const before = ['money-honey-debts', 'money-honey-bills', 'money-honey-account-data'].map(key => browser.localStorage.getItem(key))
    await click(button(container, 'Add debt'))
    await click(button(container, 'Scan / Upload'))
    await chooseStatementFile(container, 'Statement image')
    const form = container.querySelector('form')
    assert.ok(form)
    assert.match(form.textContent, /Statement scanned\. Review your information before saving\./)
    assert.equal(form.querySelector('[aria-label="Debt name"]').value, '')
    assert.equal(form.querySelector('[aria-label="Debt type"]').value, '')
    assert.equal(form.querySelector('[aria-label="Account Last 4 Digits"]').value, '')
    assert.equal(form.querySelector('[aria-label="Current balance · amount still owed"]').value, balance)
    assert.equal(form.querySelector('[aria-label="Interest rate · annual percentage (optional)"]').value, apr)
    assert.equal(form.querySelector('[aria-label="Next Payment Due"]').value, date)
    assert.equal(form.querySelector('[aria-label="Minimum payment · amount due each cycle (optional)"]').value, '')
    assert.deepEqual([...form.querySelector('[aria-label="Payment Frequency"]').options].map(option => option.value), ['weekly', 'biweekly', 'twice-monthly', 'monthly', 'quarterly', 'semiannual', 'annual'])
    assert.equal(form.querySelector('[role="alert"]'), null)
    assert.doesNotMatch(form.textContent, /Not determined|Total Installments|Original Purchase/)
    await changeValue(form.querySelector('[aria-label="Debt name"]'), 'Manually completed name')
    assert.equal(form.querySelector('[aria-label="Current balance · amount still owed"]').value, balance)
    assert.deepEqual(['money-honey-debts', 'money-honey-bills', 'money-honey-account-data'].map(key => browser.localStorage.getItem(key)), before)
    await click(button(form, 'Cancel'))
  }
})

test('failed and partial scans preserve manual debt edits, allow typing while reading and never save automatically', async () => {
  const debt = { id: 8, name: 'Existing card', type: 'Credit Card', startingBalance: 2000, currentBalance: 800, creditLimit: 5000, paymentHistory: [] }
  browser.localStorage.setItem('money-honey-debts', JSON.stringify({ version: 1, debts: [debt] }))
  let rejectReading
  let attempts = 0
  const container = await render(() => React.createElement(Debt, {
    statementExtractor: async (file, { onProgress }) => {
      attempts += 1
      if (attempts > 1) return parseDebtStatement(['Next payment date: November 16, 2026'])
      onProgress('Reading text on your device... 50%')
      return new Promise((resolve, reject) => { rejectReading = reject })
    }
  }))
  await click(container.querySelector('[aria-label="Debt row: Existing card"]'))
  await click(button(container, 'Edit Debt'))
  const form = container.querySelector('form')
  const before = ['money-honey-debts', 'money-honey-bills', 'money-honey-account-data'].map(key => browser.localStorage.getItem(key))
  await changeValue(form.querySelector('[aria-label="Debt name"]'), 'My manual name')
  await changeValue(form.querySelector('[aria-label="Credit Limit"]'), '6000.50')
  await click(button(form, 'Scan / Upload Statement'))
  await chooseStatementFile(container, 'Statement image')
  assert.match(form.textContent, /Reading text on your device/)
  await changeValue(form.querySelector('[aria-label="Interest rate · annual percentage (optional)"]'), '18.50')
  await changeValue(form.querySelector('[aria-label="Current balance · amount still owed"]'), '734.56')
  await act(async () => rejectReading(Object.assign(new Error('We read text, but could not identify debt fields. Try the summary page or enter them manually.'), { name: 'StatementScanError' })))
  assert.match(form.querySelector('[role="alert"]').textContent, /could not identify debt fields/)
  assert.doesNotMatch(form.textContent, /Not determined:/)
  await click(button(form, 'Retry Reading'))
  assert.match(form.textContent, /We found 1 field/)
  assert.equal(form.querySelectorAll('[aria-label^="Scanned "]').length, 1)
  await click(button(form, 'Apply Suggestions to Form'))
  assert.equal(form.querySelector('[aria-label="Debt name"]').value, 'My manual name')
  assert.equal(form.querySelector('[aria-label="Credit Limit"]').value, '6000.50')
  assert.equal(form.querySelector('[aria-label="Interest rate · annual percentage (optional)"]').value, '18.50')
  assert.equal(form.querySelector('[aria-label="Current balance · amount still owed"]').value, '734.56')
  assert.equal(form.querySelector('[aria-label="Next Payment Due"]').value, '2026-11-16')
  assert.match(form.textContent, /Statement scanned\. Review your information before saving\./)
  assert.deepEqual(['money-honey-debts', 'money-honey-bills', 'money-honey-account-data'].map(key => browser.localStorage.getItem(key)), before)
})

test('statement scans keep reference amounts without exposing advanced fields or choosing a complex schedule', async () => {
  const container = await render(() => React.createElement(Debt, { statementExtractor: async () => parseDebtStatement([
    'The Home Depot', 'Purchase date', 'May 15, 2026',
    'Purchase amount', '$1,568.00', 'Total interest', '$121.90',
    'APR', '24.99%', 'Total repayment amount', '$1,780.64', 'Amount already paid', '$1,483.90',
    'Current remaining balance', '$296.74', '5 of 6 payments completed',
    'Next scheduled payment', '$296.74', 'Next payment date', 'November 16, 2026'
  ]) }))
  await click(button(container, 'Add debt'))
  await click(button(container, 'Scan / Upload'))
  await chooseStatementFile(container, 'Statement PDF', 'installment.pdf', 'application/pdf')
  const form = container.querySelector('form')
  assert.match(form.textContent, /Statement scanned\. Review your information before saving\./)
  assert.doesNotMatch(form.textContent, /statement totals differ|Developer|confidence/i)
  assert.equal(form.querySelector('[aria-label="Debt type"]').value, 'Other')
  assert.equal(form.querySelector('[aria-label="Current balance · amount still owed"]').value, '296.74')
  assert.equal(form.querySelector('[aria-label="Minimum payment · amount due each cycle (optional)"]').value, '296.74')
  for (const label of ['Original Purchase Amount', 'Original Total Repayment', 'Amount Already Paid', 'Total Installments', 'Completed Installments']) {
    assert.equal(form.querySelector(`[aria-label="${label}"]`), null)
  }
  assert.equal(form.querySelector('[aria-label="Payment Frequency"]').value, 'monthly')
  assert.equal(form.querySelector('[aria-label="Next Payment Due"]').value, '2026-11-16')
  assert.equal(form.querySelector('[aria-label="Starting balance · original amount borrowed or owed"]').value, '1568')
  await changeValue(form.querySelector('[aria-label="Starting balance · original amount borrowed or owed"]'), '1780.64')
  await changeValue(form.querySelector('[aria-label="Assigned To"]'), 'Joint')
  await submit(form)
  const saved = JSON.parse(browser.localStorage.getItem('money-honey-debts')).debts[0]
  assert.deepEqual(saved.paymentHistory, [])
  assert.equal(saved.currentBalance, 296.74)
  assert.equal(saved.startingBalance, 1780.64)
  assert.equal(saved.assignedTo, 'Joint')
  assert.equal(saved.creditLimit, null)
  assert.deepEqual(saved.statementDetails, { purchaseAmount: 1568, totalRepayment: 1780.64, totalInterest: 121.90, amountAlreadyPaid: 1483.9, nextPaymentAmount: 296.74 })
  assert.equal(saved.paymentSchedule.kind, 'monthly')
  assert.equal(saved.paymentSchedule.completedInstallments, 0)
  const bills = JSON.parse(browser.localStorage.getItem('money-honey-bills')).bills.filter(item => item.debtId === saved.id)
  assert.equal(bills.length, 1)
  assert.equal(bills[0].amount, 296.74)
  assert.deepEqual(bills[0].paymentHistory, [])
  assert.equal(readAccountData().transactions.length, 0)
  assert.doesNotMatch(container.querySelector('[aria-label="Debt row: The Home Depot"]').textContent, /installments/)
})

test('a Home Depot-style OCR scan shows every supported field in the rendered Add Debt form without saving', async () => {
  const container = await render(() => React.createElement(Debt, {
    statementExtractor: async () => parseDebtStatement(getReliableOcrLines(homeDepotOcrData))
  }))
  const before = ['money-honey-debts', 'money-honey-bills', 'money-honey-account-data'].map(key => browser.localStorage.getItem(key))
  await click(button(container, 'Add debt'))
  await click(button(container, 'Scan / Upload'))
  await chooseStatementFile(container, 'Statement image')
  const form = container.querySelector('form')
  const field = label => form.querySelector(`[aria-label="${label}"]`).value
  assert.equal(field('Debt name'), 'The Home Depot')
  assert.equal(field('Debt type'), 'Other')
  assert.equal(field('Starting balance · original amount borrowed or owed'), '1568')
  assert.equal(field('Current balance · amount still owed'), '296.74')
  assert.equal(field('Interest rate · annual percentage (optional)'), '24.99')
  assert.equal(field('Minimum payment · amount due each cycle (optional)'), '296.74')
  assert.equal(field('Next Payment Due'), '2026-11-16')
  assert.equal(field('Account Last 4 Digits'), '')
  assert.equal(field('Payment Frequency'), 'monthly')
  assert.equal(form.querySelector('[aria-label="Credit Limit"]'), null)
  assert.match(form.textContent, /Statement scanned\. Review your information before saving\./)
  await changeValue(form.querySelector('[aria-label="Debt name"]'), 'Home Depot plan')
  assert.equal(field('Current balance · amount still owed'), '296.74')
  assert.deepEqual(['money-honey-debts', 'money-honey-bills', 'money-honey-account-data'].map(key => browser.localStorage.getItem(key)), before)
})

test('Payment Frequency offers the recurring options, defaults to Monthly and saves an open-ended Every 2 Weeks plan', async () => {
  const container = await render(Debt)
  await openManualDebt(container)
  const form = container.querySelector('form')
  const frequency = form.querySelector('[aria-label="Payment Frequency"]')
  assert.equal(frequency.value, 'monthly')
  assert.deepEqual([...frequency.options].map(option => option.textContent), [
    'Weekly', 'Every 2 Weeks', 'Twice a Month', 'Monthly', 'Every 3 Months', 'Every 6 Months', 'Annually'
  ])
  assert.equal(form.querySelector('[aria-label="First payment day"]'), null)
  await changeValue(form.querySelector('[aria-label="Debt name"]'), 'Biweekly loan')
  await changeValue(form.querySelector('[aria-label="Debt type"]'), 'Other')
  await changeValue(form.querySelector('[aria-label="Starting balance · original amount borrowed or owed"]'), '500')
  await changeValue(form.querySelector('[aria-label="Current balance · amount still owed"]'), '100')
  await changeValue(form.querySelector('[aria-label="Minimum payment · amount due each cycle (optional)"]'), '25')
  await changeValue(form.querySelector('[aria-label="Next Payment Due"]'), '2026-11-16')
  await changeValue(form.querySelector('[aria-label="Payment Frequency"]'), 'biweekly')
  for (const label of ['Total Installments', 'Completed Installments', 'Installment Amount', 'First Payment Due Date']) {
    assert.equal(form.querySelector(`[aria-label="${label}"]`), null)
  }
  await submit(form)
  const debt = JSON.parse(browser.localStorage.getItem('money-honey-debts')).debts[0]
  assert.equal(debt.paymentSchedule.frequency, 'biweekly')
  assert.equal(debt.paymentSchedule.totalInstallments, null)
  assert.equal(debt.paymentSchedule.startDate, '2026-11-16')
  const bill = JSON.parse(browser.localStorage.getItem('money-honey-bills')).bills.find(item => item.debtId === debt.id)
  assert.equal(bill.frequency, 'biweekly')
  assert.equal(bill.amount, 25)
  assert.deepEqual(getBillOccurrencesInRange([bill], '2026-11-01', '2027-01-31').map(item => item.dueDate),
    ['2026-11-16', '2026-11-30', '2026-12-14', '2026-12-28', '2027-01-11', '2027-01-25'])
})

test('Twice a Month picks two payment days and requires Next Payment Due to fall on one of them', async () => {
  const container = await render(Debt)
  await openManualDebt(container)
  const form = container.querySelector('form')
  await changeValue(form.querySelector('[aria-label="Debt name"]'), 'Twice monthly')
  await changeValue(form.querySelector('[aria-label="Debt type"]'), 'Other')
  await changeValue(form.querySelector('[aria-label="Starting balance · original amount borrowed or owed"]'), '500')
  await changeValue(form.querySelector('[aria-label="Current balance · amount still owed"]'), '400')
  await changeValue(form.querySelector('[aria-label="Minimum payment · amount due each cycle (optional)"]'), '50')
  await changeValue(form.querySelector('[aria-label="Next Payment Due"]'), '2027-01-15')
  await changeValue(form.querySelector('[aria-label="Payment Frequency"]'), 'twice-monthly')
  assert.equal(form.querySelector('[aria-label="First payment day"]').value, '15')
  assert.equal(form.querySelector('[aria-label="Second payment day"]').value, '30')
  await changeValue(form.querySelector('[aria-label="First payment day"]'), '10')
  await submit(form)
  assert.match(form.querySelector('[role="alert"]').textContent, /must fall on one of the two payment days/)
  await changeValue(form.querySelector('[aria-label="First payment day"]'), '15')
  await changeValue(form.querySelector('[aria-label="Second payment day"]'), '31')
  await submit(form)
  const debt = JSON.parse(browser.localStorage.getItem('money-honey-debts')).debts[0]
  assert.deepEqual(debt.paymentSchedule.daysOfMonth, [15, 31])
  const bill = JSON.parse(browser.localStorage.getItem('money-honey-bills')).bills.find(item => item.debtId === debt.id)
  assert.deepEqual(getBillOccurrencesInRange([bill], '2027-01-01', '2027-03-01').map(item => item.dueDate),
    ['2027-01-15', '2027-01-31', '2027-02-15', '2027-02-28'])
})

test('editing a saved unpaid Pay in 4 plan keeps it as four payments and recalculates from the balance', async () => {
  saveDebts([{
    id: 8, name: 'Four payments', type: 'Other', startingBalance: 75.01, currentBalance: 75.01,
    minimumPayment: null, interestRate: 0, nextPaymentDue: '2026-11-17', paymentHistory: [],
    paymentSchedule: { kind: 'pay-in-4', frequency: 'biweekly', startDate: '2026-11-17', totalInstallments: 4, completedInstallments: 0, remainingTotal: 75.01, installmentAmount: null }
  }], browser.localStorage)
  synchronizeDebtBills(browser.localStorage)
  const container = await render(Debt)
  assert.match(container.querySelector('[aria-label="Debt row: Four payments"]').textContent, /Next payment \$18\.75/)
  await click(container.querySelector('[aria-label="Debt row: Four payments"]'))
  await click(button(container, 'Edit Debt'))
  const editForm = container.querySelector('form')
  const frequency = editForm.querySelector('[aria-label="Payment Frequency"]')
  assert.equal(frequency.value, 'pay-in-4')
  assert.equal(frequency.selectedOptions[0].textContent, 'Pay in 4 (saved plan)')
  assert.equal(editForm.querySelector('[aria-label="Starting balance · original amount borrowed or owed"]'), null)
  await changeValue(editForm.querySelector('[aria-label="Current balance · amount still owed"]'), '100.03')
  assert.match(editForm.textContent, /Next scheduled payment: \$25\.00 · Nov 17, 2026/)
  await submit(editForm)
  const saved = loadDebts(browser.localStorage)[0]
  assert.equal(saved.paymentSchedule.kind, 'pay-in-4')
  assert.equal(saved.paymentSchedule.totalInstallments, 4)
  const editedBill = JSON.parse(browser.localStorage.getItem('money-honey-bills')).bills.find(item => item.debtId === 8)
  assert.equal(editedBill.frequency, 'debt-installments')
  assert.deepEqual(editedBill.occurrenceOverrides.map(item => [item.dueDate, item.amount]), [
    ['2026-11-17', 25], ['2026-12-01', 25], ['2026-12-15', 25], ['2026-12-29', 25.03]
  ])
  assert.equal(saved.paymentHistory.length, 0)
})

test('editing a paid Pay in 4 plan keeps its original allocation, transactions and cleared status', async () => {
  saveDebts([{
    id: 8, name: 'Four payments', type: 'Other', startingBalance: 100.01, currentBalance: 100.01,
    minimumPayment: null, interestRate: 0, nextPaymentDue: '2026-11-16', paymentHistory: [],
    paymentSchedule: { kind: 'pay-in-4', frequency: 'biweekly', startDate: '2026-11-16', totalInstallments: 4, completedInstallments: 0, remainingTotal: 100.01 }
  }], browser.localStorage)
  synchronizeDebtBills(browser.localStorage)
  createDebtPayment(8, 'first-payment', { total: 25, principal: 25, date: '2026-11-16', accountId: 1 }, browser.localStorage)
  const accounts = readAccountData()
  await act(async () => setOccurrenceTransactionCleared(accounts.transactions[0].id, true))
  const container = await render(Debt)
  const before = loadDebts(browser.localStorage)[0]
  const transactionsBefore = readAccountData().transactions
  await click(container.querySelector('[aria-label="Debt row: Four payments"]'))
  await click(button(container, 'Edit Debt'))
  const form = container.querySelector('form')
  assert.match(form.textContent, /Next scheduled payment: \$25\.00 · Nov 30, 2026/)
  assert.equal(form.querySelector('[aria-label="Current balance · amount still owed"]').value, '75.01')
  await changeValue(form.querySelector('[aria-label="Payment Frequency"]'), 'monthly')
  assert.equal(form.querySelector('[aria-label="Payment Frequency"]').value, 'pay-in-4')
  assert.match(form.querySelector('[role="alert"]').textContent, /kept to protect its links/)
  await changeValue(form.querySelector('[aria-label="Debt name"]'), 'Renamed plan')
  await submit(form)
  const after = loadDebts(browser.localStorage)[0]
  assert.equal(after.name, 'Renamed plan')
  assert.equal(after.currentBalance, before.currentBalance)
  assert.equal(after.startingBalance, before.startingBalance)
  assert.deepEqual(after.paymentSchedule, before.paymentSchedule)
  assert.deepEqual(after.paymentHistory, before.paymentHistory)
  assert.deepEqual(readAccountData().transactions, transactionsBefore)
  assert.equal(readAccountData().transactions[0].cleared, true)
})

test('legacy custom schedules and hidden statement values survive compact form edits without migration', async () => {
  const schedule = { kind: 'custom', frequency: 'days', intervalDays: 10, startDate: '2026-11-16',
    totalInstallments: 6, completedInstallments: 5, remainingTotal: 296.74,
    dateAdjustments: [{ scheduledDate: '2026-11-16', dueDate: '2026-11-17' }] }
  const statementDetails = { purchaseAmount: 1568, totalRepayment: 1780.64, totalInterest: 121.9, amountAlreadyPaid: 1483.9, nextPaymentAmount: 296.74 }
  saveDebts([{ id: 8, name: 'Saved custom plan', type: 'Other', startingBalance: 1780.64, currentBalance: 296.74,
    paymentHistory: [], paymentSchedule: schedule, statementDetails }], browser.localStorage)
  const container = await render(Debt)
  await click(container.querySelector('[aria-label="Debt row: Saved custom plan"]'))
  await click(button(container, 'Edit Debt'))
  const form = container.querySelector('form')
  assert.match(form.textContent, /existing schedule is kept/)
  assert.doesNotMatch(form.textContent, /Original Purchase Amount|Total Interest|Completed Before|Review \/ adjust/)
  await changeValue(form.querySelector('[aria-label="Debt name"]'), 'Renamed custom plan')
  await submit(form)
  const saved = loadDebts(browser.localStorage)[0]
  assert.deepEqual(saved.paymentSchedule, schedule)
  assert.deepEqual(saved.statementDetails, statementDetails)
  assert.equal(saved.currentBalance, 296.74)
  assert.equal(saved.startingBalance, 1780.64)
  assert.deepEqual(saved.paymentHistory, [])
  assert.equal(readAccountData().transactions.length, 0)
})

test('More opens Settings and Categories & Payees has a back path', async () => {
  const container = await render(App)
  const more = container.querySelector('nav')?.lastElementChild
  assert.ok(more)
  await click(more)
  assert.match(container.textContent, /More/)
  await click([...container.querySelectorAll('button')].find(item => item.textContent.includes('Settings')))
  assert.match(container.textContent, /Categories & Payees/)
  await click([...container.querySelectorAll('button')].find(item => item.textContent.includes('Categories & Payees')))
  await click([...container.querySelectorAll('button')].find(item => item.textContent.includes('Settings')))
  assert.equal(container.querySelector('h1')?.textContent, 'Settings')
})

function categoryNames(container, type) {
  const heading = [...container.querySelectorAll('h3')].find(item => item.textContent === `${type} categories`)
  return [...heading.parentElement.querySelectorAll('button')].map(item => item.textContent.trim())
}

test('preset and custom category deletion persists without reassigning or deleting any financial records', async () => {
  const data = readAccountData()
  data.transactions = [
    { id: 1, accountId: 1, name: 'Food', category: 'Groceries', amount: -50, date: localDate(), cleared: true },
    { id: 2, accountId: 1, name: 'Return', category: 'Groceries', amount: 10, date: localDate(), cleared: false },
    { id: 3, accountId: 1, name: 'Income', category: 'Groceries', categoryType: 'income', amount: 20, date: localDate(), cleared: true }
  ]
  browser.localStorage.setItem('money-honey-account-data', JSON.stringify(data))
  browser.localStorage.setItem('money-honey-categories', JSON.stringify({
    version: 1, customCategories: [{ name: 'Coffee', type: 'expense' }, { name: 'Groceries', type: 'income' }]
  }))
  browser.localStorage.setItem('money-honey-manual-budgets', JSON.stringify({ budgets: { Groceries: 200, Coffee: 25 } }))
  const bills = JSON.parse(browser.localStorage.getItem('money-honey-bills'))
  bills.bills[0].category = 'Groceries'
  browser.localStorage.setItem('money-honey-bills', JSON.stringify(bills))
  const keys = ['money-honey-account-data', 'money-honey-bills', 'money-honey-manual-budgets', 'money-honey-debts']
  const before = keys.map(key => browser.localStorage.getItem(key))
  const Screen = () => React.createElement(Settings, {
    transactions: data.transactions,
    onTransactionsChange: () => assert.fail('Deletion must not rewrite transaction assignments')
  })
  let container = await render(Screen)
  await click(button(container, 'Groceries'))
  await click(button(container, 'Delete Category'))
  let dialog = [...container.querySelectorAll('[role="dialog"]')].at(-1)
  assert.match(dialog.textContent, /2 transactions currently use this category/)
  assert.match(dialog.textContent, /Nothing will be deleted or reassigned/)
  assert.equal(dialog.querySelector('select'), null)
  await click(button(dialog, 'Cancel'))
  assert.ok(categoryNames(container, 'Expense').includes('Groceries'))
  await click(button(container, 'Delete Category'))
  dialog = [...container.querySelectorAll('[role="dialog"]')].at(-1)
  await click(button(dialog, 'Delete'))
  assert.equal(categoryNames(container, 'Expense').includes('Groceries'), false)
  assert.ok(categoryNames(container, 'Income').includes('Groceries'))
  await click(button(container, 'Coffee'))
  await click(button(container, 'Delete Category'))
  await click(button([...container.querySelectorAll('[role="dialog"]')].at(-1), 'Delete'))
  assert.equal(categoryNames(container, 'Expense').includes('Coffee'), false)
  container = await reload(Screen, container)
  assert.equal(categoryNames(container, 'Expense').includes('Groceries'), false)
  assert.equal(categoryNames(container, 'Expense').includes('Coffee'), false)
  assert.deepEqual(keys.map(key => browser.localStorage.getItem(key)), before)
})

test('category and payee additions, duplicate errors and renames stay sorted and persist', async () => {
  const Screen = () => React.createElement(Settings, { transactions: [], onTransactionsChange: () => {} })
  let container = await render(Screen)
  const addCategory = async (name, type) => {
    await changeValue(container.querySelector('[aria-label="New category name"]'), name)
    await changeValue(container.querySelector('[aria-label="New category type"]'), type)
    await submit(container.querySelector('[aria-label="New category name"]').closest('form'))
  }
  await addCategory('zebra', 'expense')
  await addCategory('ALPHA', 'expense')
  await addCategory('zebra', 'income')
  await addCategory('Paycheck', 'expense')
  assert.equal(container.querySelector('[role="alert"]'), null)
  await addCategory(' ZEBRA ', 'expense')
  assert.match(container.querySelector('[role="alert"]').textContent, /already exists/)
  assert.equal(container.querySelector('[aria-label="New category name"]').value, ' ZEBRA ')
  await addCategory('', 'expense')
  assert.match(container.querySelector('[role="alert"]').textContent, /Enter a category name/)
  await click(button(container, 'zebra'))
  await changeValue(container.querySelector('[aria-label="Category name"]'), 'Groceries')
  await click(button(container, 'Save'))
  assert.match(container.querySelector('[role="alert"]').textContent, /already exists/)
  await changeValue(container.querySelector('[aria-label="Category name"]'), 'Aardvark')
  await click(button(container, 'Save'))
  assert.equal(categoryNames(container, 'Expense')[0], 'Aardvark')
  assert.ok(categoryNames(container, 'Income').includes('zebra'))
  for (const name of ['zulu', 'ALPHA', 'beta']) {
    await changeValue(container.querySelector('[aria-label="New payee name"]'), name)
    await submit(container.querySelector('[aria-label="New payee name"]').closest('form'))
  }
  await changeValue(container.querySelector('[aria-label="New payee name"]'), 'alpha')
  await submit(container.querySelector('[aria-label="New payee name"]').closest('form'))
  assert.match(container.querySelector('[role="alert"]').textContent, /already exists/)
  await click(button(container.querySelectorAll('main > section')[1], 'zulu'))
  await changeValue(container.querySelector('[aria-label="Payee name"]'), 'beta')
  await click(button(container, 'Save'))
  assert.match(container.querySelector('[role="alert"]').textContent, /already exists/)
  await changeValue(container.querySelector('[aria-label="Payee name"]'), 'Aardvark')
  await click(button(container, 'Save'))
  container = await reload(Screen, container)
  for (const type of ['Expense', 'Income']) {
    const names = categoryNames(container, type)
    assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' })))
  }
  const payeeNames = [...container.querySelectorAll('main > section')[1].querySelectorAll('button')]
    .filter(item => item.type !== 'submit').map(item => item.textContent.trim())
  assert.deepEqual(payeeNames, ['Aardvark', 'ALPHA', 'beta'])
  assert.ok(categoryNames(container, 'Expense').includes('Paycheck'))
  assert.ok(categoryNames(container, 'Income').includes('Paycheck'))
})

test('catalog storage failures show helpful errors, preserve drafts and allow retry', async () => {
  const Screen = () => React.createElement(Settings, { transactions: [], onTransactionsChange: () => {} })
  const container = await render(Screen)
  const storage = browser.localStorage
  const original = storage.setItem
  Object.defineProperty(storage, 'setItem', {
    configurable: true,
    writable: true,
    value: (key, value) => {
      if (key === 'money-honey-categories' || key === 'money-honey-payees') throw new browser.DOMException('Full', 'QuotaExceededError')
      return original(key, value)
    }
  })
  try {
    await changeValue(container.querySelector('[aria-label="New category name"]'), 'Keep draft')
    await submit(container.querySelector('[aria-label="New category name"]').closest('form'))
    assert.match(container.querySelector('[role="alert"]').textContent, /storage may be full or unavailable/)
    assert.equal(container.querySelector('[aria-label="New category name"]').value, 'Keep draft')
    assert.equal(categoryNames(container, 'Expense').includes('Keep draft'), false)
    await changeValue(container.querySelector('[aria-label="New payee name"]'), 'Keep payee')
    await submit(container.querySelector('[aria-label="New payee name"]').closest('form'))
    assert.match(container.querySelector('[role="alert"]').textContent, /Could not save payees/)
    assert.equal(container.querySelector('[aria-label="New payee name"]').value, 'Keep payee')
    await click(button(container, 'Groceries'))
    await click(button(container, 'Delete Category'))
    const confirmation = [...container.querySelectorAll('[role="dialog"]')].at(-1)
    await click(button(confirmation, 'Delete'))
    assert.match(confirmation.querySelector('[role="alert"]').textContent, /not saved/)
    assert.ok(categoryNames(container, 'Expense').includes('Groceries'))
    Object.defineProperty(storage, 'setItem', { value: original })
    await click(button(confirmation, 'Delete'))
    assert.equal(categoryNames(container, 'Expense').includes('Groceries'), false)
    await submit(container.querySelector('[aria-label="New category name"]').closest('form'))
    assert.ok(categoryNames(container, 'Expense').includes('Keep draft'))
  } finally {
    Object.defineProperty(storage, 'setItem', { value: original })
  }
})

test('transaction selectors sort active catalogs, retain historical edits and distinguish same-named income and refunds', async () => {
  browser.localStorage.setItem('money-honey-categories', JSON.stringify({
    version: 1,
    customCategories: [{ name: 'Shared', type: 'income' }, { name: 'Shared', type: 'expense' }, { name: 'ALPHA', type: 'expense' }],
    disabledBuiltIns: ['expense:Groceries', 'expense:Other', 'income:Other Income']
  }))
  browser.localStorage.setItem('money-honey-payees', JSON.stringify({ version: 1, payees: ['zulu', 'ALPHA', 'beta'] }))
  const data = readAccountData()
  const historical = { id: 1, accountId: 1, name: 'Historical', category: 'Groceries', amount: -40, date: localDate(), cleared: true }
  data.transactions = [historical]
  browser.localStorage.setItem('money-honey-account-data', JSON.stringify(data))
  let container = await render(Accounts)
  await click(buttonContaining(container, 'Checking'))
  await click(button(container, 'Add transaction'))
  let category = container.querySelector('[aria-label="Transaction category"]')
  assert.equal(category.value, '')
  assert.equal([...category.options].some(option => option.value === 'Groceries' || option.value === 'Other'), false)
  const names = [...category.options].slice(1).map(option => option.textContent)
  assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' })))
  await act(async () => container.querySelector('[aria-label="Payee or description"]').focus())
  assert.deepEqual([...container.querySelectorAll('[role="option"]')].map(option => option.textContent), ['ALPHA', 'beta', 'zulu'])
  for (const type of ['income', 'expense']) {
    if (type === 'expense') await click(button(container, 'Add transaction'))
    await changeValue(container.querySelector('[aria-label="Transaction type"]'), 'income')
    await changeValue(container.querySelector('[aria-label="Payee or description"]'), `Shared ${type}`)
    await changeValue(container.querySelector('[aria-label="Amount"]'), '10')
    category = container.querySelector('[aria-label="Transaction category"]')
    for (const group of category.querySelectorAll('optgroup')) {
      const options = [...group.querySelectorAll('option')].map(option => option.textContent)
      assert.deepEqual(options, [...options].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' })))
    }
    await changeValue(category, JSON.stringify([type, 'Shared']))
    await submit(category.closest('form'))
    const saved = readAccountData().transactions.at(-1)
    assert.equal(saved.category, 'Shared')
    assert.equal(saved.categoryType, type)
    assert.equal(saved.amount, 10)
  }
  container = await reload(() => React.createElement(Accounts, { editRequest: { transactionId: 1, accountId: 1 } }), container)
  category = container.querySelector('[aria-label="Transaction category"]')
  assert.equal(category.value, 'Groceries')
  assert.match(category.selectedOptions[0].textContent, /not an active category/)
  await submit(category.closest('form'))
  const saved = readAccountData().transactions.find(item => item.id === 1)
  for (const [key, value] of Object.entries(historical)) assert.equal(saved[key], value)
})

test('bottom navigation opens Budgets and More shows Settings and Reports', async () => {
  const container = await render(App)
  const nav = container.querySelector('nav')
  assert.equal(nav.children[3].textContent.includes('Budgets'), true)
  await click(nav.children[3])
  assert.match(container.textContent, /Budgets/)
  assert.equal([...container.querySelectorAll('button')].some(item => item.classList.contains('page-back')), false)
  assert.equal(container.querySelector('.page-back-placeholder'), null)
  assert.equal(container.querySelector('h1')?.textContent, 'Budgets')
  assert.ok(button(container, 'Budget settings'))

  await click(nav.lastElementChild)
  assert.equal([...container.querySelectorAll('button')].some(item => item.textContent.includes('Ask Honey')), false)
  await click([...container.querySelectorAll('button')].find(item => item.textContent.includes('Reports')))
  assert.match(container.textContent, /Reports/)
})

test('selected preset theme persists when leaving Themes and across app reload', async () => {
  const container = await render(App)
  const nav = container.querySelector('nav')
  await click(nav.lastElementChild)
  await click(buttonContaining(container, 'Settings'))
  await click(buttonContaining(container, 'Themes & Fonts'))
  await click([...container.querySelectorAll('button')].find(item => item.textContent.includes('Moody Plum')))

  assert.equal(JSON.parse(browser.localStorage.getItem('money-honey-theme-settings')).themeId, 'moody-plum')
  await click(button(container, '‹ Settings'))
  assert.match(container.textContent, /Settings/)

  const reloaded = await reload(App, container)
  assert.equal(JSON.parse(browser.localStorage.getItem('money-honey-theme-settings')).themeId, 'moody-plum')
  await click(reloaded.querySelector('nav').lastElementChild)
  await click(buttonContaining(reloaded, 'Settings'))
  await click(buttonContaining(reloaded, 'Themes & Fonts'))
  assert.equal(
    [...reloaded.querySelectorAll('button[aria-pressed="true"]')].some(item => item.textContent.includes('Moody Plum')),
    true
  )
})

test('More disclaimer states bank verification accurately without changing its other paragraphs', async () => {
  const container = await render(App)
  await click(container.querySelector('nav').lastElementChild)
  const disclaimer = [...container.querySelectorAll('section')].find(section =>
    section.querySelector('h2')?.textContent.includes('Financial Disclaimer'))
  assert.ok(disclaimer)
  assert.deepEqual([...disclaimer.querySelectorAll('p')].map(paragraph => paragraph.textContent), [
    "Money Honey's financial forecasts, daily spending allowances, Smart Budgets, and automated suggestions are estimates based on the information you enter.",
    'Actual balances, payments, and expenses may differ. Predictions may improve as you use the app and build a more complete financial history, but accuracy is never guaranteed.',
    'Always verify important financial decisions against your bank accounts and actual bills.',
    'Money Honey does not verify your balances or transactions with your bank.'
  ])
})

beforeEach(() => {
  seedData()
  browser.confirm = () => true
  browser.alert = message => {
    throw new Error(message)
  }
})

afterEach(async () => {
  for (const root of roots) {
    await act(async () => root.unmount())
  }
  roots.clear()
  rootContainers.clear()
  browser.document.body.replaceChildren()
})

after(async () => {
  await vite.close()
  browser.happyDOM.abort()
})

test('Home pay-period forecast updates live without payday settings or duplicate scheduled items', async () => {
  const today = localDate()
  const payday = shiftDate(today, -7)
  const nextPayday = shiftDate(today, 7)
  const billDate = shiftDate(today, 1)
  const accounts = [{
    id: 1, name: 'Checking', type: 'Checking', openingBalance: 1000,
    openingDate: shiftDate(payday, -30), isMain: true
  }]
  const transactions = [
    { id: 1, accountId: 1, name: 'Before payday', amount: -100, date: shiftDate(payday, -1), cleared: true },
    { id: 2, accountId: 1, name: 'Paycheck', amount: 1000, date: payday, cleared: true, category: 'Paycheck', categoryType: 'income' },
    { id: 3, accountId: 1, name: 'Cleared expense', amount: -40, date: shiftDate(payday, 1), cleared: true },
    { id: 4, accountId: 1, name: 'Uncleared expense', amount: -30, date: today, cleared: false },
    { id: 5, accountId: 1, name: 'Child Support', amount: 50, date: shiftDate(today, -1), cleared: false, category: 'Child Support', categoryType: 'income' },
    { id: 6, accountId: 1, name: 'Future expense', amount: -20, date: shiftDate(nextPayday, -1), cleared: false },
    { id: 7, accountId: 1, name: 'Next paycheck', amount: 1000, date: nextPayday, cleared: false, category: 'Paycheck', categoryType: 'income' }
  ]
  const bills = [{
    id: 1, name: 'Utility', amount: 80, dueDate: billDate, accountId: 1,
    frequency: 'one-time', paymentHistory: []
  }]
  saveAccountData(accounts, transactions)
  saveBillData({ bills, incomes: [] })
  const financialDataBefore = browser.localStorage.getItem('money-honey-account-data')
  const container = await render(App)
  const forecast = [...container.querySelectorAll('section')].find(item =>
    item.textContent.includes('PROJECTED BEFORE NEXT PAYDAY')
  )
  const summary = [...container.querySelectorAll('section')].find(item =>
    item.textContent.includes('Bills Before Payday')
  )
  const amountFor = label => [...summary.querySelectorAll('span')].find(item =>
    item.textContent === label
  )?.nextElementSibling?.textContent
  const projected = () => {
    const value = forecast.querySelector('h2').textContent
    assert.equal(amountFor('Pay-period remaining'), value)
    return value
  }
  assert.ok(forecast.textContent.includes(`${displayDate(payday)} – ${displayDate(shiftDate(nextPayday, -1))}`))
  assert.equal(amountFor('Pay-period incoming'), '$1,050.00')
  assert.equal(amountFor('Pay-period pending (uncleared)'), '-$50.00')
  assert.equal(amountFor('Pay-period remaining'), '$1,860.00')
  assert.equal(projected(), '$1,860.00')
  assert.equal(summary.querySelector('details').open, false)
  assert.match(summary.querySelector('details').textContent, /Uncleared expense · Uncleared/)
  assert.doesNotMatch(summary.textContent, /Scheduled unpaid Bills|Pay-period opening funds|Utility/)
  assert.equal(summary.querySelector('button'), null)
  assert.equal(container.textContent.includes('Payday settings'), false)
  assert.equal(browser.localStorage.getItem('money-honey-account-data'), financialDataBefore)

  await act(async () => saveAccountData(accounts, [...transactions, {
    id: 8, accountId: 1, name: 'Backdated expense', amount: -10,
    date: shiftDate(payday, 2), cleared: false
  }]))
  assert.equal(projected(), '$1,850.00')
  await act(async () => setOccurrenceTransactionCleared(4, true))
  assert.equal(projected(), '$1,850.00')
  await act(async () => setOccurrenceTransactionCleared(4, false))
  assert.equal(projected(), '$1,850.00')
  await act(async () => updateOccurrenceTransaction(8, { amount: -15 }))
  assert.equal(projected(), '$1,845.00')
  await act(async () => updateOccurrenceTransaction(8, { date: nextPayday }))
  assert.equal(projected(), '$1,860.00')
  await act(async () => updateOccurrenceTransaction(8, { date: shiftDate(payday, 2) }))
  assert.equal(projected(), '$1,845.00')
  await act(async () => saveAccountData(accounts, transactions))
  assert.equal(projected(), '$1,860.00')

  await act(async () => {
    saveBillData({
      bills: [{ ...bills[0], paymentHistory: [{ dueDate: billDate, skipped: true }] }],
      incomes: []
    })
    browser.dispatchEvent(new Event('money-honey-bills-updated'))
  })
  assert.equal(projected(), '$1,860.00')

  await act(async () => {
    saveBillData({ bills, incomes: [] })
    browser.dispatchEvent(new Event('money-honey-bills-updated'))
  })
  const occurrence = getBillOccurrencesInRange(bills, billDate, billDate, readAccountData().transactions)[0]
  let billPayment
  await act(async () => {
    billPayment = createOccurrenceTransaction('out', occurrence, today).transaction
  })
  assert.equal(amountFor('Pay-period pending (uncleared)'), '-$130.00')
  assert.equal(projected(), '$1,780.00')
  assert.equal((summary.querySelector('details').textContent.match(/Utility/g) ?? []).length, 1)
  await act(async () => setOccurrenceTransactionCleared(billPayment.id, true))
  assert.equal(projected(), '$1,780.00')
  await act(async () => setOccurrenceTransactionCleared(billPayment.id, false))
  assert.equal(projected(), '$1,780.00')
})

test('bill row opens editing directly; Pay records once and Paid requires confirmation to undo', async () => {
  let container = await render(Bills)
  await click(container.querySelector('[aria-label="Bill row: Electric"]'))
  const editDialog = container.querySelector('[role="dialog"]')
  assert.match(editDialog.querySelector('h2').textContent, /Edit bill occurrence/)
  assert.equal([...editDialog.querySelectorAll('button')].some(item =>
    item.textContent.trim() === 'Skip This Payment' || item.textContent.trim() === 'Undo Skip'
  ), false)
  await click(button(editDialog, 'Cancel'))

  await click(button(container, 'Pay Electric'))
  assert.ok(container.querySelector('[role="dialog"] input[aria-label="Actual payment date"]'))
  await click(button(container.querySelector('[role="dialog"]'), 'Confirm'))

  let data = readAccountData()
  assert.equal(data.transactions.length, 1)
  assert.deepEqual({
    amount: data.transactions[0].amount,
    cleared: data.transactions[0].cleared,
    linkedOccurrenceId: data.transactions[0].linkedOccurrenceId
  }, {
    amount: -80,
    cleared: false,
    linkedOccurrenceId: `bill:1:${localDate()}`
  })

  assert.equal(container.querySelector('[aria-label="Bill row: Electric"]'), null)
  assert.equal(readAccountData().transactions.length, 1)
  const reloadedContainer = await reload(Bills, container)
  assert.equal(reloadedContainer.querySelector('[aria-label="Show Completed"]').checked, false)
  assert.equal(reloadedContainer.querySelector('[aria-label="Bill row: Electric"]'), null)
  assert.equal(readAccountData().transactions.length, 1)
  container = reloadedContainer
  await click(container.querySelector('[aria-label="Show Completed"]'))
  assert.ok(button(container, 'Paid Electric'))
  browser.confirm = () => false
  await click(button(container, 'Paid Electric'))
  assert.ok(button(container, 'Paid Electric'))
  assert.equal(readAccountData().transactions.length, 1)

  browser.confirm = () => true
  await click(button(container, 'Paid Electric'))
  assert.ok(button(container, 'Pay Electric'))
  data = readAccountData()
  assert.equal(data.transactions.length, 0)
  assert.equal(data.accounts[0].openingBalance, 1000)
  await click(container.querySelector('[aria-label="Show Completed"]'))
  assert.ok(button(container, 'Pay Electric'))
})

test('deleting one bill occurrence hides only that occurrence and never changes its transaction', async () => {
  seedData({ recurring: true })
  const today = localDate()
  const next = nextMonthlyDate(today)
  const transactions = [{
    id: 1, accountId: 1, name: 'Repeating', amount: -80, date: today, cleared: false,
    linkedOccurrenceType: 'bill', linkedOccurrenceId: `bill:1:${today}`
  }]
  saveAccountData(readAccountData().accounts, transactions)
  let container = await render(Bills)
  await click(container.querySelector('[aria-label="Show Completed"]'))
  await click(container.querySelector('[aria-label="Bill row: Repeating"]'))
  let confirmation = ''
  browser.confirm = message => { confirmation = message; return false }
  await click(button(container.querySelector('[role="dialog"]'), 'Delete This Occurrence'))
  assert.match(confirmation, /account transactions.*payment history.*linked debt/)
  assert.deepEqual(readAccountData().transactions, transactions)
  browser.confirm = () => true
  await click(button(container.querySelector('[role="dialog"]'), 'Delete This Occurrence'))
  const bills = JSON.parse(browser.localStorage.getItem('money-honey-bills')).bills
  assert.deepEqual(getBillOccurrencesInRange(bills, today, next, transactions).map(item => item.scheduledDate), [next])
  assert.deepEqual(readAccountData().transactions, transactions)
  container = await reload(Bills, container)
  assert.deepEqual(getBillOccurrencesInRange(JSON.parse(browser.localStorage.getItem('money-honey-bills')).bills, today, next, transactions).map(item => item.scheduledDate), [next])
})

test('ending or deleting an archived or active bill keeps transactions and debt history', async () => {
  for (const [action, archived] of [['End Recurring Bill', false], ['Delete Entire Bill', true]]) {
    seedData({ recurring: true })
    const today = localDate()
    const past = shiftDate(today, -30)
    const debt = {
      id: 7, name: 'Loan', type: 'Other', startingBalance: 200, currentBalance: 120,
      minimumPayment: 80, nextPaymentDue: today, billId: 1,
      paymentHistory: [{ id: 'paid', transactionId: 1, date: past, total: 80, principal: 80 }]
    }
    saveDebts([debt])
    const transactions = [
      { id: 1, accountId: 1, name: 'Repeating', amount: -80, date: past, cleared: true, linkedDebtId: 7 },
      { id: 2, accountId: 1, name: 'Repeating', amount: -80, date: today, cleared: false, linkedOccurrenceId: `bill:1:${today}`, linkedOccurrenceType: 'bill' }
    ]
    saveAccountData(readAccountData().accounts, transactions)
    const bills = JSON.parse(browser.localStorage.getItem('money-honey-bills')).bills
    bills[0] = { ...bills[0], debtId: 7, debtManaged: true, archived, active: !archived,
      paymentHistory: [{ dueDate: past, transactionId: 1 }] }
    saveBillData({ bills })
    let container = await render(Bills)
    await click(container.querySelector('[aria-label="Bill row: Repeating"]'))
    await click(button(container.querySelector('[role="dialog"]'), action))
    assert.deepEqual(readAccountData().transactions, transactions)
    assert.deepEqual(loadDebts(), [debt])
    let saved = JSON.parse(browser.localStorage.getItem('money-honey-bills')).bills
    assert.deepEqual(saved[0].paymentHistory, [{ dueDate: past, transactionId: 1 }])
    const remaining = getBillOccurrencesInRange(saved, past, nextMonthlyDate(today), transactions)
    assert.deepEqual(remaining.map(item => item.scheduledDate), action === 'End Recurring Bill' ? [past] : [])
    assert.equal(container.querySelector('[aria-label="Bill row: Repeating"]'), null)
    await act(async () => synchronizeDebtBills())
    saved = JSON.parse(browser.localStorage.getItem('money-honey-bills')).bills
    assert.equal(saved[0].scheduleDisposition, action === 'End Recurring Bill' ? 'ended' : 'deleted')
    assert.deepEqual(loadDebts(), [debt])
    container = await reload(Bills, container)
    assert.equal(container.querySelector('[aria-label="Bill row: Repeating"]'), null)
    assert.deepEqual(readAccountData().transactions, transactions)
    await act(async () => rootContainers.get(container).unmount())
    roots.delete(rootContainers.get(container))
    rootContainers.delete(container)
    container.remove()
  }
})

test('edit debt footer keeps equal actions and delete on a separate scrollable row', async () => {
  saveDebts([{
    id: 7, name: 'Loan', type: 'Other', startingBalance: 200, currentBalance: 120,
    minimumPayment: 20, nextPaymentDue: localDate(), paymentHistory: []
  }])
  const container = await render(Debt)
  await click(container.querySelector('[aria-label="Debt row: Loan"]'))
  await click(button(container, 'Edit Debt'))
  const dialog = container.querySelector('[aria-label="Edit debt form"]')
  const cancel = button(dialog, 'Cancel')
  const save = button(dialog, 'Save Debt')
  const remove = button(dialog, 'Delete Debt')
  assert.equal(cancel.parentElement, save.parentElement)
  assert.equal(cancel.parentElement.style.gridTemplateColumns, '1fr 1fr')
  assert.equal(cancel.style.minHeight, save.style.minHeight)
  assert.equal(remove.parentElement, cancel.parentElement.parentElement)
  assert.equal(remove.style.background, 'transparent')
  assert.equal(dialog.style.overflow, 'auto')
})

test('income row opens editing directly; Receive records once and Received confirms undo', async () => {
  const container = await render(Bills)
  await click(button(container, 'Money In'))
  await click(container.querySelector('[aria-label="Income row: Paycheck"]'))
  const editDialog = container.querySelector('[role="dialog"]')
  assert.match(editDialog.querySelector('h2').textContent, /Edit income occurrence/)
  assert.equal([...editDialog.querySelectorAll('button')].some(item =>
    item.textContent.trim() === 'Skip This Payment' || item.textContent.trim() === 'Undo Skip'
  ), false)
  await click(button(editDialog, 'Cancel'))

  await click(button(container, 'Receive Paycheck'))
  assert.ok(container.querySelector('[role="dialog"] input[aria-label="Actual received date"]'))
  await click(button(container.querySelector('[role="dialog"]'), 'Confirm'))

  let data = readAccountData()
  assert.equal(data.transactions.length, 1)
  assert.deepEqual({
    amount: data.transactions[0].amount,
    cleared: data.transactions[0].cleared,
    linkedOccurrenceId: data.transactions[0].linkedOccurrenceId
  }, {
    amount: 1200,
    cleared: false,
    linkedOccurrenceId: `income:2:${localDate()}`
  })

  assert.equal(container.querySelector('[aria-label="Income row: Paycheck"]'), null)
  await click(container.querySelector('[aria-label="Show Completed"]'))
  assert.ok(button(container, 'Received Paycheck'))
  browser.confirm = () => false
  await click(button(container, 'Received Paycheck'))
  assert.ok(button(container, 'Received Paycheck'))
  assert.equal(readAccountData().transactions.length, 1)

  browser.confirm = () => true
  await click(button(container, 'Received Paycheck'))
  assert.ok(button(container, 'Receive Paycheck'))
  data = readAccountData()
  assert.equal(data.transactions.length, 0)
  assert.equal(data.accounts[0].openingBalance, 1000)
  await click(container.querySelector('[aria-label="Show Completed"]'))
  assert.ok(button(container, 'Receive Paycheck'))
})

test('editing a paid occurrence confirms linked changes and preserves its actual payment date', async () => {
  const container = await render(Bills)
  await click(button(container, 'Pay Electric'))
  const actualDate = localDate(new Date(Date.now() + 24 * 60 * 60 * 1000))
  await changeValue(
    container.querySelector('[role="dialog"] input[aria-label="Actual payment date"]'),
    actualDate
  )
  await click(button(container.querySelector('[role="dialog"]'), 'Confirm'))

  await click(container.querySelector('[aria-label="Show Completed"]'))
  await click(container.querySelector('[aria-label="Bill row: Electric"]'))
  const dialog = container.querySelector('[role="dialog"]')
  await changeValue(dialog.querySelector('[aria-label="Bill name"]'), 'Updated Electric')
  browser.confirm = () => false
  await submit(dialog.querySelector('form'))
  assert.equal(readAccountData().transactions[0].name, 'Electric')

  browser.confirm = () => true
  await submit(dialog.querySelector('form'))
  const data = readAccountData()
  assert.equal(data.transactions.length, 1)
  assert.equal(data.transactions[0].name, 'Updated Electric')
  assert.equal(data.transactions[0].date, actualDate)
  assert.equal(data.transactions[0].amount, -80)
})

test('recurring row offers occurrence or schedule scope and only changes the selected occurrence', async () => {
  seedData({ recurring: true })
  const container = await render(Bills)
  await click(button(container, 'Calendar'))
  await click(button(container, 'Pay Repeating'))
  assert.ok(container.querySelector('[role="dialog"] input[aria-label="Actual payment date"]'))
  await click(button(container.querySelector('[role="dialog"]'), 'Cancel'))
  await click(container.querySelector('[aria-label="Bill row: Repeating"]'))
  const dialog = container.querySelector('[role="dialog"]')
  const scope = value => dialog.querySelector(`input[name="edit-scope"][value="${value}"]`)
  assert.equal(scope('occurrence').checked, true)
  await click(scope('schedule'))
  assert.ok(dialog.querySelector('select[aria-label="Frequency"]'))
  await click(scope('occurrence'))
  assert.equal(dialog.querySelector('select[aria-label="Frequency"]'), null)

  await changeValue(dialog.querySelector('input[aria-label="Bill name"]'), 'One-time change')
  await submit(dialog.querySelector('form'))
  const saved = JSON.parse(browser.localStorage.getItem('money-honey-bills'))
  assert.equal(saved.bills[0].name, 'Repeating')
  assert.equal(saved.bills[0].occurrenceOverrides.length, 1)
  assert.equal(saved.bills[0].occurrenceOverrides[0].name, 'One-time change')
})

test('bill edits preserve another schedule changed while the editor is open after reopening', async () => {
  seedData({ recurring: true })
  const saved = JSON.parse(browser.localStorage.getItem('money-honey-bills'))
  saved.bills.push({ ...saved.bills[0], id: 8, name: 'Other bill', amount: 25 })
  browser.localStorage.setItem('money-honey-bills', JSON.stringify(saved))
  let container = await render(Bills)
  await click(container.querySelector('[aria-label="Bill row: Repeating"]'))
  const dialog = container.querySelector('[role="dialog"]')
  const latest = JSON.parse(browser.localStorage.getItem('money-honey-bills'))
  latest.bills[1].amount = 32
  latest.bills[1].dueDate = shiftDate(localDate(), 2)
  browser.localStorage.setItem('money-honey-bills', JSON.stringify(latest))
  await changeValue(dialog.querySelector('[aria-label="Bill name"]'), 'Edited occurrence')
  await submit(dialog.querySelector('form'))
  container = await reload(Bills, container)
  const reloaded = JSON.parse(browser.localStorage.getItem('money-honey-bills'))
  assert.deepEqual(reloaded.bills[1], latest.bills[1])
  assert.equal(reloaded.bills[0].occurrenceOverrides[0].name, 'Edited occurrence')
})

test('a stale bill editor refuses to overwrite a newer change', async () => {
  seedData({ recurring: true })
  const container = await render(Bills)
  await click(container.querySelector('[aria-label="Bill row: Repeating"]'))
  const dialog = container.querySelector('[role="dialog"]')
  const latest = JSON.parse(browser.localStorage.getItem('money-honey-bills'))
  latest.bills[0].amount = 123
  browser.localStorage.setItem('money-honey-bills', JSON.stringify(latest))
  await changeValue(dialog.querySelector('[aria-label="Bill name"]'), 'Unsaved name')
  await submit(dialog.querySelector('form'))
  assert.match(dialog.textContent, /changed while you were editing/)
  assert.deepEqual(JSON.parse(browser.localStorage.getItem('money-honey-bills')), latest)
})

test('changing a recurring bill date does not rewrite different historical transaction amounts', async () => {
  seedData({ recurring: true })
  const date = localDate()
  const accountData = readAccountData()
  accountData.transactions = [{
    id: 12, sequence: 12, accountId: 1, name: 'Repeating', amount: -72,
    date: shiftDate(date, -1), cleared: true, linkedOccurrenceType: 'bill',
    linkedOccurrenceId: `bill:1:${date}`, linkedBillOccurrenceId: `bill:1:${date}`
  }]
  saveAccountData(accountData.accounts, accountData.transactions)
  const container = await render(Bills)
  await click(container.querySelector('[aria-label="Show Completed"]'))
  await click(container.querySelector('[aria-label="Bill row: Repeating"]'))
  const dialog = container.querySelector('[role="dialog"]')
  await click(dialog.querySelector('input[name="edit-scope"][value="schedule"]'))
  await changeValue(dialog.querySelector('[aria-label="Due date"]'), shiftDate(date, 1))
  let confirmations = 0
  browser.confirm = () => { confirmations += 1; return true }
  await submit(dialog.querySelector('form'))
  assert.equal(confirmations, 0)
  assert.deepEqual(readAccountData().transactions, accountData.transactions)
})

test('income schedule edits never rewrite linked receipts and individual edits use the actual amount', async () => {
  seedData({ recurringIncome: true })
  const date = localDate()
  const previous = shiftDate(date, -7)
  const future = shiftDate(date, 7)
  const originalTransactions = [
    { id: 12, sequence: 12, accountId: 1, name: 'Paycheck', amount: 984.94, date: previous, cleared: false, linkedIncomeOccurrenceId: `2:${previous}` },
    { id: 13, sequence: 13, accountId: 1, name: 'Paycheck', amount: 2485.92, date, cleared: true, linkedOccurrenceType: 'income', linkedOccurrenceId: `income:2:${date}`, linkedIncomeOccurrenceId: `income:2:${date}` },
    { id: 14, sequence: 14, accountId: 1, name: 'Paycheck', amount: 984.94, date: future, cleared: false, linkedOccurrenceType: 'income', linkedOccurrenceId: `income:2:${future}`, linkedIncomeOccurrenceId: `income:2:${future}` }
  ]
  const data = readAccountData()
  data.accounts.push({ ...data.accounts[0], id: 2, name: 'Savings' })
  data.transactions = originalTransactions
  browser.localStorage.setItem('money-honey-account-data', JSON.stringify(data))
  const schedules = JSON.parse(browser.localStorage.getItem('money-honey-bills'))
  Object.assign(schedules.incomes[0], {
    amount: 984.94, dueDate: previous, frequency: 'weekly',
    paymentHistory: originalTransactions.map(transaction => ({ dueDate: transaction.date, status: 'received', transactionId: transaction.id }))
  })
  browser.localStorage.setItem('money-honey-bills', JSON.stringify(schedules))
  const container = await render(Bills)
  await click(button(container, 'Money In'))
  await click(container.querySelector('[aria-label="Show Completed"]'))
  const bonusRow = () => [...container.querySelectorAll('[aria-label="Income row: Paycheck"]')]
    .find(row => row.textContent.includes(displayDate(date)))
  assert.match(bonusRow().textContent, /\$2,485\.92/)
  let confirmations = 0
  browser.confirm = () => { confirmations++; return false }

  await click(bonusRow())
  let dialog = container.querySelector('[role="dialog"]')
  assert.equal(dialog.querySelector('[aria-label="Amount"]').value, '2485.92')
  await click(dialog.querySelector('input[name="edit-scope"][value="schedule"]'))
  await submit(dialog.querySelector('form'))
  assert.equal(container.querySelector('[role="dialog"]'), null)
  assert.deepEqual(readAccountData().transactions, originalTransactions)
  assert.equal(confirmations, 0)

  await click(bonusRow())
  dialog = container.querySelector('[role="dialog"]')
  await click(dialog.querySelector('input[name="edit-scope"][value="schedule"]'))
  await changeValue(dialog.querySelector('[aria-label="Income name"]'), 'Future pay')
  await changeValue(dialog.querySelector('[aria-label="Amount"]'), '1200')
  await changeValue(dialog.querySelector('[aria-label="First expected date"]'), future)
  await changeValue(dialog.querySelector('[aria-label="Frequency"]'), 'biweekly')
  await changeValue(dialog.querySelector('[aria-label="Associated account"]'), '2')
  await submit(dialog.querySelector('form'))
  assert.equal(container.querySelector('[role="dialog"]'), null)
  assert.deepEqual(readAccountData().transactions, originalTransactions)
  assert.equal(confirmations, 0)
  assert.match(bonusRow().textContent, /\$2,485\.92/)

  await click(bonusRow())
  dialog = container.querySelector('[role="dialog"]')
  await submit(dialog.querySelector('form'))
  assert.equal(container.querySelector('[role="dialog"]'), null)
  assert.deepEqual(readAccountData().transactions, originalTransactions)
  assert.equal(confirmations, 0)

  await click(bonusRow())
  dialog = container.querySelector('[role="dialog"]')
  await changeValue(dialog.querySelector('[aria-label="Amount"]'), '2500.25')
  browser.confirm = () => true
  await submit(dialog.querySelector('form'))
  assert.deepEqual(readAccountData().transactions, originalTransactions.map(transaction =>
    transaction.id === 13 ? { ...transaction, amount: 2500.25 } : transaction
  ))
})

test('Bills List keeps urgency and income month headings inset without negative margins', async () => {
  seedData({ recurring: true, recurringIncome: true })
  const container = await render(Bills)
  const before = [
    browser.localStorage.getItem('money-honey-bills'),
    browser.localStorage.getItem('money-honey-account-data')
  ]

  for (const flow of ['out', 'in']) {
    if (flow === 'in') await click(button(container, 'Money In'))
    const list = container.querySelector('.bills-list')
    assert.ok(list)
    const months = [...list.querySelectorAll('.bill-list-month')]
    assert.equal(months.length, flow === 'out' ? 3 : 12)
    for (const month of months) {
      const monthStyle = browser.getComputedStyle(month)
      assert.ok(parseFloat(monthStyle.paddingLeft) >= 8)
      assert.equal(monthStyle.paddingLeft, monthStyle.paddingRight)
      assert.equal(monthStyle.boxSizing, 'border-box')
      const heading = month.firstElementChild
      const row = month.querySelector('[role="group"]')
      const headingStyle = browser.getComputedStyle(heading)
      assert.ok(parseFloat(headingStyle.marginLeft) >= 0)
      assert.ok(parseFloat(headingStyle.marginRight) >= 0)
      if (!row) continue
      const rowStyle = browser.getComputedStyle(row)
      assert.equal(headingStyle.paddingLeft, rowStyle.paddingLeft)
      assert.equal(headingStyle.paddingRight, rowStyle.paddingRight)
      assert.equal(rowStyle.boxSizing, 'border-box')
      assert.ok(row.querySelector('button'))
    }
  }
  assert.ok(container.querySelector('[aria-label="Show Completed"]'))
  assert.ok(container.querySelector('[aria-label="Add income"]'))
  await click(button(container, 'Calendar'))
  assert.equal(container.querySelector('.bills-list'), null)
  assert.equal(container.querySelector('.bill-list-month'), null)
  assert.deepEqual([
    browser.localStorage.getItem('money-honey-bills'),
    browser.localStorage.getItem('money-honey-account-data')
  ], before)
})

test('List groups a bounded year of recurring bills by urgency, and retains income months and Calendar controls', async () => {
  seedData({ recurring: true, recurringIncome: true })
  const container = await render(Bills)
  const billRows = container.querySelectorAll('[aria-label="Bill row: Repeating"]')
  const billMonthGroups = [...container.querySelectorAll('section[aria-label$="bills"]')]
  assert.equal(billRows.length, 12)
  assert.deepEqual(billMonthGroups.map(group => group.querySelector('h2').textContent), [
    'Past Due', 'Due Within 30 Days', 'Due Beyond 30 Days'
  ])
  assert.equal(container.querySelector('[aria-label="Previous month"]'), null)
  assert.equal(container.querySelector('[aria-label="Next month"]'), null)
  assert.equal(container.querySelector('[aria-label="Monthly total due"]'), null)
  assert.match(billMonthGroups[0].textContent, /\$0\.00/)
  assert.equal(billMonthGroups.slice(1).reduce((sum, group) =>
    sum + group.querySelectorAll('[aria-label="Bill row: Repeating"]').length, 0), 12)

  await click(button(container, 'Money In'))
  const incomeRows = container.querySelectorAll('[aria-label="Income row: Paycheck"]')
  const incomeMonthGroups = [...container.querySelectorAll('section[aria-label$="income"]')]
  assert.equal(incomeRows.length, 12)
  assert.equal(incomeMonthGroups.length, 12)
  assert.equal(container.querySelector('[aria-label="Monthly total incoming"]'), null)
  assert.match(incomeMonthGroups[0].textContent, /\$1,200\.00/)
  assert.match(incomeMonthGroups.at(-1).textContent, /\$1,200\.00/)
  assert.match(incomeMonthGroups[0].textContent, /Total scheduled/)
  const savedBills = browser.localStorage.getItem('money-honey-bills')
  const savedAccounts = browser.localStorage.getItem('money-honey-account-data')

  await click(button(container, 'Calendar'))
  assert.ok(container.querySelector('[aria-label="Previous month"]'))
  assert.ok(container.querySelector('[aria-label="Next month"]'))
  assert.ok(container.querySelector('[aria-label="Monthly total incoming"]'))
  assert.ok(container.querySelector('[aria-label="Income row: Paycheck"]'))
  assert.equal(container.querySelector('[role="dialog"]'), null)

  const currentDay = container.querySelector(`[aria-label^="${localDate()}"]`)
  assert.ok(currentDay)
  await click(currentDay)
  assert.ok(container.querySelector('[aria-live="polite"] [aria-label="Income row: Paycheck"]'))

  await click(button(container, 'List'))
  assert.equal(container.querySelector('[aria-label="Previous month"]'), null)
  assert.equal(container.querySelector('[aria-label="Next month"]'), null)
  assert.equal(browser.localStorage.getItem('money-honey-bills'), savedBills)
  assert.equal(browser.localStorage.getItem('money-honey-account-data'), savedAccounts)

  await click(button(container, 'Calendar'))
  await click(button(container, 'Previous month'))
  assert.match(container.querySelector('[aria-label="Monthly total incoming"]').textContent, /\$0\.00/)
  assert.equal(container.querySelectorAll('[aria-label="Income row: Paycheck"]').length, 0)
  await click(button(container, 'Next month'))
  assert.match(container.querySelector('[aria-label="Monthly total incoming"]').textContent, /\$1,200\.00/)
})

test('bill urgency refreshes with the local date on resume and includes both 30-day endpoints', async t => {
  const now = new Date(2026, 2, 8, 23, 59)
  t.mock.timers.enable({ apis: ['Date'], now: now.getTime() })
  const today = localDate()
  const items = [
    { name: 'Yesterday', dueDate: shiftDate(today, -1), amount: 10.11 },
    { name: 'Today', dueDate: today, amount: 20.22 },
    { name: 'Day 30', dueDate: shiftDate(today, 30), amount: 30.33 },
    { name: 'Day 31', dueDate: shiftDate(today, 31), amount: 40.44 }
  ]
  browser.localStorage.setItem('money-honey-bills', JSON.stringify({
    version: 1,
    bills: items.map((item, index) => ({ ...item, id: index + 1, frequency: 'one-time', paymentHistory: [] })),
    incomes: []
  }))
  const before = browser.localStorage.getItem('money-honey-bills')
  const container = await render(Bills)
  const group = label => container.querySelector(`[aria-label="${label} bills"]`)
  assert.match(group('Past Due').querySelector('strong').textContent, /\$10\.11/)
  assert.match(group('Due Within 30 Days').querySelector('strong').textContent, /\$50\.55/)
  assert.ok(group('Due Within 30 Days').querySelector('[aria-label="Bill row: Today"]'))
  assert.ok(group('Due Within 30 Days').querySelector('[aria-label="Bill row: Day 30"]'))
  assert.ok(group('Due Beyond 30 Days').querySelector('[aria-label="Bill row: Day 31"]'))
  t.mock.timers.setTime(new Date(2026, 2, 9, 0, 1).getTime())
  await act(async () => browser.dispatchEvent(new browser.Event('focus')))
  assert.ok(group('Past Due').querySelector('[aria-label="Bill row: Today"]'))
  assert.match(group('Past Due').querySelector('strong').textContent, /\$30\.33/)
  assert.ok(group('Due Within 30 Days').querySelector('[aria-label="Bill row: Day 31"]'))
  assert.match(group('Due Beyond 30 Days').querySelector('strong').textContent, /\$0\.00/)
  assert.equal(browser.localStorage.getItem('money-honey-bills'), before)
})

test('List includes historical bill and income occurrences before the current month', async () => {
  seedData()
  browser.localStorage.setItem('money-honey-bills', JSON.stringify({
    version: 1,
    bills: [{
      id: 10,
      name: 'Historical Electric',
      amount: 72,
      dueDate: '2026-10-20',
      frequency: 'one-time',
      accountId: 1,
      paymentHistory: []
    }],
    incomes: [{
      id: 20,
      name: 'Historical Paycheck',
      amount: 900,
      dueDate: '2026-10-20',
      frequency: 'one-time',
      accountId: 1,
      paymentHistory: []
    }]
  }))

  const container = await render(Bills)
  assert.ok(container.querySelector('[aria-label="Past Due bills"]'))
  assert.ok(container.querySelector('[aria-label="Bill row: Historical Electric"]'))
  assert.match(container.querySelector('[aria-label="Bill row: Historical Electric"]').textContent, /Oct 20, 2026/)
  assert.match(container.querySelector('[aria-label="Past Due bills"]').textContent, /\$72\.00/)

  await click(button(container, 'Money In'))
  assert.ok(container.querySelector('[aria-label="October 2026 income"]'))
  assert.ok(container.querySelector('[aria-label="Income row: Historical Paycheck"]'))
  assert.match(container.querySelector('[aria-label="October 2026 income"]').textContent, /\$900\.00/)
})

test('List hides completed bills and totals, retains unpaid history, and preserves income month behavior', async () => {
  const monthDate = (offset, day = 10) => {
    const now = new Date()
    return new Date(Date.UTC(now.getFullYear(), now.getMonth() + offset, day))
      .toISOString()
      .slice(0, 10)
  }
  const olderPaid = monthDate(-2)
  const partialPaid = monthDate(-1, 5)
  const partialUnpaid = monthDate(-1, 20)
  const currentPaid = monthDate(0)
  const futureDue = monthDate(1)

  browser.localStorage.setItem('money-honey-bills', JSON.stringify({
    version: 1,
    bills: [
      { id: 1, name: 'Old paid bill', amount: 10, dueDate: olderPaid, frequency: 'one-time', paymentHistory: [{ dueDate: olderPaid, paid: true }] },
      { id: 2, name: 'Partial paid bill', amount: 20, dueDate: partialPaid, frequency: 'one-time', paymentHistory: [{ dueDate: partialPaid, paid: true }] },
      { id: 3, name: 'Partial unpaid bill', amount: 30, dueDate: partialUnpaid, frequency: 'one-time', paymentHistory: [] },
      { id: 4, name: 'Current paid bill', amount: 40, dueDate: currentPaid, frequency: 'one-time', paymentHistory: [{ dueDate: currentPaid, paid: true }] },
      { id: 5, name: 'Future bill', amount: 50, dueDate: futureDue, frequency: 'one-time', paymentHistory: [] }
    ],
    incomes: [
      { id: 6, name: 'Old received income', amount: 100, dueDate: olderPaid, frequency: 'one-time', paymentHistory: [{ dueDate: olderPaid, status: 'received' }] },
      { id: 7, name: 'Partial received income', amount: 200, dueDate: partialPaid, frequency: 'one-time', paymentHistory: [{ dueDate: partialPaid, status: 'received' }] },
      { id: 8, name: 'Partial expected income', amount: 300, dueDate: partialUnpaid, frequency: 'one-time', paymentHistory: [] },
      { id: 9, name: 'Current received income', amount: 400, dueDate: currentPaid, frequency: 'one-time', paymentHistory: [{ dueDate: currentPaid, status: 'received' }] },
      { id: 10, name: 'Future income', amount: 500, dueDate: futureDue, frequency: 'one-time', paymentHistory: [] }
    ]
  }))

  const container = await render(Bills)
  const oldBillMonth = new Date(`${olderPaid}T00:00:00Z`).toLocaleDateString('en-US', {
    month: 'long', year: 'numeric', timeZone: 'UTC'
  })
  const partialBillMonth = new Date(`${partialPaid}T00:00:00Z`).toLocaleDateString('en-US', {
    month: 'long', year: 'numeric', timeZone: 'UTC'
  })
  const currentBillMonth = new Date(`${currentPaid}T00:00:00Z`).toLocaleDateString('en-US', {
    month: 'long', year: 'numeric', timeZone: 'UTC'
  })

  assert.equal(container.querySelector('[aria-label="Bill row: Old paid bill"]'), null)
  const pastDue = container.querySelector('[aria-label="Past Due bills"]')
  assert.ok(pastDue.querySelector('[aria-label="Bill row: Partial unpaid bill"]'))
  assert.equal(container.querySelector('[aria-label="Bill row: Partial paid bill"]'), null)
  assert.equal(container.querySelector('[aria-label="Bill row: Current paid bill"]'), null)
  assert.match(pastDue.querySelector('strong').textContent, /\$30\.00/)
  assert.ok(container.querySelector('[aria-label$="bills"] [aria-label="Bill row: Future bill"]'))

  await click(container.querySelector('[aria-label="Show Completed"]'))
  assert.ok(container.querySelector('[aria-label="Bill row: Old paid bill"]'))
  assert.ok(container.querySelector('[aria-label="Bill row: Partial paid bill"]'))
  assert.ok(container.querySelector('[aria-label="Bill row: Current paid bill"]'))
  await click(container.querySelector('[aria-label="Show Completed"]'))

  await click(button(container, 'Money In'))
  assert.equal(container.querySelector(`[aria-label="${oldBillMonth} income"]`), null)
  assert.ok(container.querySelector(`[aria-label="${partialBillMonth} income"] [aria-label="Income row: Partial expected income"]`))
  assert.equal(container.querySelector(`[aria-label="${partialBillMonth} income"] [aria-label="Income row: Partial received income"]`), null)
  assert.ok(container.querySelector(`[aria-label="${currentBillMonth} income"]`))
  assert.equal(container.querySelector(`[aria-label="${currentBillMonth} income"] [aria-label="Income row: Current received income"]`), null)

  await click(container.querySelector('[aria-label="Show Completed"]'))
  assert.ok(container.querySelector(`[aria-label="${oldBillMonth} income"] [aria-label="Income row: Old received income"]`))
  assert.ok(container.querySelector(`[aria-label="${partialBillMonth} income"] [aria-label="Income row: Partial received income"]`))
})

test('adding or moving an occurrence into a past month updates List without a reload', async () => {
  const container = await render(Bills)
  await click(button(container, 'Add bill'))
  const form = container.querySelector('[role="dialog"] form')
  await changeValue(form.querySelector('[aria-label="Bill name"]'), 'Past-dated bill')
  await changeValue(form.querySelector('[aria-label="Amount"]'), '45')
  await changeValue(form.querySelector('[aria-label="Due date"]'), '2026-10-20')
  await submit(form)

  assert.ok(container.querySelector('[aria-label="Past Due bills"] [aria-label="Bill row: Past-dated bill"]'))

  await click(container.querySelector('[aria-label="Bill row: Past-dated bill"]'))
  const editForm = container.querySelector('[role="dialog"] form')
  await changeValue(editForm.querySelector('[aria-label="Due date"]'), '2026-09-20')
  await submit(editForm)
  assert.ok(container.querySelector('[aria-label="Past Due bills"] [aria-label="Bill row: Past-dated bill"]'))
})

test('paying one recurring bill hides only that occurrence; completed bills remain visible in Calendar', async () => {
  seedData({ recurring: true })
  const container = await render(Bills)
  assert.equal(container.querySelectorAll('[aria-label="Bill row: Repeating"]').length, 12)
  await click(button(container, 'Pay Repeating'))
  await click(button(container.querySelector('[role="dialog"]'), 'Confirm'))

  assert.equal(container.querySelectorAll('[aria-label="Bill row: Repeating"]').length, 11)
  assert.ok(container.querySelector('[aria-label="Due Beyond 30 Days bills"] [aria-label="Bill row: Repeating"]'))
  await click(container.querySelector('[aria-label="Show Completed"]'))
  assert.equal(container.querySelectorAll('[aria-label="Bill row: Repeating"]').length, 12)
  assert.ok(button(container, 'Paid Repeating'))

  await click(button(container, 'Calendar'))
  assert.ok(button(container, 'Paid Repeating'))
  assert.equal(readAccountData().transactions.length, 1)
  assert.equal(readAccountData().transactions[0].cleared, false)
})

test('scheduled debt bills stay out of the due list and show Scheduled in the list and Calendar', async () => {
  const today = localDate()
  const scheduledDate = shiftDate(today, 2)
  seedData()
  const billData = JSON.parse(browser.localStorage.getItem('money-honey-bills'))
  billData.bills = [{
    id: 39,
    name: 'Columbia',
    amount: 39.73,
    dueDate: scheduledDate,
    frequency: 'one-time',
    accountId: 1,
    debtId: 12,
    paymentHistory: [{ dueDate: scheduledDate, actualDate: scheduledDate, transactionId: 90, paid: true }]
  }]
  browser.localStorage.setItem('money-honey-bills', JSON.stringify(billData))
  const occurrenceId = `bill:39:${scheduledDate}`
  browser.localStorage.setItem('money-honey-account-data', JSON.stringify({
    ...readAccountData(),
    transactions: [{
      id: 90,
      sequence: 90,
      accountId: 1,
      name: 'Columbia',
      amount: -39.73,
      date: scheduledDate,
      cleared: false,
      linkedDebtId: 12,
      linkedDebtPaymentId: '12:1',
      debtPaymentStatus: 'scheduled',
      linkedOccurrenceType: 'bill',
      linkedOccurrenceId: occurrenceId,
      linkedBillOccurrenceId: occurrenceId
    }]
  }))

  let container = await render(Bills)
  assert.equal(container.querySelector('[aria-label="Bill row: Columbia"]'), null)
  await click(container.querySelector('[aria-label="Show Completed"]'))
  assert.ok(button(container, 'Scheduled Columbia'))
  assert.equal([...container.querySelectorAll('button')].find(item =>
    item.getAttribute('aria-label') === 'Pay Columbia'), undefined)

  await click(button(container, 'Calendar'))
  if (scheduledDate.slice(0, 7) !== today.slice(0, 7)) {
    await click(button(container, 'Next month'))
  }
  await click(button(container, `${scheduledDate}, bills due`))
  assert.ok(button(container, 'Scheduled Columbia'))

  container = await reload(Bills, container)
  assert.equal(container.querySelector('[aria-label="Bill row: Columbia"]'), null)
  assert.equal(readAccountData().transactions[0].cleared, false)
  await click(container.querySelector('[aria-label="Show Completed"]'))
  assert.ok(button(container, 'Scheduled Columbia'))
})

test('compact overview pairs account identity with unchanged balances and opens each account without changing saved data', async () => {
  const accounts = [
    { name: 'Checking', type: 'Checking', openingBalance: 1000 },
    { name: 'Credit card', type: 'Credit Card', openingBalance: -999.99 },
    { name: 'A very long savings account name that should remain accessible on narrow screens', type: 'Savings', openingBalance: 500 },
    { name: 'Cash', type: 'Cash', openingBalance: 0 },
    { name: 'Investments', type: 'Investment', openingBalance: 1234567.89 },
    { name: 'Archived account', type: 'Other', openingBalance: 100 }
  ].map((account, index) => ({
    ...account, id: index + 1, color: '#123456', openingDate: '2026-11-01',
    defaultCleared: false, archived: index === 5
  }))
  browser.localStorage.setItem('money-honey-account-data', JSON.stringify({
    version: 1,
    accounts,
    transactions: [
      { id: 1, sequence: 1, accountId: 1, name: 'Cleared expense', amount: -50, date: '2026-11-02', cleared: true },
      { id: 2, sequence: 2, accountId: 1, name: 'Pending expense', amount: -25, date: '2026-11-03', cleared: false }
    ]
  }))
  const container = await render(Accounts)
  const before = browser.localStorage.getItem('money-honey-account-data')
  assert.ok(container.querySelector('.accounts-overview'))
  const cards = [...container.querySelectorAll('.account-overview-card')]
  assert.equal(cards.length, 5)
  assert.doesNotMatch(container.textContent, /Archived account/)

  for (const [index, card] of cards.entries()) {
    assert.equal(card.children.length, 2)
    const identity = card.querySelector('.account-overview-identity')
    const totals = card.querySelector('.account-overview-totals')
    assert.equal(identity.children.length, 2)
    assert.equal(identity.querySelector('strong').textContent, accounts[index].name)
    assert.equal(identity.lastElementChild.textContent, accounts[index].type)
    assert.equal(identity.querySelector('strong').title, accounts[index].name)
    assert.equal(totals.children.length, 2)
    const format = value => value.toLocaleString('en-US', { style: 'currency', currency: 'USD' })
    assert.equal(totals.querySelector('strong').textContent, format(index === 0 ? 950 : accounts[index].openingBalance))
    assert.equal(totals.lastElementChild.textContent, `Available ${format(index === 0 ? 925 : accounts[index].openingBalance)}`)
    assert.ok(card.getAttribute('aria-label').includes(accounts[index].name))
    assert.equal(card.style.borderLeft, '5px solid #123456')
  }

  for (const account of accounts.filter(item => !item.archived)) {
    await click(container.querySelector(`[data-account-id="${account.id}"]`))
    assert.equal(container.querySelector('.account-detail-page-header h1').textContent, 'Transactions')
    assert.equal(container.querySelector('.account-detail-page-header .page-header-subtitle'), null)
    assert.equal(container.querySelector('.account-transactions-title'), null)
    assert.ok(container.querySelector('[aria-label="Add transaction"]'))
    assert.equal(container.querySelector('.accounts-overview'), null)
    assert.equal(container.querySelector('.account-overview-card'), null)
    assert.equal(browser.localStorage.getItem('money-honey-account-data'), before)
    await click(buttonContaining(container, 'Accounts'))
  }
})

test('account detail summary keeps only the Transactions title while preserving all balances', async () => {
  browser.localStorage.setItem('money-honey-account-data', JSON.stringify({
    version: 1,
    accounts: [{
      id: 1, name: 'Investments', type: 'Investment', openingBalance: 123456.78,
      openingDate: '2026-11-01', color: '#B87522', defaultCleared: false, archived: false
    }],
    transactions: [
      { id: 1, sequence: 1, accountId: 1, name: 'Deposit', amount: 1000000, date: '2026-11-02', cleared: true },
      { id: 2, sequence: 2, accountId: 1, name: 'Pending expense', amount: -123456.78, date: '2026-11-03', cleared: false }
    ]
  }))
  const container = await render(Accounts)
  const before = browser.localStorage.getItem('money-honey-account-data')
  await click(container.querySelector('[data-account-id="1"]'))
  assert.equal(container.querySelector('.account-detail-page-header .page-header-main-title').textContent, 'Transactions')
  assert.equal(container.querySelector('.account-detail-page-header .page-header-subtitle'), null)
  assert.equal(container.querySelector('.account-transactions-title'), null)
  const summary = container.querySelector('[aria-label="Account balances"]')
  assert.deepEqual([...summary.querySelectorAll('p')].map(element => element.textContent), ['BALANCE', 'AVAILABLE', 'UNCLEARED'])
  assert.deepEqual([...summary.querySelectorAll('.account-summary-value')].map(element => element.textContent), [
    '$1,123,456.78', '$1,000,000.00', '$123,456.78'
  ])
  assert.equal(summary.querySelectorAll('.account-summary-item').length, 3)
  assert.match(summary.textContent, /Going out/)
  assert.equal(browser.localStorage.getItem('money-honey-account-data'), before)
})

test('transaction edits retain another transaction changed while the editor is open after reopening', async () => {
  seedData()
  const data = readAccountData()
  data.transactions = [
    { id: 1, accountId: 1, name: 'First', amount: -10, date: localDate(), cleared: false },
    { id: 2, accountId: 1, name: 'Second', amount: -20, date: localDate(), cleared: false }
  ]
  saveAccountData(data.accounts, data.transactions)
  let container = await render(Accounts)
  await click(container.querySelector('[data-account-id="1"]'))
  await click(container.querySelector('[data-transaction-id="1"]'))
  const dialog = container.querySelector('[role="dialog"]')
  const latest = readAccountData()
  latest.transactions[1].amount = -37
  latest.transactions[1].date = shiftDate(localDate(), 2)
  browser.localStorage.setItem('money-honey-account-data', JSON.stringify(latest))
  await changeValue(dialog.querySelector('[aria-label="Payee or description"]'), 'Edited first')
  await submit(dialog.querySelector('form'))
  container = await reload(Accounts, container)
  const reloaded = readAccountData()
  assert.equal(reloaded.transactions[0].name, 'Edited first')
  assert.deepEqual(reloaded.transactions[1], latest.transactions[1])
})

test('a stale transaction editor refuses to overwrite a newer amount or date', async () => {
  seedData()
  const data = readAccountData()
  data.transactions = [{ id: 1, accountId: 1, name: 'First', amount: -10, date: localDate(), cleared: false }]
  saveAccountData(data.accounts, data.transactions)
  const container = await render(Accounts)
  await click(container.querySelector('[data-account-id="1"]'))
  await click(container.querySelector('[data-transaction-id="1"]'))
  const dialog = container.querySelector('[role="dialog"]')
  const latest = readAccountData()
  latest.transactions[0].amount = -30
  latest.transactions[0].date = shiftDate(localDate(), 2)
  browser.localStorage.setItem('money-honey-account-data', JSON.stringify(latest))
  await changeValue(dialog.querySelector('[aria-label="Payee or description"]'), 'Unsaved name')
  await submit(dialog.querySelector('form'))
  assert.match(dialog.textContent, /changed while you were editing/)
  assert.deepEqual(readAccountData(), latest)
})

test('transaction row edits directly; clearing and inline date changes do not open the editor', async () => {
  browser.localStorage.setItem('money-honey-account-data', JSON.stringify({
    version: 1,
    accounts: [{
      id: 1,
      name: 'Checking',
      type: 'Checking',
      openingBalance: 1500,
      openingDate: '2026-11-06',
      defaultCleared: false,
      archived: false
    }],
    transactions: [
      { id: 1, sequence: 1, accountId: 1, name: 'Paycheck', amount: 1500, date: '2026-11-06', cleared: true },
      { id: 2, sequence: 2, accountId: 1, name: 'Groceries', amount: -125, date: '2026-11-06', cleared: true },
      { id: 3, sequence: 3, accountId: 1, name: 'Electric', amount: -128, date: '2026-11-07', cleared: false }
    ]
  }))
  const container = await render(Accounts)
  await click(container.querySelector('[data-account-id="1"]'))
  const row = container.querySelector('[data-transaction-id="1"]')
  await click(row)
  assert.equal(container.querySelector('[role="dialog"] h2').textContent, 'Edit Transaction')

  const dialog = container.querySelector('[role="dialog"]')
  await changeValue(dialog.querySelector('[aria-label="Payee or description"]'), 'Updated Paycheck')
  await changeValue(dialog.querySelector('[aria-label="Amount"]'), '1600')
  await submit(dialog.querySelector('form'))
  let data = readAccountData()
  assert.equal(data.transactions[0].name, 'Updated Paycheck')
  assert.equal(data.transactions[0].amount, 1600)
  assert.equal(data.transactions[0].cleared, true)
  assert.match(container.textContent, /\$2,975\.00/)
  assert.match(container.textContent, /\$2,847\.00/)

  const editedRow = container.querySelector('[data-transaction-id="1"]')
  const pendingRow = container.querySelector('[data-transaction-id="3"]')
  assert.ok(pendingRow.classList.contains('account-transaction-row-uncleared'))
  assert.ok(!pendingRow.classList.contains('account-transaction-row-cleared'))
  assert.equal(button(pendingRow, 'Mark cleared').textContent.trim(), '○')
  assert.ok(!editedRow.classList.contains('account-transaction-row-uncleared'))
  assert.ok(editedRow.classList.contains('account-transaction-row-cleared'))
  assert.equal(button(editedRow, 'Mark pending').textContent.trim(), '✓')
  const beforeToggle = readAccountData()
  const rowOrder = [...container.querySelectorAll('.account-transaction-row')].map(row => row.dataset.transactionId)
  const runningBalances = [...container.querySelectorAll('.account-transaction-running')].map(element => element.textContent)
  await click(button(editedRow, 'Mark pending'))
  assert.ok(editedRow.classList.contains('account-transaction-row-uncleared'))
  assert.ok(!editedRow.classList.contains('account-transaction-row-cleared'))
  assert.deepEqual(readAccountData().transactions, beforeToggle.transactions.map(item =>
    item.id === 1 ? { ...item, cleared: false } : item))
  assert.deepEqual([...container.querySelectorAll('.account-transaction-row')].map(row => row.dataset.transactionId), rowOrder)
  assert.deepEqual([...container.querySelectorAll('.account-transaction-running')].map(element => element.textContent), runningBalances)
  assert.equal(container.querySelector('[role="dialog"]'), null)
  await click(button(editedRow, 'Mark cleared'))
  assert.ok(!editedRow.classList.contains('account-transaction-row-uncleared'))
  assert.ok(editedRow.classList.contains('account-transaction-row-cleared'))
  assert.deepEqual(readAccountData(), beforeToggle)
  const date = editedRow.querySelector('input[type="date"]')
  await click(date)
  assert.equal(container.querySelector('[role="dialog"]'), null)
  await changeValue(date, '2026-11-08')
  data = readAccountData()
  assert.equal(data.transactions.find(item => item.id === 1).date, '2026-11-08')
  assert.equal(editedRow.querySelector('time').textContent, '11/8/2026')
  assert.equal(editedRow.querySelector('time').dateTime, '2026-11-08')
  assert.equal(container.querySelector('[role="dialog"]'), null)
})

function seedDuplicateTransaction(overrides = {}) {
  const original = {
    id: 7, sequence: 10, accountId: 1, name: 'Original payment', amount: -100,
    date: '2026-11-07', cleared: true, category: 'Groceries', categoryType: 'expense',
    notes: 'Keep this note', linkedOccurrenceType: 'bill',
    linkedOccurrenceId: 'bill:1:2026-11-07', linkedBillOccurrenceId: 'bill:1:2026-11-07',
    linkedIncomeOccurrenceId: 'income:2:2026-11-07',
    linkedDebtId: 8, linkedDebtPaymentId: '8:1', transactionType: 'debt-payment',
    paymentHistory: [{ transactionId: 7 }], receiptAttachments: ['receipt.png'],
    recurringId: 12, unlinkedOccurrenceIds: ['bill:3:2026-11-07'],
    ...overrides
  }
  saveAccountData([
    { id: 1, name: 'Checking', type: 'Checking', openingBalance: 1000, openingDate: '2026-11-01', defaultCleared: true, archived: false },
    { id: 2, name: 'Savings', type: 'Savings', openingBalance: 200, openingDate: '2026-11-01', defaultCleared: true, archived: false }
  ], [
    original,
    { id: 8, sequence: 11, accountId: 1, name: 'Later deposit', amount: 50, date: '2026-11-09', cleared: true },
    { id: 9, sequence: 12, accountId: 2, name: 'Savings deposit', amount: 10, date: '2026-11-09', cleared: true }
  ])
  const bills = JSON.parse(browser.localStorage.getItem('money-honey-bills'))
  bills.bills[0].paymentHistory = [{ dueDate: original.date, transactionId: original.id, paid: true }]
  bills.incomes[0].paymentHistory = [{ dueDate: original.date, transactionId: original.id, received: true }]
  saveBillData(bills)
  saveDebts([{
    id: 8, name: 'Loan', type: 'Other', startingBalance: 200, currentBalance: 100,
    minimumPayment: 100, interestRate: 0, nextPaymentDue: '2026-12-07',
    paymentHistory: [{ id: '8:1', transactionId: 7, date: original.date, total: 100, principal: 100, interest: 0, fees: 0 }]
  }])
  return readAccountData()
}

test('Home floating menu toggles, dismisses, and resets on navigation without saving records', async () => {
  const container = await render(App)
  const keys = ['money-honey-account-data', 'money-honey-bills', 'money-honey-debts']
  const before = keys.map(key => browser.localStorage.getItem(key))
  const trigger = button(container, 'Open quick add menu')
  assert.equal(container.querySelectorAll('.home-fab').length, 1)
  assert.equal(trigger.getAttribute('aria-expanded'), 'false')
  await click(trigger)
  assert.equal(trigger.getAttribute('aria-controls'), 'home-add-actions')
  assert.deepEqual([...container.querySelectorAll('#home-add-actions button')].map(item => item.textContent.trim()), [
    'Quick Add Transaction', 'Main Account'
  ])
  await click(trigger)
  assert.equal(container.querySelector('#home-add-actions'), null)
  await click(trigger)
  await act(async () => container.querySelector('main').dispatchEvent(new browser.Event('pointerdown', { bubbles: true })))
  assert.equal(trigger.getAttribute('aria-expanded'), 'false')
  await click(trigger)
  await act(async () => browser.document.dispatchEvent(new browser.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
  assert.equal(trigger.getAttribute('aria-expanded'), 'false')
  assert.equal(browser.document.activeElement, trigger)
  await click(trigger)
  await click(container.querySelector('nav').children[1])
  await click(container.querySelector('nav').children[0])
  assert.equal(button(container, 'Open quick add menu').getAttribute('aria-expanded'), 'false')
  assert.deepEqual(keys.map(key => browser.localStorage.getItem(key)), before)
})

test('Home Main Account goes directly to its register, otherwise Accounts, without changing designation', async () => {
  const before = seedDuplicateTransaction()
  before.accounts[1].isMain = true
  saveAccountData(before.accounts, before.transactions)
  const container = await render(App)
  await click(button(container, 'Open quick add menu'))
  await click(button(container, 'Main Account'))
  assert.equal(container.querySelector('.account-detail-page-header h1').textContent, 'Transactions')
  assert.equal(container.querySelector('.account-detail-page-header .page-header-subtitle'), null)
  assert.equal(container.querySelector('.accounts-overview'), null)
  assert.ok(container.querySelector('[data-transaction-id="9"]'))
  assert.deepEqual(readAccountData(), before)
  await click(container.querySelector('nav').children[0])
  assert.equal(container.querySelector('#home-add-actions'), null)
  await act(async () => saveAccountData(before.accounts.map(item => ({ ...item, isMain: false })), before.transactions))
  const withoutMain = readAccountData()
  await click(button(container, 'Open quick add menu'))
  await click(button(container, 'Main Account'))
  assert.ok(container.querySelector('.accounts-overview'))
  assert.deepEqual(readAccountData(), withoutMain)
})

test('Home Quick Add preselects Main Account, defaults to today and Uncleared, and cancels without saving', async () => {
  const before = seedDuplicateTransaction()
  before.accounts[1].isMain = true
  saveAccountData(before.accounts, before.transactions)
  const container = await render(App)
  const keys = ['money-honey-account-data', 'money-honey-bills', 'money-honey-debts']
  const saved = keys.map(key => browser.localStorage.getItem(key))
  await click(button(container, 'Open quick add menu'))
  await click(button(container, 'Quick Add Transaction'))
  const dialog = container.querySelector('[role="dialog"]')
  assert.equal(dialog.querySelector('h2').textContent, 'Add Transaction')
  assert.equal(dialog.querySelector('[aria-label="Transaction account"]').value, '2')
  assert.equal(dialog.querySelector('[aria-label="Transaction date"]').value, localDate())
  assert.equal(dialog.querySelector('[aria-label="Transaction type"]').value, 'expense')
  assert.equal(dialog.querySelector('[aria-label="Transaction cleared"]').checked, false)
  assert.ok(dialog.querySelector('[aria-label="Transaction category"]'))
  assert.equal(container.querySelector('#home-add-actions'), null)
  await changeValue(dialog.querySelector('[aria-label="Transaction account"]'), '1')
  await changeValue(dialog.querySelector('[aria-label="Payee or description"]'), 'Unfinished purchase')
  await changeValue(dialog.querySelector('[aria-label="Amount"]'), '99')
  await click(button(dialog, 'Cancel'))
  assert.equal(container.querySelector('[role="dialog"]'), null)
  assert.ok(container.querySelector('.home-fab'))
  assert.equal(button(container, 'Open quick add menu').getAttribute('aria-expanded'), 'false')
  assert.deepEqual(keys.map(key => browser.localStorage.getItem(key)), saved)
})

test('Home Quick Add changes destination and does not invent a payday from one paycheck entry', async () => {
  const before = seedDuplicateTransaction()
  before.accounts[1].isMain = true
  saveAccountData(before.accounts, before.transactions)
  const container = await render(App)
  const forecastMessage = () => [...container.querySelectorAll('[role="status"]')]
    .find(item => item.textContent.includes('Paycheck dates'))
  assert.ok(forecastMessage())
  const linkedBefore = ['money-honey-bills', 'money-honey-debts'].map(key => browser.localStorage.getItem(key))
  await click(button(container, 'Open quick add menu'))
  await click(button(container, 'Quick Add Transaction'))
  const dialog = container.querySelector('[role="dialog"]')
  await changeValue(dialog.querySelector('[aria-label="Transaction account"]'), '1')
  await changeValue(dialog.querySelector('[aria-label="Transaction type"]'), 'income')
  await changeValue(dialog.querySelector('[aria-label="Payee or description"]'), 'Quick deposit')
  await changeValue(dialog.querySelector('[aria-label="Amount"]'), '25.50')
  await changeValue(dialog.querySelector('[aria-label="Transaction category"]'), JSON.stringify(['income', 'Paycheck']))
  await submit(dialog.querySelector('form'))
  const data = readAccountData()
  assert.equal(data.transactions.length, before.transactions.length + 1)
  assert.deepEqual(data.transactions.slice(0, -1), before.transactions)
  assert.deepEqual(data.accounts, before.accounts)
  assert.deepEqual(data.transactions.at(-1), {
    id: 10, sequence: 13, accountId: 1, name: 'Quick deposit', amount: 25.5,
    date: localDate(), cleared: false, category: 'Paycheck', categoryType: 'income'
  })
  assert.deepEqual(['money-honey-bills', 'money-honey-debts'].map(key => browser.localStorage.getItem(key)), linkedBefore)
  assert.ok(container.querySelector('.home-fab'))
  assert.ok(forecastMessage())
  await click(container.querySelector('nav').children[1])
  await click(container.querySelector('[data-account-id="1"]'))
  assert.deepEqual([...container.querySelectorAll('.account-summary-value')].map(item => item.textContent), [
    '$950.00', '$975.50', '$25.50'
  ])
  assert.equal(container.querySelector('[data-transaction-id="10"] .account-transaction-running').textContent, '$975.50')
  assert.equal(container.querySelector('[data-transaction-id="10"] button').getAttribute('aria-pressed'), 'false')
})

test('Home Quick Add without a Main Account requires an account and supports an explicitly cleared expense', async () => {
  const container = await render(App)
  await click(button(container, 'Open quick add menu'))
  await click(button(container, 'Quick Add Transaction'))
  const dialog = container.querySelector('[role="dialog"]')
  const before = readAccountData()
  assert.equal(dialog.querySelector('[aria-label="Transaction account"]').value, '')
  await changeValue(dialog.querySelector('[aria-label="Payee or description"]'), 'Quick purchase')
  await changeValue(dialog.querySelector('[aria-label="Amount"]'), '20')
  await submit(dialog.querySelector('form'))
  assert.match(dialog.querySelector('[role="alert"]').textContent, /Choose an account/)
  assert.deepEqual(readAccountData(), before)
  await changeValue(dialog.querySelector('[aria-label="Transaction account"]'), '1')
  await click(dialog.querySelector('[aria-label="Transaction cleared"]'))
  await submit(dialog.querySelector('form'))
  const data = readAccountData()
  assert.equal(data.transactions.length, 1)
  assert.equal(data.transactions[0].amount, -20)
  assert.equal(data.transactions[0].cleared, true)
  assert.deepEqual(data.accounts, before.accounts)
})

test('payee autocomplete filters on focus and typing, selects without changing transaction fields, and works in Edit', async () => {
  savePayees(['Acme', 'Alpha Shop', 'Beta Market', 'Gamma'], browser.localStorage)
  const data = readAccountData()
  data.accounts[0].isMain = true
  data.transactions = [
    { id: 1, sequence: 1, accountId: 1, name: 'Acme', amount: -45, date: localDate(), category: 'Groceries', categoryType: 'expense', cleared: true },
    { id: 2, sequence: 2, accountId: 1, name: 'Original', amount: -15, date: localDate(), category: 'Shopping', categoryType: 'expense', cleared: false }
  ]
  saveAccountData(data.accounts, data.transactions)
  const container = await render(App)
  await click(button(container, 'Open quick add menu'))
  await click(button(container, 'Quick Add Transaction'))
  let dialog = container.querySelector('[role="dialog"]')
  let input = dialog.querySelector('[aria-label="Payee or description"]')
  await act(async () => input.focus())
  assert.equal(input.getAttribute('aria-expanded'), 'true')
  assert.deepEqual([...dialog.querySelectorAll('[role="option"]')].map(item => item.textContent), ['Acme', 'Alpha Shop', 'Beta Market', 'Gamma'])
  await changeValue(input, 'Ac')
  assert.deepEqual([...dialog.querySelectorAll('[role="option"]')].map(item => item.textContent), ['Acme'])
  await changeValue(dialog.querySelector('[aria-label="Transaction category"]'), 'Shopping')
  await changeValue(dialog.querySelector('[aria-label="Amount"]'), '19')
  await click(dialog.querySelector('[role="option"]'))
  assert.equal(input.value, 'Acme')
  assert.equal(dialog.querySelector('[aria-label="Transaction category"]').value, 'Shopping')
  assert.equal(dialog.querySelector('[aria-label="Amount"]').value, '19')
  assert.equal(dialog.querySelector('[aria-label="Transaction type"]').value, 'expense')
  assert.equal(dialog.querySelector('[aria-label="Transaction account"]').value, '1')
  assert.equal(input.getAttribute('aria-expanded'), 'false')
  await submit(dialog.querySelector('form'))
  assert.equal(readAccountData().transactions.at(-1).name, 'Acme')
  await click(button(container, 'Open quick add menu'))
  await click(button(container, 'Main Account'))
  await click(container.querySelector('[data-transaction-id="2"]'))
  dialog = container.querySelector('[role="dialog"]')
  input = dialog.querySelector('[aria-label="Payee or description"]')
  await act(async () => input.focus())
  await changeValue(input, 'mArK')
  assert.deepEqual([...dialog.querySelectorAll('[role="option"]')].map(item => item.textContent), ['Beta Market'])
  await act(async () => input.dispatchEvent(new browser.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })))
  assert.equal(input.getAttribute('aria-activedescendant'), 'transaction-payee-option-0')
  await act(async () => input.dispatchEvent(new browser.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })))
  assert.equal(input.value, 'Beta Market')
  assert.equal(input.getAttribute('aria-expanded'), 'false')
  await act(async () => input.blur())
  await act(async () => input.focus())
  const option = dialog.querySelector('[role="option"]')
  await act(async () => option.focus())
  await click(option)
  assert.equal(input.getAttribute('aria-expanded'), 'false')
  assert.equal(dialog.querySelector('[aria-label="Transaction category"]').value, 'Shopping')
  assert.equal(dialog.querySelector('[aria-label="Amount"]').value, '15')
  await submit(dialog.querySelector('form'))
  assert.equal(readAccountData().transactions.find(item => item.id === 2).name, 'Beta Market')
})

test('selecting a saved payee suggests its latest category, manual choices save only with the transaction, and memory survives reload', async () => {
  savePayees(['Acme Market'], browser.localStorage)
  rememberPayeeCategory('ACME  MARKET', 'expense', 'Groceries', 'expense', browser.localStorage)
  let container = await render(Accounts)
  await click(container.querySelector('[data-account-id="1"]'))
  await click(button(container, 'Add transaction'))
  let dialog = container.querySelector('[role="dialog"]')
  let input = dialog.querySelector('[aria-label="Payee or description"]')
  await changeValue(input, 'acme')
  await click(dialog.querySelector('[role="option"]'))
  assert.equal(dialog.querySelector('[aria-label="Transaction category"]').value, 'Groceries')

  await changeValue(dialog.querySelector('[aria-label="Transaction category"]'), 'Shopping')
  assert.equal(suggestRememberedCategory('Acme Market', 'expense', {
    customCategories: [], builtInNames: {}, disabledBuiltIns: []
  }, browser.localStorage).category, 'Groceries')
  await submit(dialog.querySelector('form'))
  assert.match(dialog.querySelector('[role="alert"]').textContent, /amount/)
  assert.equal(suggestRememberedCategory('Acme Market', 'expense', {
    customCategories: [], builtInNames: {}, disabledBuiltIns: []
  }, browser.localStorage).category, 'Groceries')
  await changeValue(dialog.querySelector('[aria-label="Amount"]'), '25')
  await submit(dialog.querySelector('form'))
  assert.equal(suggestRememberedCategory('acme market', 'expense', {
    customCategories: [], builtInNames: {}, disabledBuiltIns: []
  }, browser.localStorage).category, 'Shopping')

  container = await reload(Accounts, container)
  await click(container.querySelector('[data-account-id="1"]'))
  await click(button(container, 'Add transaction'))
  dialog = container.querySelector('[role="dialog"]')
  input = dialog.querySelector('[aria-label="Payee or description"]')
  await changeValue(input, 'ACME')
  await click(dialog.querySelector('[role="option"]'))
  assert.equal(dialog.querySelector('[aria-label="Transaction category"]').value, 'Shopping')
})

test('touch selection survives blur and rerenders in Home Quick Add and regular Add Transaction', async () => {
  savePayees(['Alpha Shop'], browser.localStorage)
  const data = readAccountData()
  data.accounts[0].isMain = true
  saveAccountData(data.accounts, data.transactions)
  const before = readAccountData()
  const container = await render(App)
  for (const quick of [true, false]) {
    await click(button(container, 'Open quick add menu'))
    await click(button(container, quick ? 'Quick Add Transaction' : 'Main Account'))
    if (!quick) await click(button(container, 'Add transaction'))
    const dialog = container.querySelector('[role="dialog"]')
    const input = dialog.querySelector('[aria-label="Payee or description"]')
    await act(async () => input.focus())
    await changeValue(input, 'alpha')
    const option = dialog.querySelector('[role="option"]')
    await act(async () => {
      option.dispatchEvent(new browser.PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }))
      option.dispatchEvent(new browser.PointerEvent('pointerup', { bubbles: true, pointerType: 'touch' }))
      input.blur()
      option.dispatchEvent(new browser.MouseEvent('click', { bubbles: true }))
    })

    assert.equal(input.value, 'Alpha Shop')
    assert.equal(input.getAttribute('aria-expanded'), 'false')
    await changeValue(dialog.querySelector('[aria-label="Amount"]'), '42')
    await act(async () => input.blur())
    assert.equal(input.value, 'Alpha Shop')
    await click(button(dialog, 'Close add transaction'))
    assert.deepEqual(readAccountData(), before)
  }
})

test('touch pointerup selects before a delayed click after blur', async () => {
  savePayees(['Alpha Shop'], browser.localStorage)
  const container = await render(Accounts)
  await click(container.querySelector('[data-account-id="1"]'))
  await click(button(container, 'Add transaction'))
  const dialog = container.querySelector('[role="dialog"]')
  const input = dialog.querySelector('[aria-label="Payee or description"]')
  await act(async () => input.focus())
  await changeValue(input, 'Alpha')
  const option = dialog.querySelector('[role="option"]')
  await act(async () => option.dispatchEvent(new browser.PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch', clientX: 10, clientY: 10 })))
  await act(async () => input.blur())
  await act(async () => option.dispatchEvent(new browser.PointerEvent('pointerup', { bubbles: true, pointerType: 'touch', clientX: 10, clientY: 10 })))
  assert.equal(input.value, 'Alpha Shop')
  assert.equal(input.getAttribute('aria-expanded'), 'false')
})

test('replica horizontal yearless image upload auto-resolves years and keeps all six amounts', { timeout: 30000 }, async () => {
  saveDebts([{
    id: 7, name: 'Existing plan', type: 'Other', startingBalance: 50, currentBalance: 50,
    interestRate: 0, minimumPayment: 25, paymentHistory: [],
    paymentSchedule: createPaymentPlan([
      { dueDate: '2027-01-01', amount: 25 }, { dueDate: '2027-02-01', amount: 25 }
    ])
  }])
  const image = await readFile(new URL('./fixtures/onepay-yearless-payment-plan.png', import.meta.url))
  let finishScan
  const completion = new Promise(resolve => { finishScan = resolve })
  const container = await render(() => React.createElement(Debt, {
    statementExtractor: async file => {
      let worker
      try {
        worker = await createWorker('eng', 1, {
          langPath: new URL('../node_modules/@tesseract.js-data/eng/4.0.0', import.meta.url).pathname,
          cacheMethod: 'none'
        })
        await worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO })
        const { data } = await worker.recognize(Buffer.from(await file.arrayBuffer()), {}, { text: false, blocks: true })
        return parsePaymentPlanScan(getReliableOcrLines(data, { paymentPlan: true }), { referenceDate: '2026-12-01' })
      } finally {
        await worker?.terminate()
        finishScan()
      }
    }
  }))
  const before = createBackupSnapshot(browser.localStorage)
  const existing = loadDebts()[0]
  await openPaymentPlan(container, true)
  await chooseStatementFile(container, 'Statement image', 'onepay.png', 'image/png', image, completion)
  const form = container.querySelector('[aria-label="Add payment plan form"] form')
  const dates = ['2026-12-18', '2027-01-18', '2027-02-18', '2027-03-18', '2027-04-18', '2027-05-18']
  const amounts = ['106.55', '106.55', '106.55', '106.55', '106.55', '106.56']
  const installmentValues = field => [...form.querySelectorAll(`input[aria-label^="Installment"][aria-label$="${field}"]`)].map(input => input.value)
  assert.deepEqual(installmentValues('date'), dates)
  assert.equal(form.querySelector('[aria-label="First payment date"]').value, dates[0])
  assert.doesNotMatch(form.textContent, /Missing date|generate schedule/i)
  assert.deepEqual(installmentValues('amount'), amounts)
  assert.equal(form.querySelector('[aria-label="Number of payments"]').value, '6')
  assert.equal(form.querySelector('[aria-label="Generated schedule frequency"]').value, 'monthly')
  assert.equal(form.querySelector('[aria-label="Year of first payment"]'), null)
  assert.equal(form.querySelector('[aria-label="Balance Owing"]').value, '639.31')
  assert.ok([...form.querySelectorAll('.payment-plan-row')].every(row => !row.open))
  assert.ok([...form.querySelectorAll('select[aria-label$="status"]')].every(select => select.value === 'due'))
  for (const label of ['Purchase amount', 'Total repayment', 'Current balance · amount still owed']) {
    assert.equal(form.querySelector(`[aria-label="${label}"]`), null)
  }
  await changeValue(form.querySelector('[aria-label="Debt name"]'), 'OnePay reviewed')
  await act(async () => {
    window.dispatchEvent(new browser.Event('pageshow'))
    document.dispatchEvent(new browser.Event('visibilitychange'))
  })
  assert.deepEqual(installmentValues('date'), dates)
  assert.deepEqual(installmentValues('amount'), amounts)
  const unchanged = createBackupSnapshot(browser.localStorage)
  assert.deepEqual(unchanged.data, before.data)
  await click(form.querySelector('input[type="checkbox"]'))
  await submit(form)
  const saved = loadDebts().find(debt => debt.name === 'OnePay reviewed')
  assert.ok(saved)
  assert.equal(saved.currentBalance, 639.31)
  assert.deepEqual(saved.paymentHistory, [])
  assert.deepEqual(saved.paymentSchedule.installments.map(row => [row.dueDate, row.amount]),
    dates.map((date, index) => [date, Number(amounts[index])]))
  const backup = parseBackup(JSON.stringify(createBackupSnapshot(browser.localStorage)), browser.localStorage).backup
  await act(async () => restoreBackup(backup, browser.localStorage))
  assert.deepEqual(loadDebts().find(debt => debt.id === saved.id).paymentSchedule, saved.paymentSchedule)
  assert.deepEqual(loadDebts().find(debt => debt.id === 7), existing)
})

test('explicit next-payment year reaches all six horizontal timeline dates in React without manual date entry', async () => {
  const container = await render(() => React.createElement(Debt, { statementExtractor: async () =>
    parsePaymentPlanScan(['Next payment due: Dec 18, 2026',
      ...getReliableOcrLines(onePayCheckoutOcrData, { paymentPlan: true })]) }))
  await openPaymentPlan(container, true)
  await chooseStatementFile(container, 'Statement image')
  const form = container.querySelector('[aria-label="Add payment plan form"]')
  assert.equal(form.querySelector('[aria-label="First payment date"]').value, '2026-12-18')
  assert.equal(form.querySelector('[aria-label="Year of first payment"]'), null)
  assert.deepEqual([...form.querySelectorAll('input[aria-label^="Installment"][type="date"]')].map(input => input.value),
    ['2026-12-18', '2027-01-18', '2027-02-18', '2027-03-18', '2027-04-18', '2027-05-18'])
  assert.equal(form.querySelector('[aria-label="Generated schedule frequency"]').value, 'monthly')
  assert.doesNotMatch(form.textContent, /Missing date|confirm.*year/i)
})

test('rescanning an editable plan carries date hints through suggestion review without resetting its saved balance', async () => {
  saveDebts([{
    id: 7, name: 'Editable plan', type: 'Other', startingBalance: 20, currentBalance: 20,
    interestRate: 0, minimumPayment: 10, paymentHistory: [],
    paymentSchedule: createPaymentPlan([
      { dueDate: '2027-01-18', amount: 10 }, { dueDate: '2027-02-18', amount: 10 }
    ])
  }])
  const container = await render(() => React.createElement(Debt, { statementExtractor: async () =>
    parsePaymentPlanScan(getReliableOcrLines(onePaySegmentedCheckoutOcrData, { paymentPlan: true }), { referenceDate: '2026-12-01' }) }))
  const before = createBackupSnapshot(browser.localStorage)
  await click(container.querySelector('[aria-label="Debt row: Editable plan"]'))
  await click(button(container, 'Edit Debt'))
  const form = container.querySelector('form')
  await click(button(form, 'Scan / Upload Statement'))
  await chooseStatementFile(form, 'Statement image')
  await click(button(form, 'Apply Suggestions to Form'))
  assert.equal(form.querySelector('[aria-label="Installment 1 date"]').value, '2026-12-18')
  assert.equal(form.querySelector('[aria-label="Generated schedule frequency"]'), null)
  assert.equal(form.querySelector('[aria-label="Installment 6 date"]').value, '2027-05-18')
  assert.equal(form.querySelector('[aria-label="Installment 6 amount"]').value, '106.56')
  assert.equal(form.querySelector('[aria-label="Balance Owing"]').value, '20')
  await click(button(form, 'Use unpaid installment balance ($639.31)'))
  assert.equal(form.querySelector('[aria-label="Balance Owing"]').value, '639.31')
  assert.deepEqual(createBackupSnapshot(browser.localStorage).data, before.data)
  await submit(form)
  assert.match(form.querySelector('[role="alert"]').textContent, /confirm the plan is active/i)
  assert.deepEqual(createBackupSnapshot(browser.localStorage).data, before.data)
  await click(form.querySelector('input[type="checkbox"]:not([aria-label])'))
  await submit(form)
  const saved = loadDebts().find(debt => debt.id === 7)
  assert.equal(saved.currentBalance, 639.31)
  assert.equal(saved.paymentSchedule.frequency, 'explicit')
  assert.equal(saved.paymentSchedule.installments[0].dueDate, '2026-12-18')
  assert.equal(saved.paymentSchedule.installments[5].dueDate, '2027-05-18')
  assert.deepEqual(saved.paymentHistory, [])
})

test('checkout scan keeps legacy totals hidden and calculates one editable balance from unpaid installments', async () => {
  const container = await render(() => React.createElement(Debt, { statementExtractor: async () =>
    parsePaymentPlanScan(getReliableOcrLines(onePaySegmentedCheckoutOcrData, { paymentPlan: true }), { referenceDate: '2026-12-01' }) }))
  const before = browser.localStorage.getItem('money-honey-debts')
  await openPaymentPlan(container, true)
  await chooseStatementFile(container, 'Statement image')
  const form = container.querySelector('[aria-label="Add payment plan form"]')
  assert.equal(form.querySelector('[aria-label="Plan provider"]').value, 'OnePay Later')
  assert.equal(form.querySelector('[aria-label="Purchase amount"]'), null)
  assert.equal(form.querySelector('[aria-label="Total interest"]').value, '58.08')
  assert.equal(form.querySelector('[aria-label="Total repayment"]'), null)
  assert.equal(form.querySelector('[aria-label="Plan APR"]').value, '33.49')
  assert.equal(form.querySelector('[aria-label="Balance Owing"]').value, '639.31')
  assert.equal(form.querySelector('[aria-label="Number of payments"]').value, '6')
  assert.equal(form.querySelector('[aria-label="Generated schedule frequency"]').value, 'monthly')
  assert.equal(form.querySelector('[aria-label="First payment date"]').value, '2026-12-18')
  assert.doesNotMatch(form.textContent, /confirm only the year/i)
  assert.deepEqual([...form.querySelectorAll('.payment-plan-row-date')].map(row => row.textContent.trim()),
    ['2026-12-18', '2027-01-18', '2027-02-18', '2027-03-18', '2027-04-18', '2027-05-18'].map((date, index) => `Installment ${index + 1} · ${date}`))
  assert.doesNotMatch(form.textContent, /Missing date|generate schedule/i)
  const rows = [...form.querySelectorAll('.payment-plan-row')]
  assert.equal(rows.length, 6)
  assert.match(rows[5].textContent, /\$106\.56/)
  assert.match(rows[4].textContent, /\$106\.55/)
  await click(rows[5].querySelector('summary'))
  assert.doesNotMatch(rows[5].textContent, /confirm year/i)
  assert.equal(rows[5].querySelector('[aria-label="Installment 6 amount"]').value, '106.56')
  assert.equal(rows[5].querySelector('[aria-label="Installment 6 status"]').value, 'due')
  assert.equal(form.querySelector('[aria-label="Year of first payment"]'), null)
  assert.equal(form.querySelector('[aria-label="Balance Owing"]').value, '639.31')
  await changeValue(form.querySelector('[aria-label="Installment 1 status"]'), 'paid')
  assert.equal(form.querySelector('[aria-label="Balance Owing"]').value, '532.76')
  await changeValue(form.querySelector('[aria-label="Balance Owing"]'), '520.25')
  await changeValue(form.querySelector('[aria-label="Installment 6 amount"]'), '100')
  assert.equal(form.querySelector('[aria-label="Balance Owing"]').value, '520.25')
  await click(button(form, 'Use unpaid installment balance ($526.20)'))
  assert.equal(form.querySelector('[aria-label="Balance Owing"]').value, '526.2')
  assert.doesNotMatch(form.textContent, /some scanned dates have no year/i)
  await changeValue(form.querySelector('[aria-label="Installment 6 date"]'), '2027-05-19')
  await changeValue(form.querySelector('[aria-label="First payment date"]'), '2027-12-18')
  assert.equal(form.querySelector('[aria-label="Installment 6 date"]').value, '2027-05-19')
  assert.equal(browser.localStorage.getItem('money-honey-debts'), before)
})

test('quick-saving a payee persists without saving a transaction, prevents formatting duplicates, and round-trips backup', async () => {
  savePayees(["Joe's Market"], browser.localStorage)
  const data = readAccountData()
  data.accounts[0].isMain = true
  saveAccountData(data.accounts, data.transactions)
  const container = await render(App)
  await click(button(container, 'Open quick add menu'))
  await click(button(container, 'Quick Add Transaction'))
  const dialog = container.querySelector('[role="dialog"]')
  const input = dialog.querySelector('[aria-label="Payee or description"]')
  await act(async () => input.focus())
  await changeValue(input, ' JOES   market ')
  assert.deepEqual([...dialog.querySelectorAll('[role="option"]')].map(item => item.textContent), ["Joe's Market"])
  assert.equal([...dialog.querySelectorAll('button')].some(item => item.textContent === 'Save as New Payee'), false)
  await changeValue(input, ' New Corner Shop ')
  const before = readAccountData()
  await click(button(dialog, 'Save as New Payee'))
  assert.equal(input.value, 'New Corner Shop')
  assert.ok(container.querySelector('[role="dialog"]'))
  assert.deepEqual(readAccountData(), before)
  assert.deepEqual(loadPayees(browser.localStorage), ["Joe's Market", 'New Corner Shop'])
  const backup = parseBackup(JSON.stringify(createBackupSnapshot(browser.localStorage)), browser.localStorage).backup
  savePayees(['Another'], browser.localStorage)
  await act(async () => restoreBackup(backup, browser.localStorage))
  assert.deepEqual(loadPayees(browser.localStorage), ["Joe's Market", 'New Corner Shop'])
  await click(button(dialog, 'Cancel'))
  await click(container.querySelector('nav').children[5])
  await click(buttonContaining(container, 'Settings'))
  await click(buttonContaining(container, 'Categories & Payees'))
  assert.ok(button(container, 'New Corner Shop'))
  assert.ok(button(container, "Joe's Market"))
  assert.deepEqual(readAccountData(), before)
})

test('one-time descriptions do not save payees, and autocomplete surfaces storage failures without closing the form', async () => {
  savePayees(['Existing'], browser.localStorage)
  const container = await render(Accounts)
  await click(container.querySelector('[data-account-id="1"]'))
  await click(button(container, 'Add transaction'))
  const dialog = container.querySelector('[role="dialog"]')
  const input = dialog.querySelector('[aria-label="Payee or description"]')
  await act(async () => input.focus())
  await changeValue(input, 'One-time merchant')
  const storage = browser.localStorage
  const original = storage.setItem
  Object.defineProperty(storage, 'setItem', { configurable: true, value: (key, value) => {
    if (key === 'money-honey-payees') throw new browser.DOMException('Full', 'QuotaExceededError')
    return original.call(storage, key, value)
  } })
  try {
    await click(button(dialog, 'Save as New Payee'))
    assert.match(dialog.querySelector('[role="alert"]').textContent, /Could not save payees/)
    assert.equal(input.value, 'One-time merchant')
    assert.ok(container.querySelector('[role="dialog"]'))
  } finally {
    Object.defineProperty(storage, 'setItem', { configurable: true, value: original })
  }
  await changeValue(dialog.querySelector('[aria-label="Amount"]'), '12')
  await submit(dialog.querySelector('form'))
  assert.equal(readAccountData().transactions.at(-1).name, 'One-time merchant')
  assert.deepEqual(loadPayees(browser.localStorage), ['Existing'])
})

test('duplicate populates editable fields without saving, and cancel leaves the original unchanged', async () => {
  const before = seedDuplicateTransaction({ category: 'Retired category' })
  const container = await render(Accounts)
  await click(container.querySelector('[data-account-id="1"]'))
  await click(container.querySelector('[data-transaction-id="7"]'))
  await click(button(container, 'Duplicate'))
  const dialog = container.querySelector('[role="dialog"]')
  const field = label => dialog.querySelector(`[aria-label="${label}"]`)
  assert.equal(dialog.querySelector('h2').textContent, 'Duplicate Transaction')
  assert.equal(field('Payee or description').value, 'Original payment')
  assert.equal(field('Amount').value, '100')
  assert.equal(field('Transaction type').value, 'expense')
  assert.equal(field('Transaction category').value, 'Retired category')
  assert.equal(field('Transaction account').value, '1')
  assert.equal(field('Transaction notes').value, 'Keep this note')
  assert.equal(field('Transaction date').value, localDate())
  assert.equal(dialog.querySelector('button[type="submit"]').textContent, 'Add Transaction')
  assert.equal(dialog.querySelector('[aria-label="Delete Transaction"]'), null)
  assert.deepEqual(readAccountData(), before)

  await changeValue(field('Payee or description'), 'Different payee')
  await changeValue(field('Amount'), '42')
  await changeValue(field('Transaction type'), 'income')
  await changeValue(field('Transaction category'), JSON.stringify(['income', 'Paycheck']))
  await changeValue(field('Transaction notes'), 'Different note')
  await changeValue(field('Transaction account'), '2')
  await changeValue(field('Transaction date'), '2026-11-08')
  assert.deepEqual(readAccountData(), before)
  await click(button(dialog, 'Cancel'))
  assert.equal(container.querySelector('[role="dialog"]'), null)
  assert.deepEqual(readAccountData(), before)
  await click(button(container, 'Add transaction'))
  assert.equal(container.querySelector('[role="dialog"] h2').textContent, 'Add Transaction')
  assert.equal(container.querySelector('[aria-label="Payee or description"]').value, '')
  assert.equal(container.querySelector('[aria-label="Transaction notes"]'), null)
})

test('saving a duplicate creates an uncleared independent ID, recalculates balances, sorts, and survives backup', async () => {
  const before = seedDuplicateTransaction()
  const billBefore = browser.localStorage.getItem('money-honey-bills')
  const debtBefore = browser.localStorage.getItem('money-honey-debts')
  const container = await render(Accounts)
  await click(container.querySelector('[data-account-id="1"]'))
  await click(container.querySelector('[data-transaction-id="7"]'))
  await click(button(container, 'Duplicate'))
  const dialog = container.querySelector('[role="dialog"]')
  await changeValue(dialog.querySelector('[aria-label="Amount"]'), '40')
  await changeValue(dialog.querySelector('[aria-label="Transaction date"]'), '2026-11-08')
  await submit(dialog.querySelector('form'))
  const data = readAccountData()
  const duplicate = data.transactions.find(item => !before.transactions.some(original => original.id === item.id))
  assert.equal(data.transactions.length, before.transactions.length + 1)
  assert.ok(duplicate)
  assert.deepEqual(duplicate, {
    id: 10, sequence: 13, accountId: 1, name: 'Original payment', amount: -40,
    date: '2026-11-08', cleared: false, category: 'Groceries', categoryType: 'expense',
    notes: 'Keep this note'
  })
  assert.deepEqual(data.transactions.filter(item => item.id !== duplicate.id), before.transactions)
  assert.equal(browser.localStorage.getItem('money-honey-bills'), billBefore)
  assert.equal(browser.localStorage.getItem('money-honey-debts'), debtBefore)
  assert.equal(container.querySelector('[role="dialog"]'), null)
  assert.equal(container.querySelector('.account-detail-page-header h1').textContent, 'Transactions')
  assert.equal(container.querySelector('.account-detail-page-header .page-header-subtitle'), null)
  assert.deepEqual([...container.querySelectorAll('.account-summary-value')].map(item => item.textContent), [
    '$950.00', '$910.00', '$40.00'
  ])
  const rowIds = () => [...container.querySelectorAll('.account-transaction-row')].map(row => Number(row.dataset.transactionId))
  const runningBalances = () => [...container.querySelectorAll('.account-transaction-running')].map(item => item.textContent)
  assert.deepEqual(rowIds(), [8, duplicate.id, 7])
  assert.deepEqual(runningBalances(), ['$910.00', '$860.00', '$900.00'])
  assert.ok(container.querySelector(`[data-transaction-id="${duplicate.id}"]`).classList.contains('account-transaction-row-uncleared'))
  await changeValue(container.querySelector('[aria-label="Transaction sorting order"]'), 'asc')
  assert.deepEqual(rowIds(), [7, duplicate.id, 8])
  assert.deepEqual(runningBalances(), ['$900.00', '$860.00', '$910.00'])
  const restored = parseBackup(JSON.stringify(createBackupSnapshot(browser.localStorage)), browser.localStorage).backup
  assert.deepEqual(JSON.parse(restored.data['money-honey-account-data']), data)
})

test('an income refund duplicate preserves category type and can change all fields and destination from a report edit', async () => {
  const before = seedDuplicateTransaction({ amount: 100 })
  let editFinished = 0
  const container = await render(() => React.createElement(Accounts, {
    editRequest: { transactionId: 7, accountId: 1 },
    onEditFinished: () => { editFinished++ }
  }))
  await click(button(container, 'Duplicate'))
  const dialog = container.querySelector('[role="dialog"]')
  const field = label => dialog.querySelector(`[aria-label="${label}"]`)
  assert.equal(field('Transaction type').value, 'income')
  assert.equal(field('Transaction category').value, JSON.stringify(['expense', 'Groceries']))
  await changeValue(field('Transaction type'), 'expense')
  await changeValue(field('Transaction category'), 'Shopping')
  await changeValue(field('Payee or description'), 'New purchase')
  await changeValue(field('Amount'), '30')
  await changeValue(field('Transaction account'), '2')
  await changeValue(field('Transaction notes'), 'New note')
  await changeValue(field('Transaction date'), '2026-11-08')
  await submit(dialog.querySelector('form'))
  const data = readAccountData()
  const duplicate = data.transactions.find(item => item.id === 10)
  assert.deepEqual(duplicate, {
    id: 10, sequence: 13, accountId: 2, name: 'New purchase', amount: -30,
    date: '2026-11-08', cleared: false, category: 'Shopping', categoryType: 'expense', notes: 'New note'
  })
  assert.deepEqual(data.transactions.filter(item => item.id !== duplicate.id), before.transactions)
  assert.equal(editFinished, 0)
  assert.equal(container.querySelector('.account-detail-page-header h1').textContent, 'Transactions')
  assert.equal(container.querySelector('.account-detail-page-header .page-header-subtitle'), null)
  assert.deepEqual([...container.querySelectorAll('.account-summary-value')].map(item => item.textContent), [
    '$210.00', '$180.00', '$30.00'
  ])
  assert.deepEqual([...container.querySelectorAll('.account-transaction-row')].map(row => Number(row.dataset.transactionId)), [9, 10])
  assert.deepEqual([...container.querySelectorAll('.account-transaction-running')].map(item => item.textContent), ['$180.00', '$170.00'])
})

test('ordinary transaction deletion requires confirmation, persists, and recalculates account balances', async () => {
  browser.localStorage.setItem('money-honey-account-data', JSON.stringify({
    version: 1,
    accounts: [
      { id: 1, name: 'Checking', type: 'Checking', openingBalance: 500, openingDate: '2026-11-06', defaultCleared: false, archived: false },
      { id: 2, name: 'Savings', type: 'Savings', openingBalance: 200, openingDate: '2026-11-06', defaultCleared: false, archived: false }
    ],
    transactions: [
      { id: 1, sequence: 1, accountId: 1, name: 'Deposit', amount: 200, date: '2026-11-06', cleared: true },
      { id: 2, sequence: 2, accountId: 1, name: 'Coffee', amount: -50, date: '2026-11-07', cleared: false },
      { id: 3, sequence: 3, accountId: 1, name: 'Groceries', amount: -25, date: '2026-11-08', cleared: true },
      { id: 4, sequence: 4, accountId: 2, name: 'Savings deposit', amount: 40, date: '2026-11-08', cleared: true }
    ]
  }))
  const container = await render(Accounts)
  await click(container.querySelector('[data-account-id="1"]'))
  await click(button(container, 'Add transaction'))
  const addDialog = container.querySelector('[role="dialog"]')
  assert.equal(addDialog.querySelector('[aria-label="Delete Transaction"]'), null)
  await click(button(addDialog, 'Cancel'))
  await click(container.querySelector('[data-transaction-id="2"]'))
  let editDialog = container.querySelector('[role="dialog"]')
  assert.ok(button(editDialog, 'Delete Transaction'))
  await click(button(editDialog, 'Delete Transaction'))
  let confirmation = container.querySelector('[aria-labelledby="delete-transaction-title"]')
  assert.match(confirmation.textContent, /Coffee/)
  assert.match(confirmation.textContent, /-\$50\.00/)
  assert.doesNotMatch(confirmation.textContent, /linked|reverse/i)
  await click(button(confirmation, 'Cancel'))
  assert.equal(readAccountData().transactions.length, 4)
  assert.ok(container.querySelector('[role="dialog"]'))

  await click(button(editDialog, 'Delete Transaction'))
  confirmation = container.querySelector('[aria-labelledby="delete-transaction-title"]')
  await click(button(confirmation, 'Delete'))
  const data = readAccountData()
  assert.deepEqual(data.transactions.map(item => item.id), [1, 3, 4])
  assert.equal(data.transactions.find(item => item.id === 4).accountId, 2)
  assert.equal(container.querySelector('[data-transaction-id="2"]'), null)
  assert.match(container.textContent, /\$675\.00/)
  assert.match(container.textContent, /No net amount/)
  const billData = JSON.parse(browser.localStorage.getItem('money-honey-bills'))
  assert.equal(billData.bills[0].name, 'Electric')
  assert.equal(billData.incomes[0].name, 'Paycheck')
})

test('account uncleared net reconciles future and pre-opening register entries immediately per account', async () => {
  const accounts = [
    { id: 1, name: 'Checking', type: 'Checking', openingBalance: 1000, openingDate: '2026-11-06', defaultCleared: false, archived: false },
    { id: 2, name: 'Savings', type: 'Savings', openingBalance: 200, openingDate: '2026-11-06', defaultCleared: false, archived: false }
  ]
  const transactions = [
    { id: 1, sequence: 1, accountId: 1, name: 'Earlier', amount: -30, date: '2026-11-01', cleared: false },
    { id: 2, sequence: 2, accountId: 1, name: 'Linked bill', amount: -100, date: '2026-12-10', cleared: false, linkedBillOccurrenceId: 'bill:99:2026-12-10' },
    { id: 3, sequence: 3, accountId: 1, name: 'Future deposit', amount: 40, date: '2027-01-10', cleared: false },
    { id: 4, sequence: 4, accountId: 1, name: 'Cleared deposit', amount: 10, date: '2026-12-11', cleared: true },
    { id: 5, sequence: 5, accountId: 1, name: 'Cleared expense', amount: -5, date: '2026-12-12', cleared: true },
    { id: 6, sequence: 6, accountId: 2, name: 'Transfer out', amount: -70, date: '2026-12-13', cleared: false, transferId: 'transfer-1' },
    { id: 7, sequence: 7, accountId: 2, name: 'Other deposit', amount: 25, date: '2027-01-10', cleared: false },
    { id: 8, sequence: 8, accountId: 1, name: 'Transfer in', amount: 70, date: '2026-12-13', cleared: false, transferId: 'transfer-1' }
  ]
  saveAccountData(accounts, transactions)
  const before = readAccountData()
  const billsBefore = browser.localStorage.getItem('money-honey-bills')
  const container = await render(Accounts)
  await click(container.querySelector('[data-account-id="1"]'))
  const values = () => [...container.querySelectorAll('.account-summary-value')].map(item => item.textContent)
  assert.deepEqual(values(), ['$1,005.00', '$1,015.00', '$20.00'])
  assert.match(container.querySelector('[aria-label="Account balances"]').textContent, /Going out/)
  assert.deepEqual(readAccountData(), before)
  assert.equal(browser.localStorage.getItem('money-honey-bills'), billsBefore)
  await click(button(container.querySelector('[data-transaction-id="1"]'), 'Mark cleared'))
  assert.deepEqual(values(), ['$1,005.00', '$1,015.00', '$10.00'])
  assert.match(container.querySelector('[aria-label="Account balances"]').textContent, /Coming in/)
  await click(container.querySelector('[data-transaction-id="3"]'))
  let dialog = container.querySelector('[role="dialog"]')
  await changeValue(dialog.querySelector('[aria-label="Amount"]'), '80')
  await submit(dialog.querySelector('form'))
  assert.deepEqual(values(), ['$1,005.00', '$1,055.00', '$50.00'])
  await click(button(container, 'Add transaction'))
  dialog = container.querySelector('[role="dialog"]')
  await changeValue(dialog.querySelector('[aria-label="Payee or description"]'), 'Added expense')
  await changeValue(dialog.querySelector('[aria-label="Amount"]'), '10')
  await submit(dialog.querySelector('form'))
  assert.equal(values()[2], '$40.00')
  const added = readAccountData().transactions.find(item => item.name === 'Added expense')
  await click(container.querySelector(`[data-transaction-id="${added.id}"]`))
  await click(button(container.querySelector('[role="dialog"]'), 'Delete Transaction'))
  await click(button(container.querySelector('[aria-labelledby="delete-transaction-title"]'), 'Delete'))
  assert.equal(values()[2], '$50.00')
  const linked = container.querySelector('[data-transaction-id="2"]')
  await click(button(linked, 'Mark cleared'))
  assert.equal(values()[2], '$150.00')
  await click(button(linked, 'Mark pending'))
  assert.equal(values()[2], '$50.00')
  assert.equal(browser.localStorage.getItem('money-honey-bills'), billsBefore)
  await click(button(container, '‹ Accounts'))
  await click(container.querySelector('[data-account-id="2"]'))
  assert.deepEqual(values(), ['$200.00', '$155.00', '$45.00'])
})

test('deleting a cleared recurring debt transaction records a correction and retains its Bill history', async () => {
  seedData({ recurring: true })
  const date = localDate()
  const occurrenceId = `bill:1:${date}`
  const savedBills = JSON.parse(browser.localStorage.getItem('money-honey-bills'))
  savedBills.bills[0] = {
    ...savedBills.bills[0],
    name: 'Auto loan',
    amount: 24,
    debtId: 8,
    paymentHistory: [
      { dueDate: date, actualDate: shiftDate(date, -1), transactionId: 1, paid: true },
      { dueDate: nextMonthlyDate(date), transactionId: 2, paid: true }
    ]
  }
  browser.localStorage.setItem('money-honey-bills', JSON.stringify(savedBills))
  browser.localStorage.setItem('money-honey-debts', JSON.stringify({
    version: 1,
    debts: [{
      id: 8,
      name: 'Auto loan',
      type: 'Auto Loan',
      startingBalance: 200,
      currentBalance: 176,
      interestRate: 35,
      minimumPayment: 24,
      nextPaymentDue: date,
      paymentCalculationMethod: 'principal-only',
      billId: 1,
      paymentHistory: [{
        id: '8:1',
        sequence: 1,
        transactionId: 1,
        date: shiftDate(date, -1),
        total: 24,
        principal: 24,
        interest: 0,
        fees: 0,
        automaticPrincipal: true,
        calculationMethod: 'principal-only',
        scheduledDueDate: date,
        billOccurrenceId: occurrenceId
      }]
    }]
  }))
  browser.localStorage.setItem('money-honey-account-data', JSON.stringify({
    ...readAccountData(),
    transactions: [
      {
        id: 1,
        sequence: 1,
        accountId: 1,
        name: 'Auto loan',
        amount: -24,
        date: shiftDate(date, -1),
        cleared: true,
        linkedOccurrenceType: 'bill',
        linkedOccurrenceId: occurrenceId,
        linkedBillOccurrenceId: occurrenceId,
        linkedDebtId: 8,
        linkedDebtPaymentId: '8:1',
        transactionType: 'debt-payment'
      },
      {
        id: 2,
        sequence: 2,
        accountId: 1,
        name: 'Auto loan',
        amount: -24,
        date: nextMonthlyDate(date),
        cleared: false,
        linkedOccurrenceType: 'bill',
        linkedOccurrenceId: `bill:1:${nextMonthlyDate(date)}`,
        linkedBillOccurrenceId: `bill:1:${nextMonthlyDate(date)}`
      },
      {
        id: 3,
        sequence: 3,
        accountId: 1,
        name: 'Unrelated',
        amount: -10,
        date,
        cleared: true
      }
    ]
  }))
  const debtContainer = await render(Debt)
  const billsContainer = await render(Bills)
  const container = await render(Accounts)
  await click(container.querySelector('[data-account-id="1"]'))
  await click(container.querySelector('[data-transaction-id="1"]'))
  const editDialog = container.querySelector('[role="dialog"]')
  await click(button(editDialog, 'Delete Transaction'))
  const confirmation = container.querySelector('[aria-labelledby="delete-transaction-title"]')
  assert.match(confirmation.textContent, /has cleared/)
  assert.match(confirmation.textContent, /reversal correction/)
  await click(button(confirmation, 'Delete & Correct History'))

  const accountData = readAccountData()
  const billData = JSON.parse(browser.localStorage.getItem('money-honey-bills'))
  const debt = JSON.parse(browser.localStorage.getItem('money-honey-debts')).debts[0]
  assert.deepEqual(accountData.transactions.map(item => item.id), [2, 3])
  assert.deepEqual(billData.bills[0].paymentHistory.map(entry => entry.dueDate), [date, nextMonthlyDate(date)])
  assert.equal(debt.currentBalance, 176)
  assert.equal(debt.paymentHistory.length, 1)
  assert.ok(debt.paymentHistory[0].reversedAt)
  assert.equal(debt.paymentHistory[0].balanceReviewRequired, true)
  assert.ok(billsContainer.querySelector('[aria-label="Bill row: Auto loan"]'))
  assert.ok(button(billsContainer, 'Pay Auto loan'))
  assert.match(debtContainer.querySelector('[aria-label="Debt row: Auto loan"]').textContent, /\$176\.00/)
})

test('deleting a linked income transaction restores only that occurrence to Not Received', async () => {
  seedData({ recurringIncome: true })
  const date = localDate()
  const occurrenceId = `income:2:${date}`
  const savedBills = JSON.parse(browser.localStorage.getItem('money-honey-bills'))
  savedBills.incomes[0].paymentHistory = [
    { dueDate: date, status: 'received', transactionId: 1 },
    { dueDate: nextMonthlyDate(date), status: 'received', transactionId: 2 }
  ]
  browser.localStorage.setItem('money-honey-bills', JSON.stringify(savedBills))
  browser.localStorage.setItem('money-honey-account-data', JSON.stringify({
    ...readAccountData(),
    transactions: [
      {
        id: 1,
        sequence: 1,
        accountId: 1,
        name: 'Paycheck',
        amount: 1200,
        date,
        cleared: true,
        linkedOccurrenceType: 'income',
        linkedOccurrenceId: occurrenceId,
        linkedIncomeOccurrenceId: occurrenceId
      },
      {
        id: 2,
        sequence: 2,
        accountId: 1,
        name: 'Paycheck',
        amount: 1200,
        date: nextMonthlyDate(date),
        cleared: false,
        linkedOccurrenceType: 'income',
        linkedOccurrenceId: `income:2:${nextMonthlyDate(date)}`,
        linkedIncomeOccurrenceId: `income:2:${nextMonthlyDate(date)}`
      }
    ]
  }))
  const container = await render(Accounts)
  await click(container.querySelector('[data-account-id="1"]'))
  await click(container.querySelector('[data-transaction-id="1"]'))
  const editDialog = container.querySelector('[role="dialog"]')
  await click(button(editDialog, 'Delete Transaction'))
  const confirmation = container.querySelector('[aria-labelledby="delete-transaction-title"]')
  assert.match(confirmation.textContent, /income receipt/)
  await click(button(confirmation, 'Delete'))
  const billData = JSON.parse(browser.localStorage.getItem('money-honey-bills'))
  assert.deepEqual(billData.incomes[0].paymentHistory.map(entry => entry.dueDate), [nextMonthlyDate(date)])
  assert.equal(readAccountData().transactions.length, 1)

  const billsContainer = await render(Bills)
  await click(button(billsContainer, 'Money In'))
  assert.ok(billsContainer.querySelector('[aria-label="Income row: Paycheck"]'))
  assert.ok(button(billsContainer, 'Receive Paycheck'))
})

test('regular transaction can link, edit, and delete an extra debt payment without creating a Bill', async () => {
  seedData()
  browser.localStorage.setItem('money-honey-debts', JSON.stringify({
    version: 1,
    debts: [{
      id: 77,
      name: 'Auto loan',
      type: 'Auto Loan',
      startingBalance: 1000,
      currentBalance: 1000,
      interestRate: 0,
      paymentCalculationMethod: 'principal-only',
      paymentHistory: []
    }]
  }))
  const container = await render(Accounts)
  await click(buttonContaining(container, 'Checking'))
  await click(button(container, 'Add transaction'))
  let dialog = container.querySelector('[role="dialog"]')
  assert.ok(dialog.querySelector('[aria-label="Link to Debt"]'))
  await changeValue(dialog.querySelector('[aria-label="Payee or description"]'), 'Extra loan payment')
  await changeValue(dialog.querySelector('[aria-label="Amount"]'), '100')
  await changeValue(dialog.querySelector('[aria-label="Link to Debt"]'), '77')
  await submit(dialog.querySelector('form'))

  let transaction = readAccountData().transactions.find(item => item.name === 'Extra loan payment')
  let debt = loadDebts(browser.localStorage)[0]
  assert.equal(transaction.linkedDebtId, 77)
  assert.equal(transaction.linkedDebtPaymentId, debt.paymentHistory[0].id)
  assert.equal(transaction.cleared, false)
  assert.equal(debt.currentBalance, 1000)
  assert.equal(debt.paymentHistory[0].status, 'pending')
  assert.equal(debt.paymentHistory[0].extraPayment, true)
  assert.equal(debt.paymentHistory[0].billOccurrenceId, null)
  assert.equal(JSON.parse(browser.localStorage.getItem('money-honey-bills')).bills[0].paymentHistory.length, 0)
  const backup = parseBackup(JSON.stringify(createBackupSnapshot(browser.localStorage)), browser.localStorage).backup
  assert.deepEqual(JSON.parse(backup.data['money-honey-account-data']).transactions, readAccountData().transactions)
  assert.deepEqual(JSON.parse(backup.data['money-honey-debts']).debts[0].paymentHistory, debt.paymentHistory)
  const debtView = await render(Debt)
  await click(debtView.querySelector('[aria-label="Debt row: Auto loan"]'))
  const history = debtView.querySelector('[aria-label="Payment History"]')
  assert.equal(history.querySelectorAll('[role="listitem"]').length, 1)
  assert.match(history.textContent, new RegExp(`${displayDate(transaction.date)}.*Extra Payment.*\\$100\\.00`))
  assert.match(history.textContent, /Pending/)
  assert.doesNotMatch(history.textContent, /Money Honey|Bills \/ Accounts|Review balance|Paid /)

  await click(button(container.querySelector(`[data-transaction-id="${transaction.id}"]`), 'Mark cleared'))
  debt = loadDebts(browser.localStorage)[0]
  assert.equal(readAccountData().transactions.find(item => item.id === transaction.id).cleared, true)
  assert.equal(debt.currentBalance, 900)
  assert.equal(debt.paymentHistory[0].status, 'completed')

  await click(container.querySelector(`[data-transaction-id="${transaction.id}"]`))
  dialog = container.querySelector('[role="dialog"]')
  await changeValue(dialog.querySelector('[aria-label="Amount"]'), '150')
  await submit(dialog.querySelector('form'))
  debt = loadDebts(browser.localStorage)[0]
  assert.equal(debt.currentBalance, 850)
  assert.equal(debt.paymentHistory.length, 1)
  assert.equal(debt.paymentHistory[0].total, 150)
  assert.equal(readAccountData().transactions.find(item => item.id === transaction.id).cleared, true)

  await click(container.querySelector(`[data-transaction-id="${transaction.id}"]`))
  dialog = container.querySelector('[role="dialog"]')
  await click(button(dialog, 'Delete Transaction'))
  const confirmation = container.querySelector('[aria-labelledby="delete-transaction-title"]')
  assert.match(confirmation.textContent, /has cleared/)
  assert.match(confirmation.textContent, /reversal correction/)
  await click(button(confirmation, 'Delete & Correct History'))
  debt = loadDebts(browser.localStorage)[0]
  assert.equal(debt.currentBalance, 1000)
  assert.equal(debt.paymentHistory.length, 1)
  assert.equal(debt.paymentHistory[0].total, 150)
  assert.equal(debt.paymentHistory[0].transactionId, transaction.id)
  assert.ok(debt.paymentHistory[0].reversedAt)
  assert.equal(readAccountData().transactions.length, 0)
})

test('future debt transactions select installments, remain visible, and clear and unclear without changing the plan', async () => {
  const schedule = createPaymentPlan([
    { dueDate: '2098-01-01', amount: 25 }, { dueDate: '2098-02-01', amount: 35 }
  ])
  saveDebts([{ id: 77, name: 'Budget plan', type: 'Other', startingBalance: 60, currentBalance: 60,
    interestRate: 0, accountId: 1, paymentHistory: [], paymentSchedule: schedule }])
  synchronizeDebtBills()
  const container = await render(Accounts)
  await click(buttonContaining(container, 'Checking'))
  await click(button(container, 'Add transaction'))
  let dialog = container.querySelector('[role="dialog"]')
  await changeValue(dialog.querySelector('[aria-label="Payee or description"]'), 'Future installment')
  await changeValue(dialog.querySelector('[aria-label="Amount"]'), '25')
  await changeValue(dialog.querySelector('[aria-label="Transaction date"]'), '2098-01-01')
  await changeValue(dialog.querySelector('[aria-label="Link to Debt"]'), '77')
  assert.equal(dialog.querySelector('[aria-label="Debt installment"]').value, '1')
  await submit(dialog.querySelector('form'))
  const transaction = readAccountData().transactions.find(item => item.name === 'Future installment')
  assert.ok(container.querySelector(`[data-transaction-id="${transaction.id}"]`))
  assert.equal(loadDebts()[0].currentBalance, 60)
  assert.equal(transaction.cleared, false)
  assert.equal(getDebtInstallmentProgress(loadDebts()[0], readAccountData().transactions).completed, 0)
  const debtView = await render(Debt)
  await click(debtView.querySelector('[aria-label="Debt row: Budget plan"]'))
  assert.match(debtView.querySelector('[aria-label="Payment History"]').textContent, /Pending/)
  let row = container.querySelector(`[data-transaction-id="${transaction.id}"]`)
  await click(button(row, 'Mark cleared'))
  assert.equal(readAccountData().transactions.find(item => item.id === transaction.id).cleared, true)
  assert.equal(loadDebts()[0].currentBalance, 35)
  assert.equal(getDebtInstallmentProgress(loadDebts()[0], readAccountData().transactions).completed, 1)
  row = container.querySelector(`[data-transaction-id="${transaction.id}"]`)
  await click(button(row, 'Mark pending'))
  assert.equal(readAccountData().transactions.find(item => item.id === transaction.id).cleared, false)
  assert.equal(loadDebts()[0].currentBalance, 60)
  assert.equal(getDebtInstallmentProgress(loadDebts()[0], readAccountData().transactions).completed, 0)
  await click(container.querySelector(`[data-transaction-id="${transaction.id}"]`))
  dialog = container.querySelector('[role="dialog"]')
  await changeValue(dialog.querySelector('[aria-label="Transaction date"]'), '2098-03-01')
  await submit(dialog.querySelector('form'))
  const payment = loadDebts()[0].paymentHistory[0]
  assert.equal(payment.installmentNumber, 1)
  assert.equal(payment.scheduledDueDate, '2098-01-01')
  assert.equal(payment.date, '2098-03-01')
  assert.deepEqual(loadDebts()[0].paymentSchedule, schedule)
  await changeValue(container.querySelector('[aria-label="Date for Future installment"]'), '2098-03-05')
  assert.equal(loadDebts()[0].paymentHistory[0].date, '2098-03-05')
  assert.equal(loadDebts()[0].paymentHistory[0].scheduledDueDate, '2098-01-01')

  await click(button(container, 'Add transaction'))
  dialog = container.querySelector('[role="dialog"]')
  await changeValue(dialog.querySelector('[aria-label="Payee or description"]'), 'Future extra')
  await changeValue(dialog.querySelector('[aria-label="Amount"]'), '10')
  await changeValue(dialog.querySelector('[aria-label="Transaction date"]'), '2098-03-02')
  await changeValue(dialog.querySelector('[aria-label="Link to Debt"]'), '77')
  await submit(dialog.querySelector('form'))
  assert.match(dialog.textContent, /Choose an installment or designate this as an extra payment/)
  await changeValue(dialog.querySelector('[aria-label="Debt installment"]'), 'extra')
  await submit(dialog.querySelector('form'))
  assert.equal(loadDebts()[0].paymentHistory.at(-1).extraPayment, true)
  assert.equal(loadDebts()[0].currentBalance, 60)
})

test('legacy scheduled payment balance review requires confirmation', async () => {
  saveDebts([{ id: 77, name: 'Legacy plan', type: 'Other', startingBalance: 60, currentBalance: 35,
    interestRate: 0, accountId: 1, paymentSchedule: createPaymentPlan([
      { dueDate: '2098-01-01', amount: 25 }, { dueDate: '2098-02-01', amount: 35 }
    ]), paymentHistory: [{ id: 'legacy', transactionId: 9, date: '2098-01-01', total: 25,
      principal: 25, installmentNumber: 1, scheduledDueDate: '2098-01-01' }] }])
  const accountData = readAccountData()
  accountData.transactions.push({ id: 9, accountId: 1, name: 'Legacy payment', amount: -25,
    date: '2098-01-01', cleared: false, linkedDebtId: 77, linkedDebtPaymentId: 'legacy' })
  saveAccountData(accountData.accounts, accountData.transactions)
  const Audit = () => React.createElement(DebtIntegrityAudit, {
    debts: loadDebts(), transactions: readAccountData().transactions, bills: [],
    today: '2097-01-01', onBack: () => {}, onReviewDebt: () => {}, onReviewTransaction: () => {}
  })
  const container = await render(Audit)
  assert.ok(container.querySelector('.debt-audit-card'))
  browser.confirm = () => false
  await click(button(container, 'Mark pending'))
  assert.equal(loadDebts()[0].currentBalance, 35)
  browser.confirm = () => true
  await click(button(container, 'Mark pending'))
  assert.equal(loadDebts()[0].currentBalance, 60)
  assert.equal(loadDebts()[0].paymentHistory[0].status, 'pending')
  assert.equal(readAccountData().transactions.find(item => item.id === 9).cleared, false)
})

test('decimal keypads preserve signed balances and expense amounts without rounding', async () => {
  const container = await render(Accounts)
  await click(button(container, 'Add account'))
  await changeValue(container.querySelector('[aria-label="Account name"]'), 'Signed balance')
  const opening = container.querySelector('[aria-label="Opening balance"]')
  assert.equal(opening.inputMode, 'decimal')
  await changeValue(opening, '123.45')
  await click(button(container, 'Toggle opening balance sign'))
  assert.equal(opening.value, '-123.45')
  await submit(opening.closest('form'))
  assert.equal(readAccountData().accounts.find(account => account.name === 'Signed balance').openingBalance, -123.45)
  await click(button(container, 'Manage accounts'))
  const existing = container.querySelector('[aria-label="Opening balance for Signed balance"]')
  assert.equal(existing.inputMode, 'decimal')
  await click(button(container, 'Toggle opening balance sign for Signed balance'))
  assert.equal(readAccountData().accounts.find(account => account.name === 'Signed balance').openingBalance, 123.45)
  await changeValue(existing, '100.')
  assert.equal(existing.value, '100.')
  await changeValue(existing, '100.05')
  assert.equal(existing.value, '100.05')
  assert.equal(readAccountData().accounts.find(account => account.name === 'Signed balance').openingBalance, 100.05)
  await changeValue(existing, '100.055')
  assert.equal(readAccountData().accounts.find(account => account.name === 'Signed balance').openingBalance, 100.05)
  await changeValue(existing, '100.05')
  await click(button(container, 'Done'))
  await click(buttonContaining(container, 'Checking'))
  await click(button(container, 'Add transaction'))
  const form = container.querySelector('[role="dialog"] form')
  const amount = form.querySelector('[aria-label="Amount"]')
  assert.equal(amount.inputMode, 'decimal')
  assert.equal(amount.hasAttribute('min'), false)
  await changeValue(form.querySelector('[aria-label="Payee or description"]'), 'Decimal expense')
  await changeValue(form.querySelector('[aria-label="Transaction type"]'), 'expense')
  await changeValue(amount, '-12.34')
  await submit(form)
  assert.equal(readAccountData().transactions.find(transaction => transaction.name === 'Decimal expense').amount, -12.34)
})

test('bill day fields use integer keypads while amounts use decimal keypads', async () => {
  const container = await render(Bills)
  await click(button(container, 'Add bill'))
  const form = container.querySelector('form')
  assert.equal(form.querySelector('[aria-label="Amount"]').inputMode, 'decimal')
  assert.equal(form.querySelector('[aria-label="Bill name"]').inputMode, '')
  await changeValue(form.querySelector('[aria-label="Frequency"]'), 'twice-monthly')
  for (const label of ['First day of month', 'Second day of month']) {
    assert.equal(form.querySelector(`[aria-label="${label}"]`).inputMode, 'numeric')
  }
})

test('Debt card opens read-only details and Edit Debt opens the compact form', async () => {
  const nextPaymentDue = shiftDate(localDate(), 1)
  browser.localStorage.setItem('money-honey-debts', JSON.stringify({
    version: 1,
    debts: [{
      id: 21,
      name: 'Student loan',
      type: 'Personal Loan',
      startingBalance: 1000,
      currentBalance: 700,
      interestRate: 4.5,
      minimumPayment: 75,
      nextPaymentDue,
      paymentHistory: []
    }]
  }))
  const container = await render(Debt)
  const card = container.querySelector('[aria-label="Debt row: Student loan"]')
  assert.match(card.textContent, /Personal Loan/)
  assert.match(card.textContent, /\$700\.00/)
  assert.match(card.textContent, /\$75\.00/)
  assert.match(card.textContent, new RegExp(displayDate(nextPaymentDue)))
  assert.match(card.textContent, /70% left/)
  assert.equal(card.querySelector('[role="progressbar"]').getAttribute('aria-valuenow'), '30')

  await click(card)
  const details = container.querySelector('[aria-label="Student loan debt details"]')
  assert.ok(details)
  assert.equal(container.querySelector('[aria-label="Edit debt form"]'), null)
  assert.match(details.textContent, /Outstanding Balance/)
  assert.match(details.textContent, /Starting Balance/)
  assert.match(details.textContent, /Minimum Payment/)
  assert.match(details.textContent, /Next Payment Due/)
  assert.match(details.textContent, /Payoff Progress/)
  assert.doesNotMatch(details.textContent, /Percentage remaining/)
  assert.equal(details.querySelector('[role="progressbar"]').getAttribute('aria-valuenow'), '30')
  assert.match(details.textContent, /4\.5%/)
  assert.match(details.textContent, /No verified cleared payments/)
  assert.equal(details.querySelectorAll('button').length, 2)

  await click(button(details, 'Edit Debt'))
  const form = container.querySelector('[aria-label="Edit debt form"] form')
  assert.ok(form)
  assert.equal(form.querySelector('h3'), null)
  assert.equal(form.textContent.includes('Payment History'), false)
  assert.equal(form.querySelector('[aria-label="Next Payment Due"]').type, 'date')
  assert.equal(form.querySelectorAll('input[type="number"]').length, 0)
  assert.equal(form.querySelector('[aria-label="Current balance · amount still owed"]').inputMode, 'decimal')
})

test('Edit Debt postpones a saved installment only after confirmation and previews following dates', async t => {
  const previousConfirm = browser.confirm
  t.after(() => { browser.confirm = previousConfirm })
  seedData()
  const firstDate = shiftDate(localDate(), 5)
  const paymentSchedule = scheduleFromForm({
    ...createRecurringSchedule('biweekly', firstDate),
    totalInstallments: 3,
    completedInstallments: 0,
    remainingTotal: 75,
    installmentAmount: 25
  }, firstDate)
  saveDebts([{
    id: 44, name: 'Provider plan', type: 'Other', startingBalance: 75, currentBalance: 75,
    minimumPayment: 25, interestRate: 0, paymentHistory: [], paymentSchedule
  }])
  synchronizeDebtBills()
  const container = await render(Debt)
  await click(container.querySelector('[aria-label="Debt row: Provider plan"]'))
  await click(button(container.querySelector('[aria-label="Provider plan debt details"]'), 'Edit Debt'))
  const form = container.querySelector('[aria-label="Edit debt form"] form')
  const section = [...form.querySelectorAll('details')].find(item =>
    item.querySelector('summary')?.textContent === 'Postpone Payment'
  )
  assert.ok(section)
  assert.equal(section.querySelector('[aria-label="Payment Frequency"]'), null)
  const newDate = shiftDate(firstDate, 13)
  await changeValue(section.querySelector('[aria-label="New Payment Date"]'), newDate)
  assert.match(section.textContent, new RegExp(`${displayDate(firstDate)} → ${displayDate(newDate)}`))
  assert.match(section.textContent, new RegExp(`${displayDate(shiftDate(firstDate, 14))} → ${displayDate(shiftDate(newDate, 14))}`))

  const before = JSON.parse(localStorage.getItem('money-honey-debts'))
  browser.confirm = () => false
  await click(button(section, 'Confirm Postponement'))
  assert.deepEqual(JSON.parse(localStorage.getItem('money-honey-debts')), before)

  browser.confirm = () => true
  await click(button(section, 'Confirm Postponement'))
  const after = JSON.parse(localStorage.getItem('money-honey-debts')).debts[0]
  assert.equal(after.currentBalance, 75)
  assert.equal(after.paymentSchedule.frequency, 'biweekly')
  assert.equal(after.paymentSchedule.dateAdjustments.find(item => item.scheduleIndex === 0).dueDate, newDate)
  assert.equal(after.paymentSchedule.dateAdjustments.find(item => item.scheduleIndex === 1).dueDate, shiftDate(newDate, 14))
  assert.deepEqual(after.paymentSchedule.dateAdjustments.map(item => item.dueDate), [
    newDate, shiftDate(newDate, 14), shiftDate(newDate, 28)
  ])

  await changeValue(form.querySelector('[aria-label="Payment Frequency"]'), 'weekly')
  assert.equal(form.querySelector('[aria-label="Payment Frequency"]').value, 'weekly')
  await submit(form)
  const frequencyEdited = JSON.parse(localStorage.getItem('money-honey-debts')).debts[0]
  assert.equal(frequencyEdited.paymentSchedule.frequency, 'weekly')
  assert.equal(frequencyEdited.paymentSchedule.totalInstallments, 3)
  assert.equal(frequencyEdited.paymentSchedule.completedInstallments, 0)
  assert.equal(frequencyEdited.paymentSchedule.installmentAmount, 25)
  assert.equal(frequencyEdited.paymentSchedule.remainingTotal, 75)
  assert.equal(getDebtScheduledPayments(frequencyEdited).length, 3)
  assert.deepEqual(getDebtScheduledPayments(frequencyEdited).map(item => item.amount), [25, 25, 25])
  assert.equal(frequencyEdited.paymentSchedule.dateAdjustments.find(item => item.scheduleIndex === 0).dueDate, newDate)
  assert.deepEqual(frequencyEdited.paymentSchedule.dateAdjustments.map(item => item.dueDate), [
    newDate, shiftDate(newDate, 14), shiftDate(newDate, 28)
  ])
  const bill = JSON.parse(localStorage.getItem('money-honey-bills')).bills.find(item => item.debtId === 44)
  assert.deepEqual(getBillOccurrencesInRange([bill], firstDate, shiftDate(firstDate, 60))
    .slice(0, 3).map(item => item.dueDate), [
    newDate, shiftDate(newDate, 14), shiftDate(newDate, 28)
  ])
})

test('Edit Debt confirms and persists the three custom-plan postponements without changing installment identities', async t => {
  const previousConfirm = browser.confirm
  t.after(() => { browser.confirm = previousConfirm })
  seedData()
  const paymentSchedule = createPaymentPlan([
    { dueDate: '2026-12-21', amount: 79.50, installmentNumber: 3 },
    { dueDate: '2027-01-06', amount: 79.50, installmentNumber: 1 },
    { dueDate: '2027-01-22', amount: 79.49, installmentNumber: 2 }
  ])
  saveDebts([{
    id: 47, name: 'PayPal - Dyson', type: 'Other', startingBalance: 402.77, currentBalance: 238.49,
    minimumPayment: 79.50, interestRate: 0, paymentHistory: [], paymentSchedule
  }])
  synchronizeDebtBills()
  const billId = loadDebts(browser.localStorage)[0].billId
  const paymentHistory = paymentSchedule.installments.map(row => {
    const transactionId = 800 + row.installmentNumber
    const billOccurrenceId = `bill:${billId}:${row.scheduledDate}`
    return {
      id: `payment-${row.installmentNumber}`,
      sequence: row.installmentNumber,
      transactionId,
      date: row.scheduledDate,
      total: row.amount,
      principal: row.amount,
      interest: 0,
      fees: 0,
      status: 'scheduled',
      installmentNumber: row.installmentNumber,
      scheduledDueDate: row.scheduledDate,
      billOccurrenceId
    }
  })
  saveDebts([{ ...loadDebts(browser.localStorage)[0], paymentHistory }])
  const transactions = paymentSchedule.installments.map(row => {
    const transactionId = 800 + row.installmentNumber
    const billOccurrenceId = `bill:${billId}:${row.scheduledDate}`
    return {
      id: transactionId,
      accountId: 1,
      name: 'PayPal - Dyson',
      amount: -row.amount,
      date: row.scheduledDate,
      cleared: false,
      linkedDebtId: 47,
      linkedDebtPaymentId: `payment-${row.installmentNumber}`,
      debtPaymentStatus: 'scheduled',
      linkedBillOccurrenceId: billOccurrenceId,
      linkedOccurrenceType: 'bill',
      linkedOccurrenceId: billOccurrenceId,
      transactionType: 'debt-payment'
    }
  })
  saveAccountData([{ id: 1, name: 'Checking', openingBalance: 1000 }], transactions)
  const savedBills = JSON.parse(localStorage.getItem('money-honey-bills'))
  saveBillData({
    ...savedBills,
    bills: [...savedBills.bills, {
      id: 99, name: 'Afterpay', amount: 97.50, dueDate: '2027-01-14',
      frequency: 'one-time', paymentHistory: []
    }]
  })

  const container = await render(Debt)
  await click(container.querySelector('[aria-label="Debt row: PayPal - Dyson"]'))
  await click(button(container.querySelector('[aria-label="PayPal - Dyson debt details"]'), 'Edit Debt'))
  const form = container.querySelector('[aria-label="Edit debt form"] form')
  const section = [...form.querySelectorAll('details')].find(item =>
    item.querySelector('summary')?.textContent === 'Postpone Payment'
  )
  const preview = section.querySelector('[aria-label="Postponement preview"]')

  assert.equal(form.querySelector('[aria-label="Generated schedule frequency"]'), null)
  assert.equal(form.querySelector('[aria-label="Number of payments"]'), null)
  await changeValue(section.querySelector('[aria-label="New Payment Date"]'), '2027-01-14')
  assert.match(preview.textContent, /Payment 3 · Dec 21, 2026 → Jan 14, 2027 · \$79\.50/)
  assert.match(preview.textContent, /Payment 1 · Jan 6, 2027 → Jan 30, 2027 · \$79\.50/)
  assert.match(preview.textContent, /Payment 2 · Jan 22, 2027 → Feb 15, 2027 · \$79\.49/)
  assert.equal(section.querySelector('[role="status"]'), null)

  const confirmButton = button(section, 'Confirm Postponement')
  assert.equal(confirmButton.disabled, false)
  browser.confirm = () => true
  await click(confirmButton)

  const updatedDebt = loadDebts(browser.localStorage).find(debt => debt.id === 47)
  const updatedRows = getDebtScheduledPayments(updatedDebt)
  assert.equal(updatedDebt.paymentSchedule.frequency, 'explicit')
  assert.equal(updatedRows.length, 3)
  assert.deepEqual(updatedRows.map(row => [row.dueDate, row.amount, row.installmentNumber]), [
    ['2027-01-14', 79.50, 3],
    ['2027-01-30', 79.50, 1],
    ['2027-02-15', 79.49, 2]
  ])
  assert.equal(updatedDebt.currentBalance, 238.49)

  const updatedTransactions = readAccountData().transactions
  assert.deepEqual(updatedTransactions.map(transaction => [
    transaction.id,
    transaction.date,
    transaction.amount,
    transaction.linkedDebtId,
    transaction.linkedDebtPaymentId,
    transaction.cleared
  ]), [
    [803, '2027-01-14', -79.50, 47, 'payment-3', false],
    [801, '2027-01-30', -79.50, 47, 'payment-1', false],
    [802, '2027-02-15', -79.49, 47, 'payment-2', false]
  ])

  const updatedBill = JSON.parse(localStorage.getItem('money-honey-bills')).bills.find(bill => bill.debtId === 47)
  assert.deepEqual(getBillOccurrencesInRange([updatedBill], '2026-12-21', '2027-02-15', updatedTransactions)
    .map(occurrence => [occurrence.dueDate, occurrence.amount]), [
    ['2027-01-14', 79.50],
    ['2027-01-30', 79.50],
    ['2027-02-15', 79.49]
  ])
  assert.match(section.textContent, /Payment date updated/)
})

test('Edit Debt surfaces a clear error when a debt changes before postponement confirmation', async t => {
  const previousConfirm = browser.confirm
  t.after(() => { browser.confirm = previousConfirm })
  seedData()
  const firstDate = '2026-12-21'
  const schedule = createPaymentPlan([
    { dueDate: firstDate, amount: 25 },
    { dueDate: '2027-01-06', amount: 25 }
  ])
  saveDebts([{
    id: 48, name: 'Stale plan', type: 'Other', startingBalance: 50, currentBalance: 50,
    minimumPayment: 25, interestRate: 0, paymentHistory: [], paymentSchedule: schedule
  }])
  synchronizeDebtBills()
  const container = await render(Debt)
  await click(container.querySelector('[aria-label="Debt row: Stale plan"]'))
  await click(button(container.querySelector('[aria-label="Stale plan debt details"]'), 'Edit Debt'))
  const form = container.querySelector('[aria-label="Edit debt form"] form')
  const section = [...form.querySelectorAll('details')].find(item =>
    item.querySelector('summary')?.textContent === 'Postpone Payment'
  )
  await changeValue(section.querySelector('[aria-label="New Payment Date"]'), '2027-01-14')

  browser.confirm = () => true
  const savedData = JSON.parse(localStorage.getItem('money-honey-debts'))
  savedData.debts[0].currentBalance = 49
  localStorage.setItem('money-honey-debts', JSON.stringify(savedData))
  await click(button(section, 'Confirm Postponement'))

  assert.match(section.textContent,
    /Unable to postpone payment: This debt changed while you were reviewing/)
  assert.equal(loadDebts(browser.localStorage)[0].paymentSchedule.dateAdjustments?.length ?? 0, 0)
  assert.equal(loadDebts(browser.localStorage)[0].currentBalance, 49)
})

test('Edit Debt saves a manually entered remaining count and previews only that many recurring payments', async () => {
  seedData()
  const firstDate = shiftDate(localDate(), 5)
  saveDebts([{
    id: 45, name: 'Existing PayPal plan', type: 'Other', startingBalance: 120, currentBalance: 120,
    minimumPayment: 25, interestRate: 0, paymentHistory: [],
    paymentSchedule: scheduleFromForm(createRecurringSchedule('monthly', firstDate), firstDate)
  }])
  synchronizeDebtBills()
  const transactionsBefore = readAccountData().transactions
  const container = await render(Debt)
  await click(container.querySelector('[aria-label="Debt row: Existing PayPal plan"]'))
  await click(button(container.querySelector('[aria-label="Existing PayPal plan debt details"]'), 'Edit Debt'))
  const form = container.querySelector('[aria-label="Edit debt form"] form')
  const countField = form.querySelector('[aria-label="Remaining Installments"]')
  assert.ok(countField)
  assert.equal(countField.value, '')

  await changeValue(countField, '1')
  assert.equal(loadDebts(browser.localStorage)[0].paymentSchedule.totalInstallments, null)
  await submit(form)

  const saved = loadDebts(browser.localStorage)[0]
  assert.equal(saved.paymentSchedule.frequency, 'monthly')
  assert.equal(saved.paymentSchedule.totalInstallments, 1)
  assert.equal(saved.paymentSchedule.completedInstallments, 0)
  assert.equal(saved.paymentSchedule.remainingTotal, null)
  assert.equal(saved.minimumPayment, 25)
  assert.equal(saved.currentBalance, 120)
  assert.equal(getDebtScheduledPayments(saved).length, 1)
  assert.equal(saved.paymentHistory.length, 0)
  assert.deepEqual(readAccountData().transactions, transactionsBefore)

  await click(container.querySelector('[aria-label="Debt row: Existing PayPal plan"]'))
  await click(button(container.querySelector('[aria-label="Existing PayPal plan debt details"]'), 'Edit Debt'))
  const editForm = container.querySelector('[aria-label="Edit debt form"] form')
  const section = [...editForm.querySelectorAll('details')].find(item =>
    item.querySelector('summary')?.textContent === 'Postpone Payment'
  )
  const paymentSelect = section.querySelector('[aria-label="Payment to Postpone"]')
  assert.equal(paymentSelect.options.length, 1)
  const replacementDate = shiftDate(firstDate, 2)
  await changeValue(section.querySelector('[aria-label="New Payment Date"]'), replacementDate)
  assert.match(section.textContent, new RegExp(`${displayDate(firstDate)} → ${displayDate(replacementDate)}`))
  assert.doesNotMatch(section.textContent, /Plus \d+ more scheduled payments/)
})

test('Edit Debt does not clear a saved completion baseline when the remaining count is cleared', async () => {
  seedData()
  const firstDate = shiftDate(localDate(), 5)
  saveDebts([{
    id: 46, name: 'Counted recurring plan', type: 'Other', startingBalance: 120, currentBalance: 120,
    minimumPayment: 25, interestRate: 0, paymentHistory: [],
    paymentSchedule: {
      ...createRecurringSchedule('monthly', firstDate),
      totalInstallments: 2,
      completedInstallments: 1,
      remainingTotal: null,
      installmentAmount: null
    }
  }])
  synchronizeDebtBills()
  const container = await render(Debt)
  await click(container.querySelector('[aria-label="Debt row: Counted recurring plan"]'))
  await click(button(container.querySelector('[aria-label="Counted recurring plan debt details"]'), 'Edit Debt'))
  const form = container.querySelector('[aria-label="Edit debt form"] form')
  const countField = form.querySelector('[aria-label="Remaining Installments"]')

  assert.equal(countField.value, '1')
  await changeValue(countField, '')
  assert.equal(countField.value, '1')
  await submit(form)

  const saved = loadDebts(browser.localStorage)[0]
  assert.equal(saved.paymentSchedule.totalInstallments, 2)
  assert.equal(saved.paymentSchedule.completedInstallments, 1)
  assert.equal(saved.currentBalance, 120)
})

test('linked debt bill payment immediately advances next due date and keeps scheduled and actual dates distinct', async () => {
  seedData({ recurring: true })
  const scheduledDueDate = localDate()
  const actualPaymentDate = shiftDate(scheduledDueDate, -1)
  const nextDueDate = nextMonthlyDate(scheduledDueDate)
  const savedBills = JSON.parse(browser.localStorage.getItem('money-honey-bills'))
  savedBills.bills[0] = {
    ...savedBills.bills[0],
    name: 'Auto loan',
    amount: 24,
    dueDate: scheduledDueDate,
    frequency: 'monthly',
    debtId: 8,
    debtManaged: true
  }
  browser.localStorage.setItem('money-honey-bills', JSON.stringify(savedBills))
  browser.localStorage.setItem('money-honey-debts', JSON.stringify({
    version: 1,
    debts: [{
      id: 8,
      name: 'Auto loan',
      type: 'Auto Loan',
      startingBalance: 200,
      currentBalance: 100,
      interestRate: 0,
      minimumPayment: 24,
      nextPaymentDue: scheduledDueDate,
      paymentCalculationMethod: 'principal-only',
      billId: 1,
      paymentHistory: []
    }]
  }))

  const debtContainer = await render(Debt)
  const debtRow = debtContainer.querySelector('[aria-label="Debt row: Auto loan"]')
  assert.match(debtRow.textContent, /Due Today/)

  const billsContainer = await render(Bills)
  await click(button(billsContainer, 'Pay Auto loan'))
  const paymentDialog = billsContainer.querySelector('[role="dialog"]')
  await changeValue(paymentDialog.querySelector('[aria-label="Actual payment date"]'), actualPaymentDate)
  await click(button(paymentDialog, 'Confirm'))

  const updatedDebt = JSON.parse(browser.localStorage.getItem('money-honey-debts')).debts[0]
  const updatedBills = JSON.parse(browser.localStorage.getItem('money-honey-bills')).bills
  assert.equal(updatedDebt.paymentHistory[0].date, actualPaymentDate)
  assert.equal(updatedDebt.paymentHistory[0].scheduledDueDate, scheduledDueDate)
  assert.equal(updatedBills.find(bill => bill.id === 1).dueDate, scheduledDueDate)
  assert.match(debtRow.textContent, new RegExp(`Due ${displayDate(nextDueDate)}`))
  assert.doesNotMatch(debtRow.textContent, /Past Due/)

  await click(debtRow)
  const details = debtContainer.querySelector('[aria-label="Auto loan debt details"]')
  assert.match(details.textContent, new RegExp(`Next Payment Due${displayDate(nextDueDate)}`))
  assert.match(details.textContent, new RegExp(displayDate(actualPaymentDate)))
  const paymentHistory = details.querySelector('h3 + div')
  assert.match(paymentHistory.textContent, new RegExp(`${displayDate(actualPaymentDate)}.*\\$24\\.00.*Pending`))
  assert.doesNotMatch(paymentHistory.textContent, /Paid |Due |Money Honey|Bills \/ Accounts/)

  await click(billsContainer.querySelector('[aria-label="Show Completed"]'))
  await click(button(billsContainer, 'Paid Auto loan'))
  assert.match(debtRow.textContent, /Due Today/)
  assert.doesNotMatch(debtRow.textContent, /Past Due/)
  assert.equal(readAccountData().transactions.length, 0)
})

test('Debt card and details show the oldest unpaid overdue installment and combined overdue amount', async () => {
  seedData({ recurring: true })
  const today = localDate()
  const firstDueDate = shiftDate(today, -75)
  const savedBills = JSON.parse(browser.localStorage.getItem('money-honey-bills'))
  savedBills.bills[0] = {
    ...savedBills.bills[0],
    name: 'Auto loan',
    amount: 24,
    dueDate: firstDueDate,
    frequency: 'monthly',
    debtId: 8,
    debtManaged: true
  }
  browser.localStorage.setItem('money-honey-bills', JSON.stringify(savedBills))
  browser.localStorage.setItem('money-honey-debts', JSON.stringify({
    version: 1,
    debts: [{
      id: 8,
      name: 'Auto loan',
      type: 'Auto Loan',
      startingBalance: 200,
      currentBalance: 100,
      interestRate: 0,
      minimumPayment: 24,
      nextPaymentDue: firstDueDate,
      paymentCalculationMethod: 'principal-only',
      billId: 1,
      paymentHistory: []
    }]
  }))

  const container = await render(Debt)
  const debtRow = container.querySelector('[aria-label="Debt row: Auto loan"]')
  const overdueIndicator = [...debtRow.querySelectorAll('span')]
    .find(element => element.textContent.includes('Past Due'))
  assert.ok(overdueIndicator)
  assert.match(overdueIndicator.textContent, new RegExp(`Past Due since ${displayDate(firstDueDate)}`))
  assert.match(overdueIndicator.textContent, /\$72\.00 overdue/)

  await click(debtRow)
  const details = container.querySelector('[aria-label="Auto loan debt details"]')
  const detailStatus = details.querySelector('[role="status"]')
  assert.ok(detailStatus)
  assert.match(detailStatus.textContent, new RegExp(`Past Due since ${displayDate(firstDueDate)}`))
  assert.match(detailStatus.textContent, /\$72\.00 overdue/)
})

test('skipping one debt installment hides it from default List, updates debt due date, and can be undone', async () => {
  seedData({ recurring: true })
  const scheduledDueDate = localDate()
  const nextDueDate = nextMonthlyDate(scheduledDueDate)
  const savedBills = JSON.parse(browser.localStorage.getItem('money-honey-bills'))
  savedBills.bills[0] = {
    ...savedBills.bills[0],
    name: 'Auto loan',
    amount: 24,
    dueDate: scheduledDueDate,
    frequency: 'monthly',
    debtId: 8,
    debtManaged: true
  }
  browser.localStorage.setItem('money-honey-bills', JSON.stringify(savedBills))
  browser.localStorage.setItem('money-honey-debts', JSON.stringify({
    version: 1,
    debts: [{
      id: 8,
      name: 'Auto loan',
      type: 'Auto Loan',
      startingBalance: 200,
      currentBalance: 100,
      interestRate: 0,
      minimumPayment: 24,
      nextPaymentDue: scheduledDueDate,
      paymentCalculationMethod: 'principal-only',
      billId: 1,
      paymentHistory: []
    }]
  }))

  const debtContainer = await render(Debt)
  const debtRow = debtContainer.querySelector('[aria-label="Debt row: Auto loan"]')
  const billsContainer = await render(Bills)
  const billRow = billsContainer.querySelector('[aria-label="Bill row: Auto loan"]')
  assert.ok(billRow)
  assert.equal([...billRow.querySelectorAll('button')].some(item =>
    item.textContent.includes('Skip')
  ), false)
  await click(billRow)
  let editDialog = billsContainer.querySelector('[role="dialog"]')
  assert.ok(button(editDialog, 'Skip This Payment'))

  let confirmation = ''
  browser.confirm = message => {
    confirmation = message
    return false
  }
  await click(button(editDialog, 'Skip This Payment'))
  assert.match(confirmation, new RegExp(displayDate(scheduledDueDate)))
  assert.match(confirmation, /\$24\.00/)
  assert.match(confirmation, /internal planning status/)
  assert.equal(JSON.parse(browser.localStorage.getItem('money-honey-bills')).bills[0].paymentHistory.length, 0)

  browser.confirm = () => true
  await click(button(editDialog, 'Skip This Payment'))
  assert.ok(button(editDialog, 'Undo Skip'))
  const skippedDate = displayDate(scheduledDueDate)
  const visibleBillRows = [...billsContainer.querySelectorAll('[aria-label="Bill row: Auto loan"]')]
  assert.ok(visibleBillRows.every(row => !row.textContent.includes(skippedDate)))
  assert.match(debtRow.textContent, new RegExp(`Due ${displayDate(nextDueDate)}`))
  assert.doesNotMatch(debtRow.textContent, /Past Due/)

  let data = JSON.parse(browser.localStorage.getItem('money-honey-bills'))
  const bill = data.bills.find(item => item.id === 1)
  assert.equal(bill.dueDate, scheduledDueDate)
  assert.equal(bill.paymentHistory.length, 1)
  assert.equal(bill.paymentHistory[0].skipped, true)
  assert.equal(readAccountData().transactions.length, 0)
  assert.equal(JSON.parse(browser.localStorage.getItem('money-honey-debts')).debts[0].currentBalance, 100)

  await click(button(editDialog, 'Cancel'))
  await click(debtRow)
  let debtDetails = debtContainer.querySelector('[aria-label="Auto loan debt details"]')
  let paymentHistory = debtDetails.querySelector('[aria-label="Payment History"]')
  assert.equal(paymentHistory.children.length, 1)
  assert.match(paymentHistory.textContent, /No verified cleared payments/)
  assert.doesNotMatch(paymentHistory.textContent, /Restored|Skip undone|Scheduled/)
  await click(debtRow)
  await click(button(billsContainer, 'Calendar'))
  const calendarOccurrence = billsContainer.querySelector('[aria-label="Bill row: Auto loan"]')
  assert.ok(calendarOccurrence)
  assert.match(calendarOccurrence.textContent, /Skipped/)
  assert.equal([...calendarOccurrence.querySelectorAll('button')].some(item =>
    item.textContent.includes('Skip')
  ), false)
  await click(calendarOccurrence)
  editDialog = billsContainer.querySelector('[role="dialog"]')
  assert.ok(button(editDialog, 'Undo Skip'))
  await click(button(editDialog, 'Cancel'))

  await click(button(billsContainer, 'List'))
  await click(billsContainer.querySelector('[aria-label="Show Completed"]'))
  const completedRow = billsContainer.querySelector('[aria-label="Bill row: Auto loan"]')
  assert.ok(completedRow)
  assert.match(completedRow.textContent, /Skipped/)
  await click(completedRow)
  editDialog = billsContainer.querySelector('[role="dialog"]')
  await click(button(editDialog, 'Undo Skip'))

  assert.match(debtRow.textContent, /Due Today/)
  assert.doesNotMatch(debtRow.textContent, /Past Due/)
  assert.equal(readAccountData().transactions.length, 0)
  data = JSON.parse(browser.localStorage.getItem('money-honey-bills'))
  assert.equal(data.bills[0].paymentHistory.length, 2)
  assert.equal(data.bills[0].paymentHistory[1].skipped, false)
  assert.equal(data.bills[0].dueDate, scheduledDueDate)
  await click(debtRow)
  debtDetails = debtContainer.querySelector('[aria-label="Auto loan debt details"]')
  paymentHistory = debtDetails.querySelector('[aria-label="Payment History"]')
  assert.equal(paymentHistory.children.length, 1)
  assert.match(paymentHistory.textContent, /No verified cleared payments/)
  assert.doesNotMatch(paymentHistory.textContent, /Skipped|Restored|Skip undone/)
})

test('editing a legacy credit card adds metadata without reinterpreting names, balances or history', async () => {
  const legacy = {
    id: 8, name: 'E Visa 0042', type: 'Credit Card', startingBalance: 2000, currentBalance: 1500.25,
    paymentHistory: [{ id: 'old-payment', total: 499.75, principal: 499.75, date: localDate() }]
  }
  browser.localStorage.setItem('money-honey-debts', JSON.stringify({ version: 1, debts: [legacy] }))
  const accountsBefore = browser.localStorage.getItem('money-honey-account-data')
  const container = await render(Debt)
  const row = () => container.querySelector('[aria-label="Debt row: E Visa 0042"]')
  assert.doesNotMatch(row().textContent, /••/)
  await click(row())
  await click(button(container, 'Edit Debt'))
  let form = container.querySelector('form')
  assert.equal(form.querySelector('[aria-label="Starting balance · original amount borrowed or owed"]'), null)
  assert.equal(form.querySelector('[aria-label="Credit Limit"]').value, '')
  assert.equal(form.querySelector('[aria-label="Account Last 4 Digits"]').value, '')
  assert.equal(form.querySelector('[aria-label="Assigned To"]').value, '')
  assert.deepEqual([...form.querySelector('[aria-label="Assigned To"]').options].map(option => option.value), ['', 'E', 'R', 'Joint'])
  assert.equal(form.querySelector('[aria-label="Custom Assignee"]'), null)
  const last4 = form.querySelector('[aria-label="Account Last 4 Digits"]')
  assert.equal(last4.type, 'text')
  assert.equal(last4.inputMode, 'numeric')
  await changeValue(last4, '012')
  await submit(form)
  assert.match(form.textContent, /exactly four digits/)
  await changeValue(last4, '0012')
  await changeValue(form.querySelector('[aria-label="Credit Limit"]'), '5000')
  await click(button(form, 'Manage Assignees'))
  const manager = container.querySelector('[aria-label="Manage Assignees"]')
  await changeValue(manager.querySelector('[aria-label="New assignee name"]'), 'Household')
  await submit(manager.querySelector('form'))
  await click(button(manager, 'Done'))
  form = container.querySelector('form')
  assert.equal(form.querySelector('[aria-label="Debt name"]').value, 'E Visa 0042')
  assert.equal(form.querySelector('[aria-label="Credit Limit"]').value, '5000')
  await changeValue(form.querySelector('[aria-label="Assigned To"]'), 'Household')
  await submit(form)
  const saved = JSON.parse(browser.localStorage.getItem('money-honey-debts')).debts[0]
  assert.equal(saved.name, legacy.name)
  assert.equal(saved.startingBalance, 2000)
  assert.equal(saved.currentBalance, 1500.25)
  assert.deepEqual(saved.paymentHistory, legacy.paymentHistory)
  assert.equal(saved.accountLast4, '0012')
  assert.equal(saved.creditLimit, 5000)
  assert.equal(saved.assignedTo, 'Household')
  assert.equal(Object.hasOwn(saved, 'customAssignee'), false)
  assert.match(row().textContent, /••0012.*Household/)
  await click(row())
  assert.match(container.querySelector('[role="dialog"]').textContent, /Available Credit\$3,499\.75/)
  assert.match(container.querySelector('[role="dialog"]').textContent, /Account Last 4 Digits••0012/)
  await click(button(container, 'Edit Debt'))
  form = container.querySelector('form')
  await changeValue(form.querySelector('[aria-label="Credit Limit"]'), '6000')
  await changeValue(form.querySelector('[aria-label="Assigned To"]'), '')
  await changeValue(form.querySelector('[aria-label="Account Last 4 Digits"]'), '')
  await submit(form)
  assert.doesNotMatch(row().textContent, /Household|••/)
  assert.equal(JSON.parse(browser.localStorage.getItem('money-honey-debts')).debts[0].startingBalance, 2000)
  assert.equal(browser.localStorage.getItem('money-honey-account-data'), accountsBefore)
})

test('assignee manager renames defaults, rejects duplicates, confirms affected counts, and persists deletion', async () => {
  const debts = [
    { id: 1, name: 'Active', startingBalance: 1000, currentBalance: 800, assignedTo: 'E', paymentHistory: [{ id: 'payment', total: 200, principal: 200 }] },
    { id: 2, name: 'Archived', startingBalance: 500, currentBalance: 400, assignedTo: 'E', archived: true, paymentHistory: [] },
    { id: 3, name: 'Unassigned', startingBalance: 300, currentBalance: 100, paymentHistory: [] }
  ]
  browser.localStorage.setItem('money-honey-debts', JSON.stringify({ version: 1, debts }))
  const otherKeys = ['money-honey-account-data', 'money-honey-bills']
  const before = otherKeys.map(key => browser.localStorage.getItem(key))
  let container = await render(Debt)
  assert.equal([...container.querySelectorAll('button')].some(item => item.textContent === 'Manage Assignees'), false)
  await openManualDebt(container)
  const form = container.querySelector('[aria-label="Add debt form"] form')
  const initialSelect = form.querySelector('[aria-label="Assigned To"]')
  const manageButton = button(form, 'Manage Assignees')
  assert.equal(initialSelect.value, '')
  assert.equal(initialSelect.closest('label').nextElementSibling, manageButton)
  const draft = {
    'Debt name': 'Draft card',
    'Account Last 4 Digits': '0012',
    'Credit Limit': '5000.25',
    'Current balance · amount still owed': '800.15',
    'Interest rate · annual percentage (optional)': '4.5',
    'Minimum payment · amount due each cycle (optional)': '99.25',
    'Next Payment Due': localDate()
  }
  for (const [label, value] of Object.entries(draft)) {
    await changeValue(form.querySelector(`[aria-label="${label}"]`), value)
  }
  await click(manageButton)
  let manager = container.querySelector('[aria-label="Manage Assignees"]')
  await click(button(manager, 'Rename assignee E'))
  await changeValue(manager.querySelector('[aria-label="Assignee name"]'), 'Primary')
  await submit(manager.querySelector('form'))
  assert.equal(manager.querySelector('[aria-label="Rename assignee E"]'), null)
  assert.ok(manager.querySelector('[aria-label="Rename assignee Primary"]'))
  assert.match(container.querySelector('[aria-label="Debt row: Active"]').textContent, /Primary/)
  const renamed = JSON.parse(browser.localStorage.getItem('money-honey-debts')).debts
  assert.deepEqual(renamed, debts.map(debt => debt.assignedTo === 'E' ? { ...debt, assignedTo: 'Primary' } : debt))
  const afterRename = browser.localStorage.getItem('money-honey-debts')
  await changeValue(manager.querySelector('[aria-label="New assignee name"]'), ' primary ')
  await submit(manager.querySelector('form'))
  assert.match(manager.querySelector('[role="alert"]').textContent, /already exists/)
  assert.equal(browser.localStorage.getItem('money-honey-debts'), afterRename)
  let confirmation = ''
  browser.confirm = message => { confirmation = message; return false }
  await click(button(manager, 'Delete assignee Primary'))
  assert.match(confirmation, /2 debts will be set to Unassigned/)
  assert.match(confirmation, /No debts, balances, or payment histories/)
  assert.equal(browser.localStorage.getItem('money-honey-debts'), afterRename)
  browser.confirm = () => true
  await click(button(manager, 'Delete assignee Primary'))
  const cleared = JSON.parse(browser.localStorage.getItem('money-honey-debts')).debts
  assert.deepEqual(cleared, renamed.map(debt => debt.assignedTo === 'Primary' ? { ...debt, assignedTo: '' } : debt))
  await click(button(manager, 'Delete assignee R'))
  await click(button(manager, 'Delete assignee Joint'))
  assert.match(manager.textContent, /No assignees/)
  await click(button(manager, 'Done'))
  const returnedForm = container.querySelector('[aria-label="Add debt form"] form')
  for (const [label, value] of Object.entries(draft)) {
    assert.equal(returnedForm.querySelector(`[aria-label="${label}"]`).value, value)
  }
  assert.equal(returnedForm.querySelector('[aria-label="Assigned To"]').value, '')
  container = await reload(Debt, container)
  assert.equal([...container.querySelectorAll('button')].some(item => item.textContent === 'Manage Assignees'), false)
  await openManualDebt(container)
  const select = container.querySelector('[aria-label="Assigned To"]')
  assert.deepEqual([...select.options].map(option => option.value), [''])
  assert.equal(select.value, '')
  await click(button(container.querySelector('form'), 'Manage Assignees'))
  manager = container.querySelector('[aria-label="Manage Assignees"]')
  await changeValue(manager.querySelector('[aria-label="New assignee name"]'), 'Household')
  await submit(manager.querySelector('form'))
  await click(button(manager, 'Done'))
  const refreshedSelect = container.querySelector('[aria-label="Assigned To"]')
  assert.equal(refreshedSelect.value, '')
  assert.deepEqual([...refreshedSelect.options].map(option => option.value), ['', 'Household'])
  assert.deepEqual(otherKeys.map(key => browser.localStorage.getItem(key)), before)
})

test('managing an edited debt updates its unsaved selection and keeps the remaining form draft', async () => {
  const legacy = {
    id: 1, name: 'Legacy card', type: 'Credit Card', startingBalance: 1000, currentBalance: 800,
    assignedTo: 'Other', customAssignee: 'Household', paymentHistory: []
  }
  browser.localStorage.setItem('money-honey-debts', JSON.stringify({ version: 1, debts: [legacy] }))
  const container = await render(Debt)
  await click(container.querySelector('[aria-label="Debt row: Legacy card"]'))
  await click(button(container, 'Edit Debt'))
  let form = container.querySelector('form')
  const assignedTo = form.querySelector('[aria-label="Assigned To"]')
  assert.equal(assignedTo.value, 'Household')
  assert.equal(assignedTo.closest('label').nextElementSibling, button(form, 'Manage Assignees'))
  assert.equal(form.querySelector('[aria-label="Custom Assignee"]'), null)
  await changeValue(form.querySelector('[aria-label="Credit Limit"]'), '5000')
  await click(button(form, 'Manage Assignees'))
  let manager = container.querySelector('[aria-label="Manage Assignees"]')
  await click(button(manager, 'Rename assignee Household'))
  await changeValue(manager.querySelector('[aria-label="Assignee name"]'), 'Family')
  await submit(manager.querySelector('form'))
  await click(button(manager, 'Done'))
  form = container.querySelector('form')
  assert.equal(form.querySelector('[aria-label="Credit Limit"]').value, '5000')
  assert.equal(form.querySelector('[aria-label="Assigned To"]').value, 'Family')
  await click(button(form, 'Manage Assignees'))
  manager = container.querySelector('[aria-label="Manage Assignees"]')
  await click(button(manager, 'Delete assignee Family'))
  await click(button(manager, 'Done'))
  form = container.querySelector('form')
  assert.equal(form.querySelector('[aria-label="Assigned To"]').value, '')
  await submit(form)
  const saved = JSON.parse(browser.localStorage.getItem('money-honey-debts')).debts[0]
  assert.deepEqual(saved.paymentHistory, legacy.paymentHistory)
  assert.equal(saved.currentBalance, 800)
  assert.equal(saved.creditLimit, 5000)
  assert.equal(saved.assignedTo, '')
  assert.equal(Object.hasOwn(saved, 'customAssignee'), false)
})

test('new credit cards start payoff tracking from the outstanding balance, never the limit', async () => {
  const container = await render(Debt)
  await openManualDebt(container)
  const form = container.querySelector('form')
  await changeValue(form.querySelector('[aria-label="Debt name"]'), 'New card')
  await changeValue(form.querySelector('[aria-label="Debt type"]'), 'Auto Loan')
  assert.ok(form.querySelector('[aria-label="Starting balance · original amount borrowed or owed"]'))
  assert.equal(form.querySelector('[aria-label="Credit Limit"]'), null)
  await changeValue(form.querySelector('[aria-label="Debt type"]'), 'Credit Card')
  assert.equal(form.querySelector('[aria-label="Credit Limit"]').required, false)
  await changeValue(form.querySelector('[aria-label="Credit Limit"]'), '5000.25')
  await changeValue(form.querySelector('[aria-label="Current balance · amount still owed"]'), '800.15')
  await changeValue(form.querySelector('[aria-label="Assigned To"]'), 'Joint')
  assert.match(form.textContent, /Available credit: \$4,200\.10/)
  await submit(form)
  const saved = JSON.parse(browser.localStorage.getItem('money-honey-debts')).debts[0]
  assert.equal(saved.startingBalance, 800.15)
  assert.equal(saved.currentBalance, 800.15)
  assert.equal(saved.creditLimit, 5000.25)
  assert.equal(saved.assignedTo, 'Joint')
  assert.match(container.querySelector('[aria-label="Debt row: New card"]').textContent, /Joint/)
})

test('Debt edits create and update one monthly bill; Bills records and reverses the payment', async () => {
  let debtContainer = await render(Debt)
  await openManualDebt(debtContainer)
  let form = debtContainer.querySelector('[aria-label="Add debt form"] form')
  await changeValue(form.querySelector('[aria-label="Debt name"]'), 'Auto loan')
  await changeValue(form.querySelector('[aria-label="Debt type"]'), 'Auto Loan')
  await changeValue(form.querySelector('[aria-label="Starting balance · original amount borrowed or owed"]'), '1000')
  await changeValue(form.querySelector('[aria-label="Current balance · amount still owed"]'), '1000')
  await changeValue(form.querySelector('[aria-label="Minimum payment · amount due each cycle (optional)"]'), '100')
  await changeValue(form.querySelector('[aria-label="Next Payment Due"]'), localDate())
  await submit(form)

  assert.ok(debtContainer.querySelector('[aria-label="Debt row: Auto loan"]'))
  let savedDebt = JSON.parse(browser.localStorage.getItem('money-honey-debts')).debts[0]
  let billData = JSON.parse(browser.localStorage.getItem('money-honey-bills'))
  let linkedBill = billData.bills.find(bill => bill.debtId === savedDebt.id)
  assert.ok(linkedBill)
  assert.equal(linkedBill.frequency, 'monthly')
  assert.equal(linkedBill.amount, 100)
  assert.equal(linkedBill.dueDate, localDate())
  assert.equal(billData.bills.filter(bill => bill.debtId === savedDebt.id).length, 1)
  assert.equal(debtContainer.querySelector('[aria-label="Record debt payment"]'), null)

  debtContainer = await reload(Debt, debtContainer)
  billData = JSON.parse(browser.localStorage.getItem('money-honey-bills'))
  assert.equal(billData.bills.filter(bill => bill.debtId === savedDebt.id).length, 1)

  await click(debtContainer.querySelector('[aria-label="Debt row: Auto loan"]'))
  assert.ok(debtContainer.querySelector('[aria-label="Auto loan debt details"]'))
  assert.equal(debtContainer.querySelector('[aria-label="Edit debt form"]'), null)
  await click(button(debtContainer.querySelector('[role="dialog"]'), 'Edit Debt'))
  form = debtContainer.querySelector('[aria-label="Edit debt form"] form')
  await changeValue(form.querySelector('[aria-label="Minimum payment · amount due each cycle (optional)"]'), '125')
  const nextDueDate = new Date(`${localDate()}T00:00:00`)
  nextDueDate.setMonth(nextDueDate.getMonth() + 1)
  const dueDate = `${nextDueDate.getFullYear()}-${String(nextDueDate.getMonth() + 1).padStart(2, '0')}-${String(nextDueDate.getDate()).padStart(2, '0')}`
  await changeValue(form.querySelector('[aria-label="Next Payment Due"]'), dueDate)
  await submit(form)

  billData = JSON.parse(browser.localStorage.getItem('money-honey-bills'))
  linkedBill = billData.bills.find(bill => bill.debtId === savedDebt.id)
  assert.equal(linkedBill.amount, 125)
  assert.equal(linkedBill.dueDate, dueDate)
  assert.equal(billData.bills.filter(bill => bill.debtId === savedDebt.id).length, 1)

  const billsContainer = await render(Bills)
  await click(button(billsContainer, 'Pay Auto loan'))
  const paymentDialog = billsContainer.querySelector('[role="dialog"]')
  assert.ok(paymentDialog.querySelector('[aria-label="Payment account"]'))
  await changeValue(paymentDialog.querySelector('[aria-label="Payment account"]'), '1')
  await changeValue(paymentDialog.querySelector('[aria-label="Actual payment date"]'), localDate())
  await click(button(paymentDialog, 'Confirm'))

  let accountData = readAccountData()
  savedDebt = JSON.parse(browser.localStorage.getItem('money-honey-debts')).debts[0]
  assert.equal(accountData.transactions.length, 1)
  assert.equal(accountData.transactions[0].amount, -125)
  assert.equal(accountData.transactions[0].cleared, false)
  assert.equal(accountData.transactions[0].linkedDebtId, savedDebt.id)
  assert.equal(savedDebt.currentBalance, 1000)
  assert.equal(savedDebt.paymentHistory[0].status, 'pending')
  assert.equal(savedDebt.paymentHistory.length, 1)
  assert.equal(savedDebt.paymentHistory[0].date, localDate())
  assert.equal(savedDebt.paymentHistory[0].scheduledDueDate, dueDate)
  assert.equal(savedDebt.paymentHistory[0].billOccurrenceId, `bill:${savedDebt.billId}:${dueDate}`)

  await click(debtContainer.querySelector('[aria-label="Debt row: Auto loan"]'))
  const details = debtContainer.querySelector('[aria-label="Auto loan debt details"]')
  assert.ok(details)
  assert.match(details.textContent, /Pending/)
  assert.match(details.textContent, /\$125\.00/)
  let paymentHistory = details.querySelector('h3 + div')
  assert.match(paymentHistory.textContent, new RegExp(`${displayDate(localDate())}.*\\$125\\.00.*Pending`))
  assert.doesNotMatch(paymentHistory.textContent, /Paid |Due |Money Honey|Bills \/ Accounts/)
  assert.equal(details.querySelectorAll('button').length, 2)
  await act(async () => setOccurrenceTransactionCleared(accountData.transactions[0].id, true))
  assert.equal(readAccountData().transactions[0].cleared, true)
  assert.equal(JSON.parse(browser.localStorage.getItem('money-honey-debts')).debts[0].currentBalance, 875)
  assert.equal(JSON.parse(browser.localStorage.getItem('money-honey-debts')).debts[0].paymentHistory[0].status, 'completed')
  const completedDetails = debtContainer.querySelector('[aria-label="Auto loan debt details"]')
  assert.match(completedDetails.textContent, /Completed/)
  paymentHistory = completedDetails.querySelector('h3 + div')
  assert.equal(paymentHistory.children.length, 1)
  assert.match(paymentHistory.textContent, new RegExp(`${displayDate(localDate())}.*\\$125\\.00.*Completed`))
  await act(async () => setOccurrenceTransactionCleared(accountData.transactions[0].id, false))
  assert.equal(readAccountData().transactions[0].cleared, false)
  assert.equal(JSON.parse(browser.localStorage.getItem('money-honey-debts')).debts[0].currentBalance, 1000)
  assert.equal(JSON.parse(browser.localStorage.getItem('money-honey-debts')).debts[0].paymentHistory[0].status, 'pending')
  await act(async () => setOccurrenceTransactionCleared(accountData.transactions[0].id, true))
  assert.equal(JSON.parse(browser.localStorage.getItem('money-honey-debts')).debts[0].currentBalance, 875)
  await click(button(debtContainer.querySelector('[aria-label="Auto loan debt details"]'), 'Edit Debt'))
  form = debtContainer.querySelector('[aria-label="Edit debt form"] form')
  await changeValue(form.querySelector('[aria-label="Minimum payment · amount due each cycle (optional)"]'), '150')
  const laterDue = new Date(`${dueDate}T00:00:00`)
  laterDue.setMonth(laterDue.getMonth() + 1)
  const laterDueDate = `${laterDue.getFullYear()}-${String(laterDue.getMonth() + 1).padStart(2, '0')}-${String(laterDue.getDate()).padStart(2, '0')}`
  await changeValue(form.querySelector('[aria-label="Next Payment Due"]'), laterDueDate)
  await submit(form)

  accountData = readAccountData()
  billData = JSON.parse(browser.localStorage.getItem('money-honey-bills'))
  linkedBill = billData.bills.find(bill => bill.debtId === savedDebt.id)
  assert.equal(linkedBill.amount, 150)
  assert.equal(linkedBill.dueDate, dueDate)
  assert.match(debtContainer.querySelector('[aria-label="Debt row: Auto loan"]').textContent, new RegExp(displayDate(laterDueDate)))
  assert.equal(linkedBill.paymentHistory.length, 1)
  assert.equal(accountData.transactions[0].amount, -125)
  assert.equal(JSON.parse(browser.localStorage.getItem('money-honey-debts')).debts[0].paymentHistory.length, 1)

  await click(billsContainer.querySelector('[aria-label="Show Completed"]'))
  await click(button(billsContainer, 'Paid Auto loan'))
  assert.equal(readAccountData().transactions.length, 0)
  savedDebt = JSON.parse(browser.localStorage.getItem('money-honey-debts')).debts[0]
  assert.equal(savedDebt.currentBalance, 1000)
  assert.equal(savedDebt.paymentHistory.length, 1)
  assert.ok(savedDebt.paymentHistory[0].reversedAt)
  debtContainer = await reload(Debt, debtContainer)
  await click(debtContainer.querySelector('[aria-label="Debt row: Auto loan"]'))
  const historyAfterCorrection = debtContainer.querySelector('[aria-label="Payment History"]')
  assert.equal(historyAfterCorrection.children.length, 1)
  assert.match(historyAfterCorrection.textContent, /No verified cleared payments/)
  assert.doesNotMatch(historyAfterCorrection.textContent, /Reversed|Cleared|Uncleared/)
})

test('Paying an interest-bearing linked bill stays pending and does not assume principal', async () => {
  const recurringBills = JSON.parse(browser.localStorage.getItem('money-honey-bills'))
  recurringBills.bills[0].frequency = 'monthly'
  recurringBills.bills[0].amount = 24
  browser.localStorage.setItem('money-honey-bills', JSON.stringify(recurringBills))
  browser.localStorage.setItem('money-honey-debts', JSON.stringify({
    version: 1,
    debts: [{
      id: 8,
      name: 'Auto loan',
      type: 'Auto Loan',
      startingBalance: 200,
      currentBalance: 100,
      interestRate: 35,
      accountId: 1,
      billId: 1,
      paymentHistory: []
    }]
  }))
  const savedBills = JSON.parse(browser.localStorage.getItem('money-honey-bills'))
  savedBills.bills[0].debtId = 8
  browser.localStorage.setItem('money-honey-bills', JSON.stringify(savedBills))

  const container = await render(Bills)
  await click(button(container, 'Pay Electric'))
  const paymentDialog = container.querySelector('[role="dialog"]')
  await click(button(paymentDialog, 'Confirm'))

  let accountData = readAccountData()
  let debt = JSON.parse(browser.localStorage.getItem('money-honey-debts')).debts[0]
  assert.equal(accountData.transactions.length, 1)
  assert.equal(accountData.transactions[0].amount, -24)
  assert.equal(accountData.transactions[0].linkedOccurrenceId, `bill:1:${localDate()}`)
  assert.equal(accountData.transactions[0].linkedDebtId, 8)
  assert.equal(accountData.transactions[0].cleared, false)
  assert.equal(debt.currentBalance, 100)
  assert.equal(debt.paymentHistory.length, 1)
  assert.equal(debt.paymentHistory[0].status, 'pending')
  assert.equal(debt.paymentHistory[0].principal, 0)

  await act(async () => setOccurrenceTransactionCleared(accountData.transactions[0].id, true))
  debt = JSON.parse(browser.localStorage.getItem('money-honey-debts')).debts[0]
  assert.equal(debt.currentBalance, 100)
  assert.equal(debt.paymentHistory[0].status, 'completed')
  assert.equal(debt.paymentHistory[0].balanceReviewRequired, true)
  await act(async () => setOccurrenceTransactionCleared(accountData.transactions[0].id, false))
  debt = JSON.parse(browser.localStorage.getItem('money-honey-debts')).debts[0]
  assert.equal(readAccountData().transactions[0].cleared, false)
  assert.equal(debt.currentBalance, 100)
  assert.equal(debt.paymentHistory[0].status, 'pending')
  assert.equal(debt.paymentHistory.length, 1)

  await click(container.querySelector('[aria-label="Show Completed"]'))
  await click(button(container, 'Paid Electric'))
  assert.equal(readAccountData().transactions.length, 0)
  debt = JSON.parse(browser.localStorage.getItem('money-honey-debts')).debts[0]
  assert.equal(debt.currentBalance, 100)
  assert.equal(debt.paymentHistory.length, 1)
  assert.ok(debt.paymentHistory[0].reversedAt)
})

test('Credit-card debt card opens the edit form directly with no payment management UI', async () => {
  const accountData = readAccountData()
  accountData.accounts.push({
    id: 2,
    name: 'Store Card',
    type: 'Credit Card',
    openingBalance: 500,
    openingDate: localDate(),
    archived: false
  })
  browser.localStorage.setItem('money-honey-account-data', JSON.stringify(accountData))

  const container = await render(Debt)
  await openManualDebt(container)
  const form = container.querySelector('[aria-label="Add debt form"] form')
  await changeValue(form.querySelector('[aria-label="Debt name"]'), 'Store card debt')
  await changeValue(form.querySelector('[aria-label="Debt type"]'), 'Credit Card')
  await changeValue(form.querySelector('[aria-label="Credit Limit"]'), '5000')
  await changeValue(form.querySelector('[aria-label="Current balance · amount still owed"]'), '500')
  await changeValue(form.querySelector('[aria-label="Interest rate · annual percentage (optional)"]'), '18')
  await changeValue(form.querySelector('[aria-label="Minimum payment · amount due each cycle (optional)"]'), '100')
  await changeValue(form.querySelector('[aria-label="Next Payment Due"]'), localDate())
  await submit(form)

  await click(container.querySelector('[aria-label="Debt row: Store card debt"]'))
  const details = container.querySelector('[aria-label="Store card debt debt details"]')
  assert.ok(details)
  assert.equal(container.querySelector('[aria-label="Record debt payment"]'), null)
  assert.equal(details.querySelectorAll('button').length, 2)
  await click(button(details, 'Edit Debt'))
  assert.ok(container.querySelector('[aria-label="Edit debt form"]'))
  await click(button(container.querySelector('[aria-label="Edit debt form"]'), 'Cancel'))

  const billsContainer = await render(Bills)
  await click(button(billsContainer, 'Pay Store card debt'))
  const paymentDialog = billsContainer.querySelector('[role="dialog"]')
  await changeValue(paymentDialog.querySelector('[aria-label="Payment account"]'), '1')
  await click(button(paymentDialog, 'Confirm'))

  const saved = readAccountData()
  const debt = JSON.parse(browser.localStorage.getItem('money-honey-debts')).debts[0]
  assert.equal(saved.transactions.length, 1)
  assert.equal(saved.transactions[0].amount, -100)
  assert.equal(saved.transactions[0].transactionType, 'debt-payment')
  assert.equal(debt.currentBalance, 500)
  assert.equal(debt.paymentHistory[0].principal, 0)

  const openEdit = async () => {
    await click(container.querySelector('[aria-label="Debt row: Store card debt"]'))
    await click(button(container.querySelector('[aria-label="Store card debt debt details"]'), 'Edit Debt'))
    return container.querySelector('[aria-label="Edit debt form"]')
  }
  const editForm = await openEdit()
  assert.equal([...editForm.querySelectorAll('button')].some(item => item.textContent === 'Archive Debt'), false)
  await click(button(editForm, 'Cancel'))

  const storedDebts = JSON.parse(browser.localStorage.getItem('money-honey-debts'))
  storedDebts.debts[0].currentBalance = 0
  browser.localStorage.setItem('money-honey-debts', JSON.stringify(storedDebts))
  await act(async () => browser.dispatchEvent(new browser.Event('money-honey-debts-updated')))
  assert.doesNotMatch(container.querySelector('[aria-label="Debt row: Store card debt"]').textContent, /Needs Review|Pending Clearance/)
  assert.equal(container.querySelector('[aria-label^="Paid Off "]'), null)
  const zeroBalanceForm = await openEdit()
  assert.equal([...zeroBalanceForm.querySelectorAll('button')].some(item => item.textContent === 'Archive Debt'), false)
  await click(button(zeroBalanceForm, 'Cancel'))
  assert.ok(container.querySelector('[aria-label="Debt row: Store card debt"]'))
})

test('zero-balance debt with pending payments stays active without diagnostic clutter', async () => {
  seedData()
  const schedule = createPaymentPlan([
    { dueDate: '2026-01-01', amount: 25, paid: true },
    { dueDate: '2026-02-01', amount: 25, paid: true },
    { dueDate: '2026-03-01', amount: 25 },
    { dueDate: '2026-04-01', amount: 25 }
  ])
  const paymentHistory = schedule.installments.map((row, index) => ({
    id: `payment-${index + 1}`,
    transactionId: index + 1,
    date: row.dueDate,
    scheduledDueDate: row.dueDate,
    installmentNumber: row.installmentNumber,
    total: 25,
    principal: 25,
    status: index < 2 ? 'completed' : 'pending'
  }))
  const debt = {
    id: 700, name: 'Afterpay plan', type: 'Other', startingBalance: 100, currentBalance: 0,
    minimumPayment: null, interestRate: 0, accountId: 1, billId: null,
    paymentHistory, paymentSchedule: schedule
  }
  const transactions = paymentHistory.map((payment, index) => ({
    id: index + 1, accountId: 1, name: 'Afterpay plan', amount: -25, date: payment.date,
    cleared: index < 2, linkedDebtId: debt.id, linkedDebtPaymentId: payment.id
  }))
  saveAccountData(readAccountData().accounts, transactions)
  saveDebts([debt])
  const savedAccountData = browser.localStorage.getItem('money-honey-account-data')
  const savedDebtData = browser.localStorage.getItem('money-honey-debts')

  const container = await render(Debt)
  const card = container.querySelector('[aria-label="Debt row: Afterpay plan"]')
  assert.doesNotMatch(card.textContent, /Needs Review|Pending Clearance/)
  assert.equal(container.querySelector('.debt-paid-off-toggle'), null)

  await click(card)
  const details = container.querySelector('[aria-label="Afterpay plan debt details"]')
  assert.doesNotMatch(details.textContent, /Needs Review|Pending Clearance|Confirmed cleared principal/)
  assert.equal(details.querySelectorAll('[role="progressbar"]').length, 1)
  const history = details.querySelector('[aria-label="Payment History"]')
  const statuses = [...history.querySelectorAll('[role="listitem"]')]
    .map(row => row.querySelector('time').nextElementSibling.textContent)
  assert.deepEqual(statuses, ['Completed', 'Completed', 'Pending', 'Pending'])
  assert.equal(details.querySelector('[aria-label="Afterpay plan payoff progress"]').getAttribute('aria-valuenow'), '100')
  assert.equal(browser.localStorage.getItem('money-honey-account-data'), savedAccountData)
  assert.equal(browser.localStorage.getItem('money-honey-debts'), savedDebtData)
})

test('paid-off debts move into a collapsed group and return when edited without changing history', async () => {
  saveDebts([{
    id: 7, name: 'Finished loan', type: 'Other', startingBalance: 100, currentBalance: 20,
    minimumPayment: null, interestRate: 0, accountId: 1, assignedTo: 'E', purchaseCategory: 'Shopping',
    paymentHistory: []
  }, {
    id: 8, name: 'Pending plan', type: 'Other', startingBalance: 50, currentBalance: 0,
    minimumPayment: null, interestRate: 0, accountId: 1, paymentHistory: [],
    paymentSchedule: createPaymentPlan([
      { dueDate: '2027-01-01', amount: 25, paid: true },
      { dueDate: '2027-02-01', amount: 25, status: 'pending', paid: false }
    ])
  }])
  let container = await render(Debt)
  const pendingBefore = structuredClone(loadDebts().find(debt => debt.id === 8))
  assert.equal(container.querySelector('.debt-paid-off-toggle'), null)
  assert.doesNotMatch(container.querySelector('[aria-label="Debt row: Pending plan"]').textContent, /Needs Review|Pending Clearance/)
  assert.ok(container.querySelector('[aria-label="Debt row: Finished loan"]'))
  await act(async () => createDebtPayment(7, 'final', { total: 20, principal: 20, date: localDate(), accountId: 1 }))
  const pendingTransaction = readAccountData().transactions.find(item => item.linkedDebtId === 7)
  assert.equal(pendingTransaction.cleared, false)
  assert.equal(loadDebts().find(debt => debt.id === 7).currentBalance, 20)
  assert.ok(container.querySelector('[aria-label="Debt row: Finished loan"]'))
  await act(async () => setOccurrenceTransactionCleared(pendingTransaction.id, true))
  const afterPayment = structuredClone(loadDebts())
  const accountsAfterPayment = readAccountData()
  assert.equal(container.querySelector('[aria-label="Debt row: Finished loan"]'), null)
  assert.equal(button(container, 'Paid Off 1').getAttribute('aria-expanded'), 'false')
  await act(async () => setOccurrenceTransactionCleared(pendingTransaction.id, false))
  assert.ok(container.querySelector('[aria-label="Debt row: Finished loan"]'))
  assert.equal(container.querySelector('.debt-paid-off-toggle'), null)
  await act(async () => setOccurrenceTransactionCleared(pendingTransaction.id, true))
  assert.equal(container.querySelector('[aria-label="Debt row: Finished loan"]'), null)
  assert.equal(button(container, 'Paid Off 1').getAttribute('aria-expanded'), 'false')
  const exportedBackup = createBackupSnapshot(browser.localStorage)
  const { backup } = parseBackup(JSON.stringify(exportedBackup), browser.localStorage)
  restoreBackup(backup, browser.localStorage)
  container = await reload(Debt, container)
  assert.equal(container.querySelector('[aria-label="Debt row: Finished loan"]'), null)
  assert.equal(button(container, 'Paid Off 1').getAttribute('aria-expanded'), 'false')
  const summary = container.querySelector('[aria-label="Overall debt progress"]')
  assert.match(summary.textContent, /TOTAL DEBT REMAINING\s*\$0\.00/)
  assert.match(summary.textContent, /TOTAL PAID OFF\s*\$150\.00/)
  await click(button(container, 'Paid Off 1'))
  assert.ok(container.querySelector('[aria-label="Debt row: Pending plan"]'))
  assert.deepEqual(loadDebts().find(debt => debt.id === 8), pendingBefore)
  await click(container.querySelector('[aria-label="Debt row: Finished loan"]'))
  assert.match(container.querySelector('[aria-label="Payment History"]').textContent, /\$20\.00/)
  await click(button(container, 'Edit Debt'))
  const form = container.querySelector('[aria-label="Edit debt form"] form')
  await changeValue(form.querySelector('[aria-label="Current balance · amount still owed"]'), '15')
  await submit(form)
  assert.ok(container.querySelector('[aria-label="Debt row: Finished loan"]'))
  assert.equal(container.querySelector('.debt-paid-off-toggle'), null)
  const restored = loadDebts().find(debt => debt.id === 7)
  assert.equal(restored.currentBalance, 15)
  assert.deepEqual(restored.paymentHistory, afterPayment.find(debt => debt.id === 7).paymentHistory)
  assert.equal(restored.assignedTo, 'E')
  assert.equal(restored.purchaseCategory, 'Shopping')
  assert.deepEqual(readAccountData(), accountsAfterPayment)
  assert.deepEqual(loadDebts().find(debt => debt.id === 8), pendingBefore)
})

test('completed debt hides its stale due date while active debt keeps its next due date', async () => {
  seedData()
  const dueDate = '2027-01-16'
  const payment = {
    id: 'completed-payment', transactionId: 70, date: '2026-01-16',
    scheduledDueDate: '2026-01-16', total: 100, principal: 100, status: 'completed'
  }
  const completedDebt = {
    id: 700, name: 'Completed card', type: 'Other', startingBalance: 100,
    currentBalance: 0, minimumPayment: 0, interestRate: 0, accountId: 1,
    nextPaymentDue: dueDate, paymentSchedule: null, paymentHistory: [payment]
  }
  const activeDebt = {
    id: 701, name: 'Active card', type: 'Other', startingBalance: 50,
    currentBalance: 50, minimumPayment: 10, interestRate: 0, accountId: 1,
    nextPaymentDue: dueDate, paymentSchedule: null, paymentHistory: []
  }
  const transaction = {
    id: 70, accountId: 1, name: 'Completed card', amount: -100,
    date: payment.date, cleared: true, linkedDebtId: completedDebt.id,
    linkedDebtPaymentId: payment.id
  }
  saveAccountData(readAccountData().accounts, [transaction])
  saveDebts([completedDebt, activeDebt])
  const accountsBefore = browser.localStorage.getItem('money-honey-account-data')
  const debtsBefore = browser.localStorage.getItem('money-honey-debts')

  const container = await render(Debt)
  const activeCard = container.querySelector('[aria-label="Debt row: Active card"]')
  assert.match(activeCard.textContent, /Due Jan 16, 2027/)
  assert.doesNotMatch(activeCard.textContent, /Needs Review|Pending Clearance/)

  await click(button(container, 'Paid Off 1'))
  const completedCard = container.querySelector('[aria-label="Debt row: Completed card"]')
  assert.ok(completedCard)
  assert.doesNotMatch(completedCard.textContent, /Jan 16, 2027/)
  await click(completedCard)
  const completedDetails = container.querySelector('[aria-label="Completed card debt details"]')
  assert.doesNotMatch(completedDetails.textContent, /Next Payment Due|Jan 16, 2027/)
  await click(button(completedDetails, 'Close debt details'))

  await click(activeCard)
  const activeDetails = container.querySelector('[aria-label="Active card debt details"]')
  assert.match(activeDetails.textContent, /Next Payment DueJan 16, 2027/)
  assert.equal(browser.localStorage.getItem('money-honey-account-data'), accountsBefore)
  assert.equal(browser.localStorage.getItem('money-honey-debts'), debtsBefore)
})

test('Payoff Planner selects all eligible active debts without changing saved plan settings', async () => {
  browser.localStorage.setItem('money-honey-payoff-plan', JSON.stringify({
    version: 1,
    method: 'custom',
    extraMonthlyPayment: 100,
    debtChoices: [{ id: 1, included: true }],
    customOrder: [1]
  }))
  const debts = [{
    id: 1, name: 'Card', currentBalance: 1000, interestRate: 24, minimumPayment: 50
  }, {
    id: 2, name: 'Installment', currentBalance: 500, interestRate: null, minimumPayment: 25,
    paymentSchedule: { kind: 'payment-plan', totalInstallments: 10 }
  }, {
    id: 3, name: 'Incomplete plan', currentBalance: 300, interestRate: null, minimumPayment: null,
    paymentSchedule: { kind: 'payment-plan', totalInstallments: 10 }
  }, {
    id: 4, name: 'Archived card', currentBalance: 200, interestRate: 10, minimumPayment: 20, archived: true
  }, {
    id: 5, name: 'Paid off card', currentBalance: 0, interestRate: 10, minimumPayment: 20
  }]
  const container = await render(() => React.createElement(PayoffPlanner, { debts, onClose() {} }))
  assert.ok(container.querySelector('[aria-label="Total extra toward all debts each month"]'))
  const checkboxFor = name => {
    const label = [...container.querySelectorAll('label')].find(item =>
      item.textContent.includes(name) && item.querySelector('input[type="checkbox"]')
    )
    assert.ok(label, `Expected debt checkbox for ${name}`)
    return label.querySelector('input[type="checkbox"]')
  }
  const card = checkboxFor('Card')
  const installment = checkboxFor('Installment')
  const incompletePlan = checkboxFor('Incomplete plan')
  assert.equal(card.checked, true)
  assert.equal(installment.checked, false)
  assert.equal(incompletePlan.checked, false)
  assert.equal(incompletePlan.disabled, true)
  assert.equal(container.textContent.includes('Archived card'), false)
  assert.equal(container.textContent.includes('Paid off card'), false)

  const estimateText = () => [...container.querySelectorAll('section')]
    .filter(section => section.textContent.includes('Snowball estimate')
      || section.textContent.includes('Avalanche estimate'))
    .map(section => section.textContent.trim())
  const beforeSelectAll = estimateText()
  await click(button(container, 'Select All'))
  assert.equal(card.checked, true)
  assert.equal(installment.checked, true)
  assert.equal(incompletePlan.checked, false)
  assert.equal(button(container, 'Deselect All').textContent.trim(), 'Deselect All')
  assert.notDeepEqual(estimateText(), beforeSelectAll)

  const chartPoints = () => container.querySelector('polyline').getAttribute('points')
  const extraInput = container.querySelector('[aria-label="Total extra toward all debts each month"]')
  const beforeExtraChange = chartPoints()
  await changeValue(extraInput, '0')
  assert.notEqual(chartPoints(), beforeExtraChange)
  await changeValue(extraInput, '100')
  const beforeMethodChange = chartPoints()
  await changeValue(container.querySelector('select'), 'snowball')
  assert.notEqual(chartPoints(), beforeMethodChange)
  await changeValue(container.querySelector('select'), 'custom')

  await click(button(container, 'Save my plan'))
  const savedPlan = JSON.parse(browser.localStorage.getItem('money-honey-payoff-plan'))
  assert.equal(savedPlan.method, 'custom')
  assert.equal(savedPlan.extraMonthlyPayment, 100)
  assert.deepEqual(savedPlan.customOrder, [1, 2])
  assert.deepEqual(savedPlan.debtChoices, [
    { id: 1, included: true },
    { id: 2, included: true },
    { id: 3, included: false }
  ])

  const beforeDeselectAll = estimateText()
  await click(button(container, 'Deselect All'))
  assert.equal(card.checked, false)
  assert.equal(installment.checked, false)
  assert.equal(incompletePlan.checked, false)
  assert.equal(button(container, 'Select All').textContent.trim(), 'Select All')
  assert.notDeepEqual(estimateText(), beforeDeselectAll)
  await click(card)
  assert.equal(card.checked, true)
})

test('Delete Debt removes an unpaid duplicate after confirmation and keeps linked transactions', async () => {
  const container = await render(Debt)
  for (const name of ['Duplicate card', 'Keep card']) {
    await openManualDebt(container)
    const form = container.querySelector('[aria-label="Add debt form"] form')
    await changeValue(form.querySelector('[aria-label="Debt name"]'), name)
    await changeValue(form.querySelector('[aria-label="Current balance · amount still owed"]'), name === 'Keep card' ? '300' : '200')
    await submit(form)
  }
  const totals = () => container.querySelector('[aria-label="Overall debt progress"]').textContent
  assert.match(totals(), /\$500\.00/)

  const accountData = readAccountData()
  const duplicateId = JSON.parse(browser.localStorage.getItem('money-honey-debts')).debts.find(item => item.name === 'Duplicate card').id
  const recordedTransaction = {
    id: 9001,
    sequence: 20,
    accountId: 1,
    date: localDate(),
    name: 'Card payment',
    amount: -20,
    category: 'Debt Payments',
    categoryType: 'expense',
    cleared: true,
    transactionType: 'debt-payment',
    linkedDebtId: duplicateId,
    linkedDebtPaymentId: 'payment-1'
  }
  accountData.transactions.push(recordedTransaction)
  browser.localStorage.setItem('money-honey-account-data', JSON.stringify(accountData))
  const beforeDeleteAccountData = structuredClone(accountData)
  await act(async () => browser.dispatchEvent(new browser.Event('money-honey-accounts-updated')))

  const openEdit = async () => {
    await click(container.querySelector('[aria-label="Debt row: Duplicate card"]'))
    await click(button(container.querySelector('[aria-label="Duplicate card debt details"]'), 'Edit Debt'))
    return container.querySelector('[aria-label="Edit debt form"]')
  }
  const editDialog = await openEdit()
  assert.equal(editDialog.querySelector('details'), null)
  const editButtons = [...editDialog.querySelectorAll('button')].map(item => item.textContent.trim())
  assert.ok(editButtons.indexOf('Cancel') < editButtons.indexOf('Delete Debt'))
  assert.ok(editButtons.indexOf('Save Debt') < editButtons.indexOf('Delete Debt'))
  let confirmation = ''
  browser.confirm = message => { confirmation = message; return false }
  await click(button(editDialog, 'Delete Debt'))
  assert.match(confirmation, /Delete "Duplicate card"\?/)
  assert.match(confirmation, /permanently removes the debt, its payment history, and its future unpaid debt payment schedule/)
  assert.match(confirmation, /Recorded account transactions will remain/)
  assert.ok(container.querySelector('[aria-label="Debt row: Duplicate card"]'))
  assert.equal(JSON.parse(browser.localStorage.getItem('money-honey-debts')).debts.length, 2)
  assert.deepEqual(readAccountData(), beforeDeleteAccountData)
  await click(button(container.querySelector('[aria-label="Edit debt form"]'), 'Cancel'))

  browser.confirm = () => true
  await click(button(await openEdit(), 'Delete Debt'))
  assert.equal(container.querySelector('[aria-label="Debt row: Duplicate card"]'), null)
  assert.ok(container.querySelector('[aria-label="Debt row: Keep card"]'))
  assert.match(totals(), /\$300\.00/)
  assert.deepEqual(JSON.parse(browser.localStorage.getItem('money-honey-debts')).debts.map(item => item.name), ['Keep card'])
  const kept = readAccountData().transactions.find(item => item.id === 9001)
  const expectedKept = { ...recordedTransaction }
  delete expectedKept.linkedDebtId
  delete expectedKept.linkedDebtPaymentId
  assert.deepEqual(kept, expectedKept)
})

test('paid-off debts can be deleted from the Paid Off dropdown', async () => {
  saveDebts([{
    id: 88,
    name: 'Paid-off card',
    type: 'Credit Card',
    startingBalance: 250,
    currentBalance: 0,
    interestRate: 0,
    minimumPayment: 0,
    paymentHistory: [{
      id: 'verified-payoff', transactionId: 88, date: localDate(), total: 250,
      principal: 250, interest: 0, fees: 0, status: 'completed'
    }]
  }])
  const accountData = readAccountData()
  accountData.transactions.push({
    id: 88, accountId: 1, name: 'Paid-off card', amount: -250, date: localDate(),
    cleared: true, linkedDebtId: 88, linkedDebtPaymentId: 'verified-payoff'
  })
  saveAccountData(accountData.accounts, accountData.transactions)
  const container = await render(Debt)
  await click(button(container, 'Paid Off 1'))
  await click(container.querySelector('[aria-label="Debt row: Paid-off card"]'))
  await click(button(container.querySelector('[aria-label="Paid-off card debt details"]'), 'Edit Debt'))
  await click(button(container.querySelector('[aria-label="Edit debt form"]'), 'Delete Debt'))

  assert.equal(container.querySelector('[aria-label="Debt row: Paid-off card"]'), null)
  assert.equal(container.querySelector('[aria-label="Paid Off 1"]'), null)
  assert.deepEqual(loadDebts(), [])
})

test('Debt links a matching monthly bill instead of duplicating its schedule', async () => {
  const savedBills = JSON.parse(browser.localStorage.getItem('money-honey-bills'))
  savedBills.bills[0] = {
    ...savedBills.bills[0],
    name: 'Auto loan',
    amount: 100,
    dueDate: localDate(),
    frequency: 'monthly'
  }
  browser.localStorage.setItem('money-honey-bills', JSON.stringify(savedBills))
  const container = await render(Debt)
  await openManualDebt(container)
  const form = container.querySelector('[aria-label="Add debt form"] form')
  await changeValue(form.querySelector('[aria-label="Debt name"]'), 'Auto loan')
  await changeValue(form.querySelector('[aria-label="Debt type"]'), 'Auto Loan')
  await changeValue(form.querySelector('[aria-label="Starting balance · original amount borrowed or owed"]'), '1000')
  await changeValue(form.querySelector('[aria-label="Current balance · amount still owed"]'), '1000')
  await changeValue(form.querySelector('[aria-label="Minimum payment · amount due each cycle (optional)"]'), '100')
  await changeValue(form.querySelector('[aria-label="Next Payment Due"]'), localDate())
  await submit(form)

  const debts = JSON.parse(browser.localStorage.getItem('money-honey-debts')).debts
  const bills = JSON.parse(browser.localStorage.getItem('money-honey-bills')).bills
  assert.equal(bills.length, 1)
  assert.equal(bills[0].debtId, debts[0].id)
  assert.equal(debts[0].billId, bills[0].id)
  assert.equal(bills[0].debtManaged, false)
})

test('editing a transaction description does not reconcile a pre-existing debt payment discrepancy', async () => {
  saveDebts([{ id: 7, name: 'Loan', type: 'Other', startingBalance: 100, currentBalance: 80,
    interestRate: 0, paymentHistory: [{ id: '7:1', transactionId: 10, date: '2026-01-01',
      total: 20, principal: 20, automaticPrincipal: true }] }])
  const accountData = readAccountData()
  accountData.transactions = [{ id: 10, accountId: 1, name: 'Loan payment', amount: -25,
    date: '2026-01-02', category: 'Debt Payments', linkedDebtId: 7, linkedDebtPaymentId: '7:1' }]
  saveAccountData(accountData.accounts, accountData.transactions)
  const before = structuredClone(loadDebts())
  const container = await render(() => React.createElement(Accounts, { editRequest: { transactionId: 10, accountId: 1 } }))
  const form = container.querySelector('[aria-label="Payee or description"]').closest('form')
  await changeValue(form.querySelector('[aria-label="Payee or description"]'), 'Renamed payment')
  await submit(form)
  assert.deepEqual(loadDebts(), before)
  assert.equal(readAccountData().transactions[0].name, 'Renamed payment')
  assert.equal(readAccountData().transactions[0].amount, -25)
  assert.equal(readAccountData().transactions[0].date, '2026-01-02')
})

test('Debt page displays overall summary with remaining, paid off, progress percent, and progress bar above cards', async () => {
  seedData()
  const date = localDate()
  browser.localStorage.setItem('money-honey-debts', JSON.stringify({
    version: 1,
    debts: [
      {
        id: 1,
        name: 'Auto loan',
        type: 'Auto Loan',
        startingBalance: 1000,
        currentBalance: 400,
        minimumPayment: 100,
        nextPaymentDue: date,
        paymentCalculationMethod: 'principal-only',
        paymentHistory: []
      },
      {
        id: 2,
        name: 'Credit card',
        type: 'Credit Card',
        startingBalance: 500,
        currentBalance: 200,
        minimumPayment: 50,
        nextPaymentDue: date,
        paymentCalculationMethod: 'principal-only',
        paymentHistory: []
      }
    ]
  }))

  const container = await render(Debt)
  const summary = container.querySelector('[aria-label="Overall debt progress"]')
  assert.ok(summary)
  assert.match(summary.textContent, /TOTAL DEBT REMAINING/)
  assert.match(summary.textContent, /\$600\.00/)
  assert.match(summary.textContent, /TOTAL PAID OFF/)
  assert.match(summary.textContent, /\$900\.00/)
  assert.match(summary.textContent, /60% paid off/)

  const progressbar = summary.querySelector('[role="progressbar"]')
  assert.ok(progressbar)
  assert.equal(progressbar.getAttribute('aria-valuenow'), '60')

  // Individual cards directly underneath
  assert.ok(container.querySelector('[aria-label="Debt row: Auto loan"]'))
  assert.ok(container.querySelector('[aria-label="Debt row: Credit card"]'))
})

test('Set as Main Account keeps one Main account, shows a Main label, and can be moved or removed', async () => {
  const container = await render(Accounts)
  const addAccount = async (name, main) => {
    await click(button(container, 'Add account'))
    const form = container.querySelector('form')
    await changeValue(form.querySelector('[aria-label="Account name"]'), name)
    const checkbox = [...form.querySelectorAll('label')].find(label => label.textContent.includes('Set as Main Account')).querySelector('input')
    if (main) await click(checkbox)
    await submit(form)
  }
  const mainFlags = () => readAccountData().accounts.map(account => [account.name, account.isMain === true])
  const label = id => container.querySelector(`[data-account-id="${id}"] .account-overview-main`)?.textContent ?? null

  await addAccount('Savings', true)
  assert.deepEqual(mainFlags(), [['Checking', false], ['Savings', true]])
  assert.equal(label(2), ' · Main')
  assert.equal(label(1), null)

  await addAccount('Card', true)
  assert.deepEqual(mainFlags(), [['Checking', false], ['Savings', false], ['Card', true]])
  assert.equal(label(2), null)
  assert.equal(label(3), ' · Main')

  await click(button(container, 'Manage accounts'))
  await click(container.querySelector('[aria-label="Set Card as Main Account"]'))
  assert.deepEqual(mainFlags(), [['Checking', false], ['Savings', false], ['Card', false]])
  await click(container.querySelector('[aria-label="Set Checking as Main Account"]'))
  assert.deepEqual(mainFlags(), [['Checking', true], ['Savings', false], ['Card', false]])
  assert.equal(container.querySelector('[aria-label="Set Checking as Main Account"]').checked, true)
})

test('payment dialog defaults to the bill account, then the Main Account, never a missing account, and records only on Confirm', async () => {
  const setAccounts = accounts => {
    const data = readAccountData()
    browser.localStorage.setItem('money-honey-account-data', JSON.stringify({ ...data, accounts }))
  }
  const setBillAccount = accountId => {
    const data = JSON.parse(browser.localStorage.getItem('money-honey-bills'))
    data.bills[0].accountId = accountId
    browser.localStorage.setItem('money-honey-bills', JSON.stringify(data))
  }
  const checking = readAccountData().accounts[0]
  const savings = { ...checking, id: 2, name: 'Savings', isMain: true }
  setAccounts([checking, savings])
  let container = await render(Bills)
  const openPayment = async () => {
    await click(button(container, 'Pay Electric'))
    return container.querySelector('[role="dialog"]')
  }

  let dialog = await openPayment()
  assert.equal(dialog.querySelector('[aria-label="Payment account"]').value, '1')
  await click(button(dialog, 'Cancel'))

  setBillAccount(null)
  container = await reload(Bills, container)
  dialog = await openPayment()
  assert.equal(dialog.querySelector('[aria-label="Payment account"]').value, '2')
  await click(button(dialog, 'Cancel'))
  assert.equal(readAccountData().transactions.length, 0)

  setAccounts([checking, { ...savings, archived: true }])
  container = await reload(Bills, container)
  dialog = await openPayment()
  assert.equal(dialog.querySelector('[aria-label="Payment account"]').value, '')
  await click(button(dialog, 'Cancel'))

  setAccounts([checking, savings])
  setBillAccount(99)
  container = await reload(Bills, container)
  dialog = await openPayment()
  assert.equal(dialog.querySelector('[aria-label="Payment account"]').value, '2')
  await changeValue(dialog.querySelector('[aria-label="Payment account"]'), '1')
  assert.equal(readAccountData().transactions.length, 0)
  await click(button(dialog, 'Confirm'))
  const [transaction] = readAccountData().transactions
  assert.equal(transaction.accountId, 1)
  assert.equal(transaction.amount, -80)
  assert.equal(transaction.cleared, false)
})

test('an Every 6 Months bill appears every six calendar months in List and Calendar and keeps its schedule when edited', async () => {
  const container = await render(Bills)
  await click(button(container, 'Add bill'))
  const form = container.querySelector('[role="dialog"] form')
  const frequency = form.querySelector('[aria-label="Frequency"]')
  assert.equal([...frequency.options].find(option => option.value === 'semiannual').textContent, 'Every 6 Months')
  await changeValue(form.querySelector('[aria-label="Bill name"]'), 'Car insurance')
  await changeValue(form.querySelector('[aria-label="Amount"]'), '480')
  await changeValue(form.querySelector('[aria-label="Due date"]'), localDate())
  await changeValue(frequency, 'semiannual')
  await submit(form)

  const saved = JSON.parse(browser.localStorage.getItem('money-honey-bills')).bills.find(bill => bill.name === 'Car insurance')
  assert.equal(saved.frequency, 'semiannual')
  assert.equal(container.querySelectorAll('[aria-label="Bill row: Car insurance"]').length, 2)
  await click(button(container, 'Calendar'))
  assert.equal(container.querySelectorAll('[aria-label="Bill row: Car insurance"]').length, 1)

  await click(container.querySelector('[aria-label="Bill row: Car insurance"]'))
  const dialog = container.querySelector('[role="dialog"]')
  await click(dialog.querySelector('input[name="edit-scope"][value="schedule"]'))
  assert.equal(dialog.querySelector('select[aria-label="Frequency"]').value, 'semiannual')
})

test('bill and income Category dropdowns list active categories A–Z beneath the name and persist the choice', async () => {
  browser.localStorage.setItem('money-honey-categories', JSON.stringify({
    version: 1,
    customCategories: [{ name: 'car wash', type: 'expense' }, { name: 'Side Gig', type: 'income' }],
    builtInNames: { 'expense:Subscriptions': 'Streaming' },
    disabledBuiltIns: ['expense:Pets'],
    deletedCategories: [{ name: 'Pets', type: 'expense' }]
  }))
  let container = await render(Bills)
  await click(button(container, 'Add bill'))
  let form = container.querySelector('[role="dialog"] form')
  const nameField = form.querySelector('[aria-label="Bill name"]')
  let select = form.querySelector('select[aria-label="Category"]')
  assert.equal(nameField.nextElementSibling, select)
  assert.equal(select.value, '')
  const options = [...select.options].map(option => option.textContent)
  assert.equal(options[0], 'Select Category')
  assert.deepEqual(options.slice(1), [...options.slice(1)].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' })))
  assert.ok(options.includes('car wash') && options.includes('Streaming') && options.includes('Groceries'))
  assert.equal(options.some(option => ['Pets', 'Subscriptions', 'Side Gig', 'Paycheck'].includes(option)), false)

  await changeValue(nameField, 'Water')
  await changeValue(form.querySelector('[aria-label="Amount"]'), '40')
  await changeValue(select, 'car wash')
  await submit(form)
  let saved = JSON.parse(browser.localStorage.getItem('money-honey-bills'))
  assert.equal(saved.bills.find(bill => bill.name === 'Water').category, 'car wash')
  assert.equal(Object.hasOwn(saved.bills.find(bill => bill.name === 'Electric'), 'category'), false)

  await click(button(container, 'Money In'))
  await click(button(container, 'Add income'))
  form = container.querySelector('[role="dialog"] form')
  select = form.querySelector('select[aria-label="Category"]')
  const incomeOptions = [...select.options].map(option => option.textContent).slice(1)
  assert.deepEqual(incomeOptions, ['Child Support', 'Commission', 'Other Income', 'Paycheck', 'Side Gig'])
  await changeValue(form.querySelector('[aria-label="Income name"]'), 'Freelance')
  await changeValue(form.querySelector('[aria-label="Amount"]'), '300')
  await changeValue(select, 'Side Gig')
  await submit(form)
  saved = JSON.parse(browser.localStorage.getItem('money-honey-bills'))
  assert.equal(saved.incomes.find(income => income.name === 'Freelance').category, 'Side Gig')

  container = await reload(Bills, container)
  await click(container.querySelector('[aria-label="Bill row: Water"]'))
  select = container.querySelector('[role="dialog"] select[aria-label="Category"]')
  assert.equal(select.value, 'car wash')
  await changeValue(select, '')
  await submit(container.querySelector('[role="dialog"] form'))
  await click(container.querySelector('[aria-label="Bill row: Electric"]'))
  assert.equal(container.querySelector('[role="dialog"] select[aria-label="Category"]').value, '')
})

test('paying or receiving assigns the schedule category to the linked transaction and keeps it through date edits and reversals', async () => {
  seedData({ recurring: true, recurringIncome: true })
  const bills = JSON.parse(browser.localStorage.getItem('money-honey-bills'))
  bills.bills[0].category = 'Housing & Utilities'
  bills.incomes[0].category = 'Commission'
  browser.localStorage.setItem('money-honey-bills', JSON.stringify(bills))
  const container = await render(Bills)

  await click(button(container, 'Pay Repeating'))
  await click(button(container.querySelector('[role="dialog"]'), 'Confirm'))
  let [payment] = readAccountData().transactions
  assert.equal(payment.category, 'Housing & Utilities')
  assert.equal(payment.amount, -80)

  await click(container.querySelector('[aria-label="Show Completed"]'))
  await click(container.querySelector('[aria-label="Bill row: Repeating"]'))
  const newDate = localDate(new Date(Date.now() + 2 * 24 * 60 * 60 * 1000))
  await changeValue(container.querySelector('[role="dialog"] [aria-label="Due date"]'), newDate)
  browser.confirm = () => true
  await submit(container.querySelector('[role="dialog"] form'))
  ;[payment] = readAccountData().transactions
  assert.equal(payment.date, newDate)
  assert.equal(payment.category, 'Housing & Utilities')

  await click(button(container, 'Paid Repeating'))
  assert.equal(readAccountData().transactions.length, 0)
  assert.equal(JSON.parse(browser.localStorage.getItem('money-honey-bills')).bills[0].category, 'Housing & Utilities')
  await click(button(container, 'Pay Repeating'))
  await click(button(container.querySelector('[role="dialog"]'), 'Confirm'))
  assert.equal(readAccountData().transactions[0].category, 'Housing & Utilities')

  await click(button(container, 'Money In'))
  await click(button(container, 'Receive Paycheck'))
  await click(button(container.querySelector('[role="dialog"]'), 'Confirm'))
  const income = readAccountData().transactions.find(transaction => transaction.amount > 0)
  assert.equal(income.category, 'Commission')
  assert.equal(income.categoryType, 'income')

  const transactions = readAccountData().transactions
  const month = localDate().slice(0, 7)
  const spending = getSpendingByCategory({ transactions, month, categories: EXPENSE_CATEGORIES })
  assert.deepEqual(spending.items.map(item => [item.category, item.amount]), [['Housing & Utilities', 80]])
  assert.equal(getBudgetSpendingByCategory({ transactions, today: localDate(), categories: EXPENSE_CATEGORIES })['Housing & Utilities'], 80)
})

test('a deleted bill category is kept on the bill and history but not applied to new payments; renames follow the bill', async () => {
  const bills = JSON.parse(browser.localStorage.getItem('money-honey-bills'))
  bills.bills[0].category = 'Coffee'
  browser.localStorage.setItem('money-honey-bills', JSON.stringify(bills))
  browser.localStorage.setItem('money-honey-categories', JSON.stringify({
    version: 1,
    customCategories: [],
    deletedCategories: [{ name: 'Coffee', type: 'expense' }]
  }))
  let container = await render(Bills)
  await click(container.querySelector('[aria-label="Bill row: Electric"]'))
  const select = container.querySelector('[role="dialog"] select[aria-label="Category"]')
  assert.equal(select.value, 'Coffee')
  assert.equal(select.selectedOptions[0].textContent, 'Coffee (deleted)')
  await click(button(container.querySelector('[role="dialog"]'), 'Cancel'))
  await click(button(container, 'Pay Electric'))
  await click(button(container.querySelector('[role="dialog"]'), 'Confirm'))
  assert.equal(readAccountData().transactions[0].category, 'Other')
  assert.equal(JSON.parse(browser.localStorage.getItem('money-honey-bills')).bills[0].category, 'Coffee')

  seedData()
  const renamed = JSON.parse(browser.localStorage.getItem('money-honey-bills'))
  renamed.bills[0].category = 'Pets'
  renamed.incomes[0].category = 'Pets'
  browser.localStorage.setItem('money-honey-bills', JSON.stringify(renamed))
  const Screen = () => React.createElement(Settings, { transactions: [], onTransactionsChange: () => {} })
  container = await render(Screen)
  await click(button(container, 'Pets'))
  await changeValue(container.querySelector('[aria-label="Category name"]'), 'Animals')
  await click(button(container, 'Save'))
  const after = JSON.parse(browser.localStorage.getItem('money-honey-bills'))
  assert.equal(after.bills[0].category, 'Animals')
  assert.equal(after.incomes[0].category, 'Pets')
})

test('marking a debt bill paid stays pending until its Accounts transaction is cleared', async () => {
  seedData()
  const today = localDate()
  const nextDueDate = nextMonthlyDate(today)
  saveDebts([{
    id: 77,
    name: 'Auto loan',
    type: 'Auto Loan',
    startingBalance: 50,
    currentBalance: 50,
    interestRate: 0,
    minimumPayment: 25,
    nextPaymentDue: today,
    accountId: 1,
    billId: 1,
    paymentCalculationMethod: 'principal-only',
    paymentSchedule: createPaymentPlan([
      { dueDate: today, amount: 25 },
      { dueDate: nextDueDate, amount: 25 }
    ]),
    paymentHistory: []
  }])
  const savedBills = JSON.parse(browser.localStorage.getItem('money-honey-bills'))
  savedBills.bills[0] = {
    ...savedBills.bills[0],
    name: 'Auto loan',
    amount: 25,
    dueDate: today,
    frequency: 'monthly',
    debtId: 77,
    debtManaged: true
  }
  browser.localStorage.setItem('money-honey-bills', JSON.stringify(savedBills))
  synchronizeDebtBills(browser.localStorage)

  const billsContainer = await render(Bills)
  await click(button(billsContainer, 'Pay Auto loan'))
  const paymentDialog = billsContainer.querySelector('[role="dialog"]')
  await changeValue(paymentDialog.querySelector('[aria-label="Payment account"]'), '1')
  await changeValue(paymentDialog.querySelector('[aria-label="Actual payment date"]'), today)
  await click(button(paymentDialog, 'Confirm'))

  let debt = loadDebts(browser.localStorage)[0]
  let transaction = readAccountData().transactions.find(item => item.linkedDebtId === debt.id)
  let occurrence = getBillOccurrencesInRange(
    JSON.parse(browser.localStorage.getItem('money-honey-bills')).bills,
    today,
    today,
    readAccountData().transactions
  ).find(item => item.id === debt.billId)
  assert.equal(occurrence.paid, true)
  assert.equal(transaction.cleared, false)
  assert.equal(debt.paymentHistory[0].status, 'pending')
  assert.equal(debt.currentBalance, 50)
  assert.deepEqual(getDebtInstallmentProgress(debt, readAccountData().transactions), {
    completed: 0, total: 2, remaining: 2
  })

  const accountsContainer = await render(Accounts)
  await click(accountsContainer.querySelector('[data-account-id="1"]'))
  await click(button(accountsContainer.querySelector(`[data-transaction-id="${transaction.id}"]`), 'Mark cleared'))

  debt = loadDebts(browser.localStorage)[0]
  transaction = readAccountData().transactions.find(item => item.id === transaction.id)
  assert.equal(transaction.cleared, true)
  assert.equal(debt.paymentHistory[0].status, 'completed')
  assert.equal(debt.currentBalance, 25)
  assert.deepEqual(getDebtInstallmentProgress(debt, readAccountData().transactions), {
    completed: 1, total: 2, remaining: 1
  })
  assert.equal(readAccountData().transactions.filter(item => item.linkedDebtId === debt.id).length, 1)
  assert.equal(debt.paymentHistory.length, 1)
})
