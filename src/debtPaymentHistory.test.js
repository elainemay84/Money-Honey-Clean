import assert from 'node:assert/strict'
import { after, afterEach, test } from 'node:test'
import { Window } from 'happy-dom'
import { createServer } from 'vite'
import { createPaymentPlan } from './debtSchedule.js'
import { saveDebts } from './debtData.js'
import { saveAccountData } from './accountStorage.js'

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
const { default: Debt } = await vite.ssrLoadModule('/src/Debt.jsx')
const roots = new Set()

async function renderDebt() {
  const container = browser.document.createElement('div')
  browser.document.body.append(container)
  const root = createRoot(container)
  roots.add(root)
  await act(async () => root.render(React.createElement(Debt)))
  return container
}

async function click(element) {
  await act(async () => {
    element.dispatchEvent(new browser.MouseEvent('click', { bubbles: true, cancelable: true }))
  })
}

function shiftDate(date, days) {
  const shifted = new Date(`${date}T00:00:00Z`)
  shifted.setUTCDate(shifted.getUTCDate() + days)
  return shifted.toISOString().slice(0, 10)
}

function localDate(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

afterEach(async () => {
  for (const root of roots) {
    await act(async () => root.unmount())
  }
  roots.clear()
  browser.document.body.replaceChildren()
})

after(async () => {
  await vite.close()
  browser.happyDOM.abort()
})

test('Debt Details combines Scheduled, Pending, and Completed payments once in date order without changing records', async () => {
  browser.localStorage.clear()
  const today = localDate()
  const dueDates = [1, 2, 3].map(offset => shiftDate(today, offset))
  const debt = {
    id: 79,
    name: 'History status plan',
    type: 'Other',
    startingBalance: 70,
    currentBalance: 70,
    interestRate: 0,
    accountId: 1,
    paymentSchedule: createPaymentPlan([
      { dueDate: dueDates[0], amount: 20, paid: true },
      { dueDate: dueDates[1], amount: 20, status: 'pending' },
      { dueDate: dueDates[2], amount: 30 }
    ]),
    paymentHistory: [
      {
        id: 'completed-payment',
        transactionId: 501,
        date: today,
        total: 20,
        principal: 20,
        installmentNumber: 1,
        scheduledDueDate: dueDates[0],
        status: 'completed'
      },
      {
        id: 'pending-payment',
        transactionId: 502,
        date: today,
        total: 20,
        principal: 20,
        installmentNumber: 2,
        scheduledDueDate: dueDates[1],
        status: 'pending'
      }
    ]
  }
  const transactions = [
    {
      id: 501,
      accountId: 1,
      name: debt.name,
      amount: -20,
      date: today,
      cleared: true,
      linkedDebtId: debt.id,
      linkedDebtPaymentId: 'completed-payment'
    },
    {
      id: 502,
      accountId: 1,
      name: debt.name,
      amount: -20,
      date: today,
      cleared: false,
      linkedDebtId: debt.id,
      linkedDebtPaymentId: 'pending-payment'
    }
  ]
  saveDebts([debt])
  saveAccountData([{ id: 1, name: 'Checking', openingBalance: 100 }], transactions)
  browser.localStorage.setItem('money-honey-bills', JSON.stringify({ version: 1, bills: [], incomes: [] }))
  const storageKeys = ['money-honey-debts', 'money-honey-bills', 'money-honey-account-data']
  const before = storageKeys.map(key => browser.localStorage.getItem(key))

  const container = await renderDebt()
  await click(container.querySelector('[aria-label="Debt row: History status plan"]'))
  const history = container.querySelector('[aria-label="Payment History"]')
  const rows = [...history.querySelectorAll('[role="listitem"]')]

  assert.equal(container.querySelectorAll('[aria-label="Payment History"]').length, 1)
  assert.equal(container.querySelector('[aria-label="Future payments"]'), null)
  assert.equal(container.querySelector('[aria-label="Pending payments"]'), null)
  assert.deepEqual(rows.map(row => [
    row.querySelector('time').dateTime,
    row.querySelector('strong').textContent,
    row.querySelector('time').nextElementSibling.textContent
  ]), [
    [today, '$20.00', 'Completed'],
    [today, '$20.00', 'Pending'],
    [dueDates[2], '$30.00', 'Scheduled']
  ])
  assert.deepEqual(storageKeys.map(key => browser.localStorage.getItem(key)), before)
})
