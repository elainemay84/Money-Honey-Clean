import assert from 'node:assert/strict'
import { after, afterEach, test } from 'node:test'
import { Window } from 'happy-dom'
import { createServer } from 'vite'
import { saveDebts } from './debtData.js'
import { createPaymentPlan } from './debtSchedule.js'
import { saveBillData } from './billData.js'
import { saveAccountData } from './accountStorage.js'

const browser = new Window({ url: 'http://localhost/' })
for (const key of ['window', 'document', 'navigator', 'localStorage', 'Event', 'MouseEvent', 'HTMLElement', 'Node']) {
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
const themeMeta = browser.document.createElement('meta')
themeMeta.setAttribute('name', 'theme-color')
browser.document.head.append(themeMeta)

const React = await import('react')
const { act } = React
const { createRoot } = await import('react-dom/client')
const vite = await createServer({
  configFile: new URL('../vite.config.js', import.meta.url).pathname,
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'silent'
})
const { default: App } = await vite.ssrLoadModule('/src/App.jsx')
const roots = []

async function renderApp() {
  const container = browser.document.createElement('div')
  browser.document.body.append(container)
  const root = createRoot(container)
  roots.push(root)
  await act(async () => root.render(React.createElement(App)))
  return container
}

const findButton = (container, label) =>
  [...container.querySelectorAll('button')].find(button => button.textContent.includes(label))

const findNavigationItem = (container, label) =>
  [...container.querySelectorAll('nav > div')].find(item => item.textContent.includes(label))

async function click(button) {
  await act(async () => {
    button.dispatchEvent(new browser.MouseEvent('click', { bubbles: true, cancelable: true }))
  })
}

afterEach(async () => {
  for (const root of roots.splice(0)) await act(async () => root.unmount())
  browser.document.body.replaceChildren()
  browser.localStorage.clear()
})

after(async () => {
  await vite.close()
})

test('Themes back button returns to Settings without resetting the selected theme', async () => {
  const container = await renderApp()

  const more = findNavigationItem(container, 'More')
  assert.ok(more)
  await click(more)
  const settings = findButton(container, 'Settings')
  assert.ok(settings)
  await click(settings)
  const themes = findButton(container, 'Themes & Fonts')
  assert.ok(themes)
  await click(themes)
  const header = container.querySelector('.themes-page-header')
  assert.ok(header)
  assert.equal(header.querySelector('h1').textContent, 'Themes & Fonts')

  await click(findButton(container, 'Funky Pop'))
  assert.match(browser.document.documentElement.style.getPropertyValue('--app-background-image'), /linear-gradient/)
  assert.equal(browser.document.documentElement.style.getPropertyValue('--app-status-background'), '#F33C9A')
  assert.match(container.querySelector('.app-shell').style.getPropertyValue('--theme-page-background-image'), /linear-gradient/)
  assert.equal(browser.document.querySelector('meta[name="theme-color"]').content, '#F33C9A')

  const midnight = findButton(container, 'Midnight')
  assert.ok(midnight)
  await click(midnight)
  assert.equal(JSON.parse(browser.localStorage.getItem('money-honey-theme-settings')).themeId, 'midnight')

  const back = findButton(container, 'Settings')
  assert.ok(back)
  await click(back)

  assert.match(container.textContent, /Themes & Fonts/)
  assert.equal(JSON.parse(browser.localStorage.getItem('money-honey-theme-settings')).themeId, 'midnight')
  assert.equal(browser.document.documentElement.style.getPropertyValue('--app-background'), '#171C24')
})

test('debt audit is read-only and opens the relevant debt and transaction for review', async () => {
  const schedule = createPaymentPlan([
    { dueDate: '2099-01-01', amount: 25, paid: true },
    { dueDate: '2099-02-01', amount: 25, paid: false }
  ])
  saveDebts([
    { id: 1, name: 'Loan', type: 'Other', startingBalance: 50, currentBalance: 40, paymentHistory: [
      { id: 'p1', transactionId: 10, date: '2026-01-01', total: 25, principal: 25, installmentNumber: 1 }
    ], paymentSchedule: schedule, statementDetails: { totalRepayment: 60 }, billId: 7 },
    { id: 2, name: 'Other loan', type: 'Other', startingBalance: 100, currentBalance: 100, paymentHistory: [] }
  ], browser.localStorage)
  saveBillData({ bills: [{ id: 7, name: 'Loan', debtId: 1, amount: 25, dueDate: '2099-01-01', frequency: 'debt-installments', paymentHistory: [] }] }, browser.localStorage)
  saveAccountData([{ id: 1, name: 'Checking', type: 'Checking', openingBalance: 100, isMain: true }], [
    { id: 10, accountId: 1, name: 'Loan', date: '2026-01-01', amount: -25, linkedDebtId: 2, linkedDebtPaymentId: 'p1', category: 'Debt Payments' }
  ], browser.localStorage)
  const keys = ['money-honey-debts', 'money-honey-bills', 'money-honey-account-data']
  const before = keys.map(key => browser.localStorage.getItem(key))
  const container = await renderApp()
  await click(findNavigationItem(container, 'More'))
  await click(findButton(container, 'Settings'))
  await click(findButton(container, 'Debt Integrity Audit'))
  assert.match(container.textContent, /Loan.*Balance comparison needs review/s)
  assert.match(container.textContent, /Schedule total differs/)
  assert.match(container.textContent, /Future installment marked paid/)
  assert.match(container.textContent, /Payment linked to a different debt/)
  assert.deepEqual(keys.map(key => browser.localStorage.getItem(key)), before)
  await click(findButton(container, 'Review debt'))
  assert.ok(container.querySelector('[aria-label="Debt details"]') || findButton(container, 'Edit Debt'))
  assert.deepEqual(keys.map(key => browser.localStorage.getItem(key)), before)
  await click(findNavigationItem(container, 'More'))
  await click(findButton(container, 'Settings'))
  await click(findButton(container, 'Debt Integrity Audit'))
  await click(findButton(container, 'Review transaction #10'))
  assert.ok(container.querySelector('[aria-label="Transaction date"]'))
  await click(findButton(container, 'Cancel'))
  assert.match(container.textContent, /Debt Integrity Audit/)
  assert.deepEqual(keys.map(key => browser.localStorage.getItem(key)), before)
})

test('invalid saved debt is flagged with its original record and no storage changes', async () => {
  const invalid = JSON.stringify({ version: 1, debts: [{
    id: 8, name: 'Needs review', startingBalance: 50, currentBalance: 25, paymentHistory: [],
    paymentSchedule: { kind: 'payment-plan', frequency: 'explicit', totalInstallments: 2,
      completedInstallments: 0, remainingTotal: 25, installments: [
        { dueDate: '2027-01-01', scheduledDate: '2027-01-01', amount: 25, paid: false, installmentNumber: 1 }
      ] }
  }] })
  browser.localStorage.setItem('money-honey-debts', invalid)
  const before = [...Array(browser.localStorage.length)].map((_, i) => {
    const key = browser.localStorage.key(i)
    return [key, browser.localStorage.getItem(key)]
  })

  const container = await renderApp()
  assert.match(container.textContent, /Debt data needs review/)
  assert.match(container.textContent, /Needs review/)
  assert.match(container.textContent, /Payment plan totals must match/)
  assert.match(container.textContent, /2027-01-01/)
  await click(findButton(container, 'Check again'))
  assert.equal(browser.localStorage.getItem('money-honey-debts'), invalid)
  assert.deepEqual([...Array(browser.localStorage.length)].map((_, i) => {
    const key = browser.localStorage.key(i)
    return [key, browser.localStorage.getItem(key)]
  }), before)
})

test('duplicate debt IDs are flagged rather than allowing debts to share payment links', async () => {
  const raw = JSON.stringify({ version: 1, debts: [
    { id: 8, name: 'First', startingBalance: 50, currentBalance: 50, paymentHistory: [] },
    { id: 8, name: 'Second', startingBalance: 70, currentBalance: 70, paymentHistory: [] }
  ] })
  browser.localStorage.setItem('money-honey-debts', raw)
  const container = await renderApp()
  assert.match(container.textContent, /duplicate IDs/)
  assert.match(container.textContent, /First/)
  assert.match(container.textContent, /Second/)
  assert.equal(browser.localStorage.getItem('money-honey-debts'), raw)
})

for (const [key, raw, label] of [
  ['money-honey-account-data', JSON.stringify({ version: 1, accounts: [{ id: 1 }, { id: 1 }], transactions: [] }), 'Account'],
  ['money-honey-bills', JSON.stringify({ version: 1, bills: [], incomes: { invalid: true } }), 'Bill and income'],
  ['money-honey-pay-schedule', JSON.stringify({ version: 1, schedule: { frequency: 'weekly', nextPayday: '2026-02-30' } }), 'Pay schedule']
]) {
  test(`invalid ${label.toLowerCase()} data is shown for review without changing storage`, async () => {
    browser.localStorage.setItem(key, raw)
    const container = await renderApp()
    assert.match(container.textContent, new RegExp(`${label} data needs review`))
    assert.match(container.textContent, /No records were changed or discarded/)
    await click(findButton(container, 'Check again'))
    assert.equal(browser.localStorage.getItem(key), raw)
    assert.equal(browser.localStorage.length, 1)
  })
}

test('opening and reopening Debt does not synchronize or claim a matching bill', async () => {
  saveDebts([{ id: 1, name: 'Provider', type: 'Other', startingBalance: 100, currentBalance: 100,
    minimumPayment: 25, nextPaymentDue: '2027-01-01', paymentHistory: [] }], browser.localStorage)
  saveBillData({ bills: [{ id: 7, name: 'Provider', amount: 25, dueDate: '2027-01-01',
    frequency: 'monthly', paymentHistory: [] }] }, browser.localStorage)
  const keys = ['money-honey-debts', 'money-honey-bills']
  const before = keys.map(key => browser.localStorage.getItem(key))
  const container = await renderApp()
  await click(findNavigationItem(container, 'Debt'))
  await click(findNavigationItem(container, 'Home'))
  await click(findNavigationItem(container, 'Debt'))
  assert.deepEqual(keys.map(key => browser.localStorage.getItem(key)), before)
})
