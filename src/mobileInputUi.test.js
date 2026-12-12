import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, afterEach, test } from 'node:test'
import { Window } from 'happy-dom'
import { createServer } from 'vite'
import { THEME_PRESETS, getThemeStyle, saveCustomThemes, saveThemeSettings } from './themeData.js'

const browser = new Window({ url: 'http://localhost/', width: 390, height: 844 })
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

const css = browser.document.createElement('style')
css.textContent = readFileSync(new URL('./index.css', import.meta.url), 'utf8')
  .replace(/^@import.*$/gm, '')
browser.document.head.append(css)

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
const { default: Accounts } = await vite.ssrLoadModule('/src/Accounts.jsx')
const { default: ResponsiveText } = await vite.ssrLoadModule('/src/ResponsiveText.jsx')
const { default: StatementAutofill } = await vite.ssrLoadModule('/src/StatementAutofill.jsx')
const { default: PaymentPlanFields } = await vite.ssrLoadModule('/src/PaymentPlanFields.jsx')
let root

async function click(element) {
  assert.ok(element, 'Expected form navigation control')
  await act(async () => element.dispatchEvent(new browser.MouseEvent('click', { bubbles: true })))
}

const button = label => [...browser.document.querySelectorAll('button')]
  .find(element => element.getAttribute('aria-label') === label || element.textContent.includes(label))
const navigate = label => click([...browser.document.querySelectorAll('nav > div')]
  .find(element => element.textContent.includes(label)))

function checkControls(label) {
  const controls = [...browser.document.querySelectorAll('input, select, textarea')]
    .filter(element => !['checkbox', 'radio', 'color'].includes(element.type))
  assert.ok(controls.length, `${label} must expose editable controls`)
  const zoom = Number(browser.getComputedStyle(browser.document.querySelector('.app-shell')).zoom) || 1
  for (const control of controls) {
    if (control.type === 'number') {
      assert.equal(control.inputMode, control.step === '0.01' ? 'decimal' : 'numeric',
        `${label}: numeric fields must request the appropriate iPhone keypad`)
    }
    if (control.inputMode === 'decimal') assert.equal(control.type, 'text', `${label}: financial inputs must have no spinners`)
    for (const state of ['before', 'focused', 'after']) {
      if (state === 'focused') control.focus()
      if (state === 'after') control.blur()
      const style = browser.getComputedStyle(control)
      const name = control.getAttribute('aria-label') || control.type
      assert.ok(parseFloat(style.fontSize) * zoom >= 16, `${label}: ${name} ${state} must render at least 16px`)
      assert.equal(style.boxSizing, 'border-box', `${label}: ${name} must include padding in its width`)
      assert.equal(parseFloat(style.minWidth), 0, `${label}: ${name} must be able to shrink`)
      assert.equal(style.maxWidth, control.style.maxWidth || '100%', `${label}: ${name} must stay within its container`)
    }
  }
}

afterEach(async () => {
  if (root) await act(async () => root.unmount())
  root = undefined
  browser.document.body.replaceChildren()
  browser.localStorage.clear()
})

after(async () => {
  await vite.close()
  browser.happyDOM.abort()
})

test('expanded installment editor stacks controls and keeps only one row expanded', async () => {
  browser.happyDOM.setWindowSize({ width: 320, height: 700 })
  const container = browser.document.createElement('div')
  browser.document.body.append(container)
  root = createRoot(container)
  await act(async () => root.render(React.createElement(PaymentPlanFields, {
    rows: [
      { installmentNumber: 1, dueDate: '2026-12-18', amount: '106.55', paid: false },
      { installmentNumber: 2, dueDate: '2027-01-18', amount: '106.56', paid: false }
    ],
    onChange: () => {}, fieldStyle: {}, labelStyle: {}, allowGenerate: false
  })))
  const rows = container.querySelectorAll('.payment-plan-row')
  await click(rows[0].querySelector('summary'))
  const editor = rows[0].querySelector('.payment-plan-row-editor')
  assert.equal(browser.getComputedStyle(editor).gridTemplateColumns, 'minmax(0, 1fr)')
  assert.match(editor.textContent, /Due Date.*Amount.*Payment Status.*Remove installment/s)
  await click(rows[1].querySelector('summary'))
  assert.equal(rows[0].open, false)
  assert.equal(rows[1].open, true)
})

for (const [size, width] of [['small', 320], ['medium', 390], ['large', 932]]) {
  test(`${size} mobile appearance keeps all main form controls above the focus-zoom threshold`, async () => {
    browser.happyDOM.setWindowSize({ width, height: 844 })
    browser.localStorage.setItem('money-honey-appearance-size', size)
    const container = browser.document.createElement('div')
    browser.document.body.append(container)
    root = createRoot(container)
    await act(async () => root.render(React.createElement(App)))

    await navigate('Accounts')
    await click(button('Add account'))
    checkControls('Add account')
    await click(button('Manage accounts'))
    checkControls('Manage accounts')
    await click(button('Done'))
    await click(button('Everyday Checking'))
    checkControls('Inline transaction dates and sorting')
    await click(button('Add transaction'))
    checkControls('Add transaction')

    await navigate('Bills')
    await click(button('Add bill'))
    checkControls('Bills')
    await click(button('Close bill form'))
    await click(button('Money In'))
    await click(button('Add income'))
    assert.ok(browser.document.querySelector('textarea'))
    checkControls('Income and notes')

    await navigate('Debt')
    await click(button('Add debt'))
    await click(button('Add Manually'))
    checkControls('Debts')
    await click(button('Manage Assignees'))
    checkControls('Debt assignee manager')
    await click(button('Done'))
    checkControls('Debt form after managing assignees')

    await navigate('Budgets')
    await click(button('Other Categories'))
    await click(button('Groceries'))
    checkControls('Budget amount')
    await click(button('Cancel'))
    await click(button('Budget settings'))
    checkControls('Budget settings')

    await navigate('More')
    await click(button('Settings'))
    await click(button('Categories & Payees'))
    checkControls('Settings categories and payees')
  })
}

test('statement review keeps decimal and last-four keypads and readable controls in Small appearance', async () => {
  browser.happyDOM.setWindowSize({ width: 320, height: 844 })
  const container = browser.document.createElement('div')
  container.className = 'app-shell appearance-small'
  container.style.zoom = '0.94'
  browser.document.body.append(container)
  root = createRoot(container)
  await act(async () => root.render(React.createElement(StatementAutofill, {
    currentValues: {},
    onApply: () => assert.fail('Review must not apply automatically'),
    extract: async () => ({
      values: {
        name: 'Sample Bank', type: 'Credit Card', accountLast4: '0012',
        creditLimit: '5000', currentBalance: '800.15', interestRate: '19.99',
        minimumPayment: '25', nextPaymentDue: '2026-11-30'
      },
      missing: [], conflicts: []
    })
  })))
  await click(button('Scan / Upload Statement'))
  const input = container.querySelector('[aria-label="Statement image"]')
  Object.defineProperty(input, 'files', { value: [new browser.File(['test'], 'sample.png', { type: 'image/png' })] })
  await act(async () => input.dispatchEvent(new browser.Event('change', { bubbles: true })))
  checkControls('Statement review')
  for (const label of ['Credit Limit', 'Current Balance', 'APR', 'Minimum Payment']) {
    assert.equal(container.querySelector(`[aria-label="Scanned ${label}"]`).inputMode, 'decimal')
  }
  const suffix = container.querySelector('[aria-label="Scanned Account Last 4 Digits"]')
  assert.equal(suffix.type, 'text')
  assert.equal(suffix.inputMode, 'numeric')
  assert.equal(suffix.value, '0012')
  assert.equal(container.querySelector('[aria-label="Scanned Creditor / Debt Name"]').inputMode, '')
})

test('page titles stay centered in full-width rows independently of navigation and action controls', async () => {
  browser.happyDOM.setWindowSize({ width: 320, height: 844 })
  const container = browser.document.createElement('div')
  browser.document.body.append(container)
  root = createRoot(container)
  await act(async () => root.render(React.createElement(App)))

  function checkTitle(text, separateControls = false) {
    const title = container.querySelector('main h1')
    assert.equal(title.textContent, text)
    const style = browser.getComputedStyle(title)
    assert.equal(style.textAlign, 'center')
    assert.equal(style.overflowWrap, 'normal')
    assert.equal(style.wordBreak, 'normal')
    if (text !== 'Money, Honey 🍯') assert.doesNotMatch(title.textContent, /🍯/)
    if (separateControls) {
      const titleItem = title.closest('.page-header-title-group') ?? title
      const layout = titleItem.parentElement
      assert.equal(browser.getComputedStyle(layout).display, 'grid')
      assert.equal(browser.getComputedStyle(titleItem).gridRow, '2')
      for (const control of [...layout.children].filter(element => element !== titleItem)) {
        assert.equal(browser.getComputedStyle(control).gridRow, '1')
      }
    }
  }

  checkTitle('Money, Honey 🍯')
  await navigate('Accounts')
  checkTitle('Accounts', true)
  await click(button('Manage accounts'))
  checkTitle('Manage Accounts', true)
  await click(button('Done'))
  await click(container.querySelector('[data-account-id]'))
  checkTitle('Transactions', true)
  assert.equal(container.querySelector('.account-detail-page-header .page-header-subtitle'), null)
  await navigate('Bills')
  checkTitle('Bills')
  await navigate('Budgets')
  checkTitle('Budgets', true)
  await navigate('Debt')
  checkTitle('Debt')
  await navigate('More')
  checkTitle('More')
  await click(button('Reports'))
  checkTitle('Reports', true)
  await navigate('More')
  await click(button('Settings'))
  checkTitle('Settings')
  await click(button('Themes & Fonts'))
  checkTitle('Themes & Fonts', true)
})

test('Miami Vice uses full-height page artwork without changing other themes or financial data', async () => {
  const container = browser.document.createElement('div')
  container.id = 'root'
  browser.document.body.append(container)
  root = createRoot(container)
  await act(async () => root.render(React.createElement(App)))
  await navigate('More')
  await click(button('Settings'))
  await click(button('Themes & Fonts'))
  await click(button('Miami Vice'))
  const readPageBackground = () => browser.document.documentElement.style.getPropertyValue('--app-background-image')
  const themePageBackground = readPageBackground()
  assert.match(themePageBackground, /funky-pop\/shared-background\.png/)
  assert.match(getThemeStyle('funky-pop').cardBackground, /linear-gradient/)
  const before = browser.localStorage.getItem('money-honey-account-data')
  await navigate('Accounts')
  const shell = container.querySelector('.app-shell')
  const appCss = readFileSync(new URL('./index.css', import.meta.url), 'utf8')
  assert.match(appCss, /\.app-shell\.theme-customized\s*\{\s*background:\s*transparent !important;/)
  const interiorBackground = readPageBackground()
  assert.match(interiorBackground, /funky-pop\/shared-background\.png/)
  assert.equal(interiorBackground, themePageBackground)
  assert.equal(browser.getComputedStyle(container).minHeight, '100svh')
  assert.equal(browser.getComputedStyle(shell).minHeight, '0')
  assert.ok(container.querySelector('nav'))
  await click(container.querySelector('[data-account-id]'))
  assert.match(readPageBackground(), /funky-pop\/shared-background\.png/)
  await navigate('Home')
  assert.match(readPageBackground(), /funky-pop\/home-background\.png/)
  await navigate('More')
  await click(button('Settings'))
  await click(button('Themes & Fonts'))
  await click(button('Pink Sugar'))
  const pinkSugarBackground = readPageBackground()
  await navigate('Accounts')
  assert.equal(readPageBackground(), pinkSugarBackground)
  assert.notEqual(pinkSugarBackground, themePageBackground)
  assert.equal(browser.localStorage.getItem('money-honey-account-data'), before)
})

test('Bills places both segmented controls below its centered title and preserves all mode switches', async () => {
  browser.happyDOM.setWindowSize({ width: 320, height: 844 })
  const container = browser.document.createElement('div')
  browser.document.body.append(container)
  root = createRoot(container)
  await act(async () => root.render(React.createElement(App)))
  await navigate('Bills')
  const header = container.querySelector('.bills-page-header')
  assert.equal(header.firstElementChild.tagName, 'H1')
  assert.equal(browser.getComputedStyle(header.firstElementChild).textAlign, 'center')
  const controls = header.lastElementChild
  assert.equal(browser.getComputedStyle(controls).display, 'grid')
  assert.deepEqual([...controls.children].map(group => group.getAttribute('aria-label')), ['Money flow', 'Bills view'])
  assert.deepEqual([...controls.querySelectorAll('button')].map(control => control.textContent), ['Money Out', 'Money In', 'List', 'Calendar'])
  for (const control of controls.querySelectorAll('button')) {
    assert.equal(browser.getComputedStyle(control).minHeight, '40px')
    assert.equal(browser.getComputedStyle(control.firstElementChild).whiteSpace, 'nowrap')
  }
  const before = ['money-honey-account-data', 'money-honey-bills'].map(key => browser.localStorage.getItem(key))
  assert.ok(container.querySelector('[aria-label="Show Completed"]'))
  await click(button('Calendar'))
  assert.equal(button('Calendar').getAttribute('aria-pressed'), 'true')
  assert.ok(container.querySelector('[aria-label="Monthly total due"]'))
  await click(button('Money In'))
  assert.equal(button('Money In').getAttribute('aria-pressed'), 'true')
  assert.ok(container.querySelector('[aria-label="Monthly total incoming"]'))
  await click(button('List'))
  assert.equal(button('List').getAttribute('aria-pressed'), 'true')
  assert.ok(container.querySelector('[aria-label="Show Completed"]'))
  await click(button('Money Out'))
  assert.equal(button('Money Out').getAttribute('aria-pressed'), 'true')
  assert.ok(container.querySelector('[aria-label="Add bill"]'))
  assert.ok(container.querySelector('nav'))
  assert.deepEqual(['money-honey-account-data', 'money-honey-bills'].map(key => browser.localStorage.getItem(key)), before)
})

test('Pink Sugar controls use the rose palette without overriding paid or destructive actions', async () => {
  const theme = THEME_PRESETS.find(item => item.id === 'pink-sugar')
  saveThemeSettings({ ...theme, themeId: theme.id })
  const container = browser.document.createElement('div')
  browser.document.body.append(container)
  root = createRoot(container)
  await act(async () => root.render(React.createElement(App, { onStartStorageUpgrade: () => {} })))
  const style = element => browser.getComputedStyle(element)
  const assertColors = (element, background, color) => {
    assert.ok(element)
    assert.equal(style(element).backgroundColor.toLowerCase(), background)
    assert.equal(style(element).color.toLowerCase(), color)
  }

  await navigate('Bills')
  assertColors(button('Money Out'), '#a64e64', '#ffffff')
  assertColors(button('Money In'), '#fce9ed', '#851c3c')
  assert.equal(style(button('Money Out').firstElementChild).color.toLowerCase(), '#ffffff')
  await click(button('Calendar'))
  assertColors(button('Calendar'), '#a64e64', '#ffffff')
  assertColors(button('List'), '#fce9ed', '#851c3c')

  await navigate('More')
  await click(button('Settings'))
  assertColors(container.querySelector(".settings-appearance-options button[aria-pressed='true']"), '#a64e64', '#ffffff')
  assertColors(container.querySelector(".settings-appearance-options button[aria-pressed='false']"), '#fce9ed', '#851c3c')
  assertColors(container.querySelector('.settings-menu-icon'), '#f8cdd5', '#851c3c')

  await click(button('Categories & Payees'))
  assertColors(button('Add category'), '#a64e64', '#ffffff')
  assertColors(button('Groceries'), '#f8cdd5', '#851c3c')
  await click(button('Groceries'))
  assertColors(button('Save'), '#a64e64', '#ffffff')
  await click(button('Delete Category'))
  const deleteAction = [...container.querySelectorAll('[role="dialog"] button')].find(item => item.textContent.trim() === 'Delete')
  assert.equal(style(deleteAction).backgroundColor.toLowerCase(), '#9b463e')
  assert.equal(style(deleteAction).color.toLowerCase(), '#ffffff')

  await navigate('More')
  await click(button('Settings'))
  await click(button('Backup & Transfer'))
  assertColors(button('Download Backup'), '#a64e64', '#ffffff')
  assertColors(container.querySelector('input[type="file"]'), '#fce9ed', '#851c3c')

  const fixture = browser.document.createElement('section')
  fixture.innerHTML = '<button class="theme-status-action" aria-pressed="false">Pay</button><button class="theme-status-action theme-status-action-recorded" aria-pressed="true" style="background: #D8EFDF">Paid</button>'
  container.querySelector('main').append(fixture)
  assertColors(fixture.firstElementChild, '#a64e64', '#ffffff')
  assert.equal(style(fixture.lastElementChild).backgroundColor.toLowerCase(), '#d8efdf')
  assert.equal(style(fixture.lastElementChild).color.toLowerCase(), '#1d6339')
})

test('account register keeps compact secondary dates over zoom-safe native pickers and fitted totals', async () => {
  browser.happyDOM.setWindowSize({ width: 320, height: 844 })
  browser.localStorage.setItem('money-honey-account-data', JSON.stringify({
    version: 1,
    accounts: [{
      id: 1, name: 'Investments', type: 'Investment', openingBalance: 123456.78,
      openingDate: '2026-11-01', defaultCleared: false, archived: false
    }],
    transactions: [
      { id: 1, sequence: 1, accountId: 1, name: 'A long deposit description', amount: 1000000, date: '2026-11-02', cleared: true },
      { id: 2, sequence: 2, accountId: 1, name: 'Pending expense', amount: -123456.78, date: '2026-11-03', cleared: false }
    ]
  }))
  const container = browser.document.createElement('div')
  container.className = 'theme-typography theme-customized appearance-small app-shell'
  container.style.setProperty('--theme-line-spacing', '1.65')
  browser.document.body.append(container)
  root = createRoot(container)
  await act(async () => root.render(React.createElement(Accounts)))
  await click(container.querySelector('[data-account-id="1"]'))
  const before = browser.localStorage.getItem('money-honey-account-data')
  const rows = [...container.querySelectorAll('.account-transaction-row')]
  assert.equal(rows.length, 2)
  for (const row of rows) {
    const name = row.querySelector('.account-transaction-name')
    const date = row.querySelector('.account-transaction-date')
    const time = date.querySelector('time')
    const picker = date.querySelector('input[type="date"]')
    const amount = row.querySelector('.account-transaction-amount')
    const running = row.querySelector('.account-transaction-running')
    const values = row.querySelector('.account-transaction-values')
    const style = element => browser.getComputedStyle(element)
    assert.equal(style(name).fontSize, '14px')
    assert.equal(name.tagName, 'STRONG')
    assert.equal(style(time).fontSize, '11px')
    assert.equal(time.dateTime, picker.value)
    assert.ok(date.querySelector('svg[aria-hidden="true"]'))
    assert.equal(style(picker).position, 'absolute')
    assert.equal(style(picker).opacity, '0')
    assert.ok(parseFloat(style(picker).fontSize) * 0.94 >= 16)
    assert.equal(style(date).minHeight, '24px')
    assert.equal(style(name).lineHeight, '1.2')
    assert.equal(style(running).lineHeight, '1.2')
    assert.equal(style(amount).fontSize, '14px')
    assert.equal(style(running).fontSize, '11px')
    assert.equal(style(amount).textAlign, 'right')
    assert.equal(style(running).textAlign, 'right')
    assert.equal(style(values).textAlign, 'right')
    assert.equal(style(values).fontVariantNumeric, 'tabular-nums')
    assert.equal(style(amount).fontVariantNumeric, 'tabular-nums')
    assert.equal(style(running).fontVariantNumeric, 'tabular-nums')
    assert.equal(style(amount).whiteSpace, 'nowrap')
    assert.equal(style(running).whiteSpace, 'nowrap')
    assert.equal(amount.nextElementSibling, running)
    assert.equal(row.style.padding, '2px 0px')
    assert.equal(style(row).paddingRight, '0px')
    assert.ok(row.style.borderBottom)
  }
  assert.deepEqual(rows.map(row => row.querySelector('.account-transaction-amount').textContent), ['-$123,456.78', '$1,000,000.00'])
  assert.deepEqual(rows.map(row => row.querySelector('.account-transaction-running').textContent), ['$1,000,000.00', '$1,123,456.78'])
  assert.deepEqual(rows.map(row => row.querySelector('.account-transaction-date time').textContent), ['11/3/2026', '11/2/2026'])
  assert.equal(rows[0].querySelector('button').getAttribute('aria-pressed'), 'false')
  assert.equal(rows[1].querySelector('button').getAttribute('aria-pressed'), 'true')
  // Happy DOM uses the fallback; browsers use the theme-aware color-mix declaration.
  assert.equal(browser.getComputedStyle(rows[0]).backgroundColor, 'rgba(184, 117, 34, 0.08)')
  assert.equal(browser.getComputedStyle(rows[1]).backgroundColor, 'transparent')
  assert.equal(browser.getComputedStyle(rows[0]).transition, 'background-color 180ms ease')
  assert.match(css.textContent, /\.account-transaction-row-uncleared\s*\{[^}]*background-color:\s*color-mix\(in srgb, var\(--theme-accent, #B87522\) 8%, transparent\)/)
  for (const selector of ['.account-transaction-name', '.account-transaction-date', '.account-transaction-amount', '.account-transaction-running']) {
    assert.equal(browser.getComputedStyle(rows[0].querySelector(selector)).backgroundColor, '', `${selector} must not cover the row tint`)
  }
  assert.deepEqual([...container.querySelector('[aria-label="Transaction sorting order"]').options].map(option => option.value), ['desc', 'asc'])
  assert.ok(container.querySelector('.account-summary-card'))
  assert.equal(container.querySelector('.account-detail-page-header .page-header-main-title').textContent, 'Transactions')
  assert.equal(container.querySelector('.account-detail-page-header .page-header-subtitle'), null)
  assert.equal(container.querySelector('.account-transactions-title'), null)
  assert.equal(browser.getComputedStyle(container.querySelector('[aria-label="Transaction sorting order"]').parentElement).justifyContent, 'flex-end')
  assert.doesNotMatch(css.textContent, /\.account-transactions \.account-transaction-row\s*\{[^}]*padding-right:\s*70px/)
  assert.equal(browser.localStorage.getItem('money-honey-account-data'), before)
  const sort = container.querySelector('[aria-label="Transaction sorting order"]')
  await act(async () => {
    sort.value = 'asc'
    sort.dispatchEvent(new browser.Event('change', { bubbles: true }))
  })
  assert.deepEqual([...container.querySelectorAll('.account-transaction-row')].map(row => row.dataset.transactionId), ['1', '2'])
  assert.deepEqual([...container.querySelectorAll('.account-transaction-running')].map(element => element.textContent), ['$1,123,456.78', '$1,000,000.00'])
  assert.equal(browser.localStorage.getItem('money-honey-account-data'), before)
})

const shortcutThemes = [
  ...THEME_PRESETS.filter(theme => ['honey-classic', 'forest-cabin', 'funky-pop', 'moody-plum', 'midnight'].includes(theme.id)),
  ...['#FFFFFF', '#171C24', '#777777'].map((card, index) => ({
    ...THEME_PRESETS[0],
    id: `custom-shortcuts-${index}`,
    name: `Custom shortcuts ${index}`,
    colors: { background: card, card, accent: '#825BA5', text: index === 0 ? '#241B14' : '#FFFFFF' }
  }))
]

for (const theme of shortcutThemes) {
  test(`${theme.name}: Home reuses Debt floating styles and only income amounts are green`, async () => {
    if (theme.id.startsWith('custom-')) saveCustomThemes([theme])
    saveThemeSettings({ ...theme, themeId: theme.id })
    browser.localStorage.setItem('money-honey-account-data', JSON.stringify({
      version: 1,
      accounts: [{
        id: 1, name: 'Main Checking', type: 'Checking', openingBalance: 100,
        openingDate: '2026-11-01', defaultCleared: true, isMain: true
      }],
      transactions: [
        { id: 1, name: 'Income', amount: 100, categoryType: 'income', category: 'Paycheck', cleared: true },
        { id: 2, name: 'Deposit', amount: 20, cleared: false },
        { id: 3, name: 'Expense', amount: -500, category: 'Groceries', cleared: false },
        { id: 4, name: 'Incoming transfer', amount: 50, type: 'transfer', cleared: true },
        { id: 5, name: 'Transfer from savings', amount: 50, cleared: false },
        { id: 6, name: 'Refund', amount: 30, categoryType: 'expense', category: 'Groceries', cleared: true },
        { id: 7, name: 'Debt credit', amount: 10, linkedDebtId: 7, cleared: true },
        { id: 8, name: 'Moved money', amount: 50, transferId: 'move-1', cleared: true },
        { id: 9, name: 'Moved money again', amount: 50, isTransfer: true, cleared: false }
      ].map(item => ({ ...item, accountId: 1, sequence: item.id, date: '2026-11-02' }))
    }))
    const container = browser.document.createElement('div')
    browser.document.body.append(container)
    root = createRoot(container)
    await act(async () => root.render(React.createElement(App)))
    const saved = browser.localStorage.getItem('money-honey-account-data')
    const style = element => browser.getComputedStyle(element)
    const mainButton = container.querySelector('.home-fab > button')
    const homeStyle = style(mainButton)
    const dimensions = ['width', 'height', 'borderRadius', 'boxShadow', 'backgroundColor', 'color']
    const homeValues = dimensions.map(key => homeStyle[key])
    assert.equal(homeStyle.width, '60px')
    assert.equal(homeStyle.height, '60px')
    assert.equal(homeStyle.borderRadius, '50%')
    assert.equal(style(container.querySelector('.home-fab')).position, 'fixed')
    assert.equal(style(container.querySelector('main > .responsive-text')).textAlign, 'center')
    await click(mainButton)
    const options = [...container.querySelectorAll('#home-add-actions button')]
    assert.equal(options.length, 2)
    for (const option of options) {
      assert.equal(style(option).backgroundColor, homeStyle.backgroundColor)
      assert.equal(style(option).color, homeStyle.color)
      assert.equal(style(option.querySelector('.debt-fab-label')).color, homeStyle.color)
      assert.equal(style(option).width, '100%')
      assert.equal(style(option).minHeight, '56px')
    }
    await navigate('Debt')
    assert.deepEqual(dimensions.map(key => style(container.querySelector('.debt-fab-toggle'))[key]), homeValues)
    await navigate('Home')
    await click(button('Open quick add menu'))
    await click(button('Main Account'))
    const normal = style(container.querySelector('.account-transaction-name')).color
    for (const row of container.querySelectorAll('.account-transaction-row')) {
      const amountColor = style(row.querySelector('.account-transaction-amount')).color
      const runningColor = style(row.querySelector('.account-transaction-running')).color
      assert.equal(runningColor, normal, `Running balance for ${row.dataset.transactionId}`)
      if (['1', '2'].includes(row.dataset.transactionId)) {
        assert.notEqual(amountColor, normal)
        const [red, green, blue] = amountColor.startsWith('#')
          ? amountColor.slice(1).match(/../g).map(channel => Number.parseInt(channel, 16))
          : amountColor.match(/\d+/g).map(Number)
        assert.ok(green > red && green > blue, `${amountColor} must be green`)
      } else {
        assert.equal(amountColor, normal, `Non-income amount for ${row.dataset.transactionId}`)
      }
    }
    assert.equal(container.querySelector('[data-transaction-id="1"] .account-transaction-running').textContent, '$200.00')
    assert.equal(container.querySelector('[data-transaction-id="3"] .account-transaction-running').textContent, '-$280.00')
    assert.ok(container.querySelector('[data-transaction-id="2"]').classList.contains('account-transaction-row-uncleared'))
    assert.equal(browser.localStorage.getItem('money-honey-account-data'), saved)
  })
}

test('payee dropdown stays within the dialog above a reduced mobile viewport and keeps its save action accessible', async () => {
  browser.happyDOM.setWindowSize({ width: 390, height: 450 })
  browser.localStorage.setItem('money-honey-payees', JSON.stringify({
    version: 1, payees: ['Alpha', 'Alpine', 'Alps', 'Almond', 'Alfred', 'Alaska']
  }))
  const container = browser.document.createElement('div')
  browser.document.body.append(container)
  root = createRoot(container)
  await act(async () => root.render(React.createElement(App)))
  await click(button('Open quick add menu'))
  await click(button('Quick Add Transaction'))
  const dialog = container.querySelector('[role="dialog"]')
  const input = dialog.querySelector('[aria-label="Payee or description"]')
  dialog.getBoundingClientRect = () => ({ bottom: 400 })
  input.getBoundingClientRect = () => ({ bottom: 250 })
  await act(async () => input.focus())
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(browser.HTMLInputElement.prototype, 'value').set
    setter.call(input, 'Al')
    input.dispatchEvent(new browser.Event('input', { bubbles: true }))
    input.dispatchEvent(new browser.Event('change', { bubbles: true }))
    browser.dispatchEvent(new browser.Event('resize'))
  })
  const menu = dialog.querySelector('.payee-autocomplete-menu')
  assert.equal(menu.style.getPropertyValue('--payee-menu-max-height'), '144px')
  assert.equal(browser.getComputedStyle(menu).position, 'absolute')
  assert.equal(browser.getComputedStyle(menu.querySelector('[role="listbox"]')).overflowY, 'auto')
  assert.equal(browser.getComputedStyle(button('Save as New Payee')).flexShrink, '0')
  assert.equal(menu.querySelectorAll('[role="option"]').length, 6)
})

test('mobile sizing covers other editable control types without changing theme styling or desktop sizing', () => {
  browser.document.body.innerHTML = `<label style="font-size: 12px; font-family: Georgia; color: rgb(73, 51, 32)">
    <input type="search" style="font-size: 11px; width: 100%; padding: 10px">
    <input type="email"><input type="tel"><input type="password"><input type="datetime-local">
    <textarea style="font-size: 12px"></textarea>
    <div contenteditable="plaintext-only" style="font-size: 12px"></div>
    <input type="checkbox" style="font-size: 11px; width: 13px">
  </label>`
  browser.happyDOM.setWindowSize({ width: 390, height: 844 })
  for (const control of browser.document.querySelectorAll('input:not([type="checkbox"]), textarea, [contenteditable]')) {
    assert.ok(parseFloat(browser.getComputedStyle(control).fontSize) >= 16)
  }
  const checkbox = browser.document.querySelector('[type="checkbox"]')
  assert.equal(browser.getComputedStyle(checkbox).width, '13px')
  assert.equal(browser.getComputedStyle(checkbox).fontSize, '11px')

  const input = browser.document.querySelector('[type="search"]')
  const mobile = browser.getComputedStyle(input)
  const theme = { fontFamily: mobile.fontFamily, color: mobile.color, padding: mobile.padding }
  const desktopBrowser = new Window({ width: 1280, height: 844 })
  const desktopCss = desktopBrowser.document.createElement('style')
  desktopCss.textContent = css.textContent
  desktopBrowser.document.head.append(desktopCss)
  desktopBrowser.document.body.innerHTML = browser.document.body.innerHTML
  const desktop = desktopBrowser.getComputedStyle(desktopBrowser.document.querySelector('[type="search"]'))
  assert.equal(desktop.fontSize, '11px')
  assert.deepEqual({ fontFamily: desktop.fontFamily, color: desktop.color, padding: desktop.padding }, theme)
  desktopBrowser.happyDOM.abort()
})

async function withTextGeometry(callback) {
  const prototype = browser.HTMLElement.prototype
  const descriptors = ['clientWidth', 'offsetWidth'].map(key => [key, Object.getOwnPropertyDescriptor(prototype, key)])
  const geometry = { width: 140, glyphWidth: 0.75 }
  Object.defineProperty(prototype, 'clientWidth', { configurable: true, get: () => geometry.width })
  Object.defineProperty(prototype, 'offsetWidth', {
    configurable: true,
    get() {
      return Math.ceil(this.textContent.length * parseFloat(browser.getComputedStyle(this).fontSize) * geometry.glyphWidth)
    }
  })
  try {
    await callback(geometry)
  } finally {
    for (const [key, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(prototype, key, descriptor)
      else delete prototype[key]
    }
  }
}

test('responsive titles fit whole words, respond to wider fonts, and restore their original size when space returns', async () => {
  await withTextGeometry(async geometry => {
    const container = browser.document.createElement('div')
    browser.document.body.append(container)
    root = createRoot(container)
    const renderTitle = async (text, family = 'Georgia') => {
      await act(async () => root.render(React.createElement(ResponsiveText, {
        style: { '--responsive-base-size': '30px', fontFamily: family }
      }, text)))
      return container.querySelector('h1')
    }

    let title = await renderTitle('Investments')
    const firstSize = parseFloat(browser.getComputedStyle(title).fontSize)
    assert.ok(firstSize < 30)
    assert.ok(firstSize * 'Investments'.length * geometry.glyphWidth <= geometry.width)
    assert.equal(title.textContent, 'Investments')
    assert.equal(title.querySelector('[aria-hidden]'), null)
    assert.equal(browser.getComputedStyle(title).overflowWrap, 'normal')

    geometry.glyphWidth = 1
    title = await renderTitle('Investments', 'Rye')
    assert.ok(parseFloat(browser.getComputedStyle(title).fontSize) < firstSize)
    assert.equal(browser.getComputedStyle(title).fontFamily, 'Rye')

    geometry.width = 400
    title = await renderTitle('Investments', 'Rye')
    assert.equal(browser.getComputedStyle(title).fontSize, '30px')
    geometry.width = 240
    title = await renderTitle('Long account name')
    assert.equal(browser.getComputedStyle(title).fontSize, '30px')
    assert.equal(title.textContent, 'Long account name')
  })
})

test('responsive currency text keeps every digit visible instead of overflowing its cell', async () => {
  await withTextGeometry(async geometry => {
    geometry.width = 90
    const container = browser.document.createElement('div')
    browser.document.body.append(container)
    root = createRoot(container)
    for (const value of ['$123,456.78', '-$12,345,678.90']) {
      await act(async () => root.render(React.createElement(ResponsiveText, {
        as: 'strong',
        className: 'account-summary-value'
      }, value)))
      const amount = container.querySelector('strong')
      assert.equal(amount.textContent, value)
      assert.ok(parseFloat(browser.getComputedStyle(amount).fontSize) * value.length * geometry.glyphWidth <= geometry.width)
      assert.equal(browser.getComputedStyle(amount).whiteSpace, 'nowrap')
    }
  })

})

test('unwrapped segmented-control labels fit the whole phrase rather than individual words', async () => {
  await withTextGeometry(async geometry => {
    geometry.width = 60
    const container = browser.document.createElement('div')
    container.className = 'bills-segmented-control'
    browser.document.body.append(container)
    root = createRoot(container)
    await act(async () => root.render(React.createElement(ResponsiveText, { as: 'span' }, 'Money Out')))
    const label = container.querySelector('.responsive-text')
    const size = parseFloat(browser.getComputedStyle(label).fontSize)
    assert.ok(size < 12)
    assert.ok(size * 'Money Out'.length * geometry.glyphWidth <= geometry.width)
    assert.equal(label.textContent, 'Money Out')
  })
})
