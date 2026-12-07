import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'

async function seed(page) {
  await page.goto('/storage-test.html')
  return page.evaluate(async () => {
    const { saveAccountData } = await import('/src/accountStorage.js')
    const { createBackupSnapshot } = await import('/src/backupData.js')
    const { saveBillData, savePaySchedule } = await import('/src/billData.js')
    const { saveBudgets } = await import('/src/budgetData.js')
    const { saveDebts } = await import('/src/debtData.js')
    const { savePayoffPlan } = await import('/src/payoffPlannerData.js')
    saveAccountData([{ id: 1, name: 'Synthetic account', type: 'Checking', openingBalance: 200, isMain: true }], [])
    saveBillData({ bills: [], incomes: [] })
    savePaySchedule({ frequency: 'weekly', nextPayday: '2098-01-08' })
    saveDebts([{ id: 1, name: 'Synthetic debt', type: 'Other', startingBalance: 100, currentBalance: 100,
      minimumPayment: 25, interestRate: 0, paymentHistory: [] }])
    saveBudgets({ Groceries: 100 }, 'manual')
    savePayoffPlan({ method: 'snowball', extraMonthlyPayment: 10, debtChoices: [{ id: 1, included: true }], customOrder: [1] })
    return createBackupSnapshot().data
  })
}

async function snapshot(page) {
  return page.evaluate(async () => {
    const { createBackupSnapshot } = await import('/src/backupData.js')
    return createBackupSnapshot(window.indexedSession.storage).data
  })
}

async function legacySnapshot(page) {
  return page.evaluate(async () => {
    const { createBackupSnapshot } = await import('/src/backupData.js')
    return createBackupSnapshot().data
  })
}

async function navigate(page, label) {
  await page.locator('.theme-nav-item, .theme-nav-item-active').filter({ hasText: label }).click()
}

test.beforeEach(async ({ context }) => {
  await context.route('**/storage-test.html', route => route.fulfill({
    contentType: 'text/html', body: '<!doctype html><title>Synthetic fixture</title>'
  }))
})

test('full app reads its dashboard and budgets from IndexedDB and exports and restores that snapshot', async ({ page }) => {
  const legacy = await seed(page)
  await page.goto('/e2e-storage/app.html')
  await expect(page.getByText('Bills Before Payday')).toBeVisible()
  await expect(page.getByText('$100.00', { exact: true }).first()).toBeVisible()
  expect(await snapshot(page)).toEqual(legacy)

  await navigate(page, 'Budgets')
  await page.getByRole('button', { name: /Groceries/ }).click()
  await page.getByLabel('Monthly budget amount').fill('250')
  await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('dialog')).toBeHidden()
  await expect(page.getByText('$250.00', { exact: true }).first()).toBeVisible()
  await navigate(page, 'Home')
  await expect(page.getByText('$250.00', { exact: true }).first()).toBeVisible()
  expect(await legacySnapshot(page)).toEqual(legacy)

  await navigate(page, 'More')
  await page.getByRole('button', { name: /^Settings/ }).click()
  await page.getByRole('button', { name: /Backup & Transfer/ }).click()
  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download Backup' }).click()
  const backup = JSON.parse(await readFile(await (await downloadPromise).path(), 'utf8'))
  expect(JSON.parse(backup.data['money-honey-manual-budgets']).budgets.Groceries).toBe(250)
  expect(backup.data['money-honey-payoff-plan']).toBe(legacy['money-honey-payoff-plan'])
  backup.data['money-honey-manual-budgets'] = '{"budgets":{"Groceries":175}}'
  delete backup.data['money-honey-payoff-plan']
  await page.getByLabel('Backup file').setInputFiles({
    name: 'older-synthetic-backup.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(backup))
  })
  await page.getByRole('button', { name: 'Restore Backup' }).click()
  await Promise.all([
    page.waitForNavigation({ waitUntil: 'domcontentloaded' }),
    page.getByRole('button', { name: 'Continue', exact: true }).click()
  ])
  await expect(page.getByText('Backup Restored!')).toBeVisible()
  const restored = await snapshot(page)
  expect(JSON.parse(restored['money-honey-manual-budgets']).budgets.Groceries).toBe(175)
  expect(restored['money-honey-payoff-plan']).toBe(legacy['money-honey-payoff-plan'])
  expect(await legacySnapshot(page)).toEqual(legacy)
})

test('full-app test mode opens Bills and Debt without changing localStorage', async ({ page }) => {
  const legacy = await seed(page)
  await page.goto('/e2e-storage/app.html')
  await navigate(page, 'Bills')
  await expect(page.getByRole('button', { name: 'Add bill' })).toBeVisible()
  await navigate(page, 'Debt')
  await expect(page.getByRole('button', { name: 'Add debt', exact: true })).toBeVisible()
  expect(await snapshot(page)).toEqual(legacy)
  expect(await legacySnapshot(page)).toEqual(legacy)
})

test('a dashboard refreshes another tab’s committed financial data without touching legacy data', async ({ page, context }) => {
  const legacy = await seed(page)
  await page.goto('/e2e-storage/app.html')
  const other = await context.newPage()
  await other.goto('/e2e-storage/app.html')
  await navigate(other, 'Budgets')
  await other.getByRole('button', { name: /Groceries/ }).click()
  await other.getByLabel('Monthly budget amount').fill('250')
  await other.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click()
  await expect(other.getByRole('dialog')).toBeHidden()
  await page.bringToFront()
  await expect(page.getByText('$250.00', { exact: true }).first()).toBeVisible()
  expect(JSON.parse((await snapshot(page))['money-honey-manual-budgets']).budgets.Groceries).toBe(250)
  expect(await legacySnapshot(page)).toEqual(legacy)
})

test('a dashboard defers cross-tab refresh while a dialog is open', async ({ page, context }) => {
  const legacy = await seed(page)
  await page.goto('/e2e-storage/app.html')
  await page.getByRole('button', { name: 'Open daily spending allowance explanation' }).click()
  const other = await context.newPage()
  await other.goto('/e2e-storage/app.html')
  await navigate(other, 'Budgets')
  await other.getByRole('button', { name: /Groceries/ }).click()
  await other.getByLabel('Monthly budget amount').fill('250')
  await other.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click()
  await expect(other.getByRole('dialog')).toBeHidden()
  await page.bringToFront()
  await expect(page.getByRole('dialog', { name: 'Your Daily Allowance' })).toBeVisible()
  expect((await snapshot(page))['money-honey-manual-budgets']).toBe(legacy['money-honey-manual-budgets'])
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
  await expect(page.getByText('$250.00', { exact: true }).first()).toBeVisible({ timeout: 10_000 })
  expect(await legacySnapshot(page)).toEqual(legacy)
})

test('appearance size saves in IndexedDB and survives reopening without altering legacy preferences', async ({ page }) => {
  const legacy = await seed(page)
  await page.goto('/e2e-storage/app.html')
  await navigate(page, 'More')
  await page.getByRole('button', { name: /^Settings/ }).click()
  await page.getByRole('button', { name: 'Large', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Large', exact: true })).toHaveAttribute('aria-pressed', 'true')
  const saved = await snapshot(page)
  expect(saved['money-honey-appearance-size']).toBe('large')
  expect(await legacySnapshot(page)).toEqual(legacy)
  await page.reload()
  await expect(page.locator('.app-shell')).toHaveClass(/appearance-large/)
  expect(await snapshot(page)).toEqual(saved)
})

for (const [kind, title, confirm] of [
  ['reset', 'Reset App Data', 'Yes, Reset App Data'],
  ['delete', 'Delete Profile', 'Yes, Delete Profile']
]) {
  test(`${title} uses the existing confirmation and backup, then commits the production plan`, async ({ page }) => {
    const legacy = await seed(page)
    await page.goto('/e2e-storage/app.html')
    await navigate(page, 'More')
    await page.getByRole('button', { name: /^Settings/ }).click()
    await page.getByRole('button', { name: new RegExp(title) }).click()
    const expected = await page.evaluate(async ({ kind, legacy }) => {
      const { planProfileAction } = await import('/src/profileData.js')
      const plan = planProfileAction(kind, { getItem: key => legacy[key] ?? null })
      return { ...legacy, ...plan }
    }, { kind, legacy })
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Download Backup' }).click()
    const backup = JSON.parse(await readFile(await (await download).path(), 'utf8'))
    expect(backup.data).toEqual(legacy)
    const code = await page.getByLabel('Confirmation code').textContent()
    await page.getByLabel('Type the code to continue').fill(code.trim())
    await page.getByRole('button', { name: 'Continue', exact: true }).click()
    await expect(page.getByLabel('Final confirmation')).toBeVisible()
    await page.getByRole('button', { name: confirm }).click()
    await expect(page.getByText(kind === 'reset' ? 'App Data Reset' : 'Profile Deleted', { exact: true })).toBeVisible()
    expect(await snapshot(page)).toEqual(expected)
    expect(await legacySnapshot(page)).toEqual(legacy)
    await page.reload()
    expect(await snapshot(page)).toEqual(expected)
  })

  test(`${title} leaves every staged and legacy record intact when its commit fails`, async ({ page }) => {
    const legacy = await seed(page)
    await page.goto('/e2e-storage/app.html')
    await navigate(page, 'More')
    await page.getByRole('button', { name: /^Settings/ }).click()
    await page.getByRole('button', { name: new RegExp(title) }).click()
    const code = await page.getByLabel('Confirmation code').textContent()
    await page.getByLabel('Type the code to continue').fill(code.trim())
    await page.getByRole('button', { name: 'Continue', exact: true }).click()
    await page.evaluate(() => {
      window.originalPut = IDBObjectStore.prototype.put
      IDBObjectStore.prototype.put = function () { throw new Error('Synthetic profile commit failure') }
    })
    await page.getByRole('button', { name: confirm }).click()
    await expect(page.getByRole('alert')).toContainText('Synthetic profile commit failure')
    expect(await snapshot(page)).toEqual(legacy)
    expect(await legacySnapshot(page)).toEqual(legacy)
    await page.evaluate(() => { IDBObjectStore.prototype.put = window.originalPut })
    await page.reload()
    expect(await snapshot(page)).toEqual(legacy)
  })
}

test('category rename commits related transactions, bill schedules and debts together', async ({ page }) => {
  await seed(page)
  const legacy = await page.evaluate(async () => {
    const { saveAccountData } = await import('/src/accountStorage.js')
    const { saveBillData } = await import('/src/billData.js')
    const { loadDebts, saveDebts } = await import('/src/debtData.js')
    const { createBackupSnapshot } = await import('/src/backupData.js')
    saveAccountData([{ id: 1, name: 'Synthetic account', openingBalance: 200 }], [
      { id: 1, accountId: 1, name: 'Synthetic shop', date: '2098-01-01', amount: -12, category: 'Groceries', categoryType: 'expense' }
    ])
    saveBillData({ bills: [{ id: 1, name: 'Synthetic bill', amount: 12, category: 'Groceries', dueDate: '2098-01-10', frequency: 'monthly' }], incomes: [] })
    saveDebts(loadDebts().map(debt => ({ ...debt, purchaseCategory: 'Groceries' })))
    return createBackupSnapshot().data
  })
  await page.goto('/e2e-storage/app.html')
  await navigate(page, 'More')
  await page.getByRole('button', { name: /^Settings/ }).click()
  await page.getByRole('button', { name: /Categories & Payees/ }).click()
  await page.getByRole('button', { name: 'Groceries', exact: true }).click()
  await page.getByLabel('Category name', { exact: true }).fill('Synthetic food')
  const before = await snapshot(page)
  await page.evaluate(() => {
    window.originalPut = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function () { throw new Error('Synthetic category save failure') }
  })
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('Synthetic category save failure')
  expect(await snapshot(page)).toEqual(before)
  await page.evaluate(() => { IDBObjectStore.prototype.put = window.originalPut })
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('dialog')).toBeHidden()
  const saved = await snapshot(page)
  expect(JSON.parse(saved['money-honey-account-data']).transactions[0]).toMatchObject({
    category: 'Synthetic food', amount: -12, date: '2098-01-01'
  })
  expect(JSON.parse(saved['money-honey-bills']).bills[0]).toMatchObject({ category: 'Synthetic food', amount: 12, dueDate: '2098-01-10' })
  expect(JSON.parse(saved['money-honey-debts']).debts[0]).toMatchObject({ purchaseCategory: 'Synthetic food', currentBalance: 100 })
  expect(await legacySnapshot(page)).toEqual(legacy)
  await page.reload()
  expect(await snapshot(page)).toEqual(saved)
})

test('payee management updates only selected descriptions and preserves financial values', async ({ page }) => {
  await seed(page)
  const legacy = await page.evaluate(async () => {
    const { saveAccountData } = await import('/src/accountStorage.js')
    const { createBackupSnapshot } = await import('/src/backupData.js')
    saveAccountData([{ id: 1, name: 'Synthetic account', openingBalance: 200 }], [
      { id: 1, accountId: 1, name: 'Synthetic shop', date: '2098-01-01', amount: -12 },
      { id: 2, accountId: 1, name: 'Other shop', date: '2098-01-02', amount: -9 }
    ])
    return createBackupSnapshot().data
  })
  await page.goto('/e2e-storage/app.html')
  await navigate(page, 'More')
  await page.getByRole('button', { name: /^Settings/ }).click()
  await page.getByRole('button', { name: /Categories & Payees/ }).click()
  await page.getByLabel('New payee name').fill('Synthetic shop')
  await page.getByRole('button', { name: 'Add payee' }).click()
  await page.getByRole('button', { name: 'Synthetic shop', exact: true }).click()
  await page.getByLabel('Payee name', { exact: true }).fill('New shop')
  await page.getByLabel('Update existing transaction descriptions').check()
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('dialog')).toBeHidden()
  const saved = await snapshot(page)
  const tx = JSON.parse(saved['money-honey-account-data']).transactions
  expect(tx[0]).toEqual({ ...JSON.parse(legacy['money-honey-account-data']).transactions[0], name: 'New shop' })
  expect(tx[1]).toEqual(JSON.parse(legacy['money-honey-account-data']).transactions[1])
  expect(saved['money-honey-debts']).toBe(legacy['money-honey-debts'])
  expect(await legacySnapshot(page)).toEqual(legacy)
  await page.getByRole('button', { name: 'New shop', exact: true }).click()
  await page.getByRole('button', { name: 'Delete Payee' }).click()
  await page.getByRole('dialog').last().getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect((await snapshot(page))['money-honey-account-data']).toBe(saved['money-honey-account-data'])
})

test('a stale category editor cannot overwrite another tab’s committed changes', async ({ page, context }) => {
  const legacy = await seed(page)
  await page.goto('/e2e-storage/app.html')
  await navigate(page, 'More')
  await page.getByRole('button', { name: /^Settings/ }).click()
  await page.getByRole('button', { name: /Categories & Payees/ }).click()
  await page.getByRole('button', { name: 'Groceries', exact: true }).click()
  await page.getByLabel('Category name', { exact: true }).fill('Old draft')
  const other = await context.newPage()
  await other.goto('/e2e-storage/app.html')
  await navigate(other, 'More')
  await other.getByRole('button', { name: /^Settings/ }).click()
  await other.getByRole('button', { name: /Categories & Payees/ }).click()
  await other.getByLabel('New category name').fill('New category')
  await other.getByRole('button', { name: 'Add category' }).click()
  await expect(other.getByRole('button', { name: 'New category', exact: true })).toBeVisible()
  const saved = await snapshot(other)
  await page.bringToFront()
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('dialog').getByRole('alert')).toBeVisible()
  expect(await snapshot(other)).toEqual(saved)
  expect(await legacySnapshot(page)).toEqual(legacy)
  await page.reload()
  expect(await snapshot(page)).toEqual(saved)
})

test('a category editor rejects outdated settings even when opened after a same-session update', async ({ page }) => {
  await seed(page)
  await page.goto('/e2e-storage/app.html')
  await navigate(page, 'More')
  await page.getByRole('button', { name: /^Settings/ }).click()
  await page.getByRole('button', { name: /Categories & Payees/ }).click()
  await page.evaluate(async () => {
    const { loadCategoryConfig, saveCategoryConfig } = await import('/src/categoryData.js')
    await window.indexedSession.transaction(draft => {
      const current = loadCategoryConfig(draft)
      saveCategoryConfig({ ...current, customCategories: [...current.customCategories, { name: 'Concurrent', type: 'expense' }] }, draft)
    })
  })
  const saved = await snapshot(page)
  await page.getByRole('button', { name: 'Groceries', exact: true }).click()
  await page.getByLabel('Category name', { exact: true }).fill('Old draft')
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('Financial data changed')
  expect(await snapshot(page)).toEqual(saved)
})

test('initialization conflict offers separate recovery exports and never overwrites either copy', async ({ page }) => {
  const legacy = await seed(page)
  await page.goto('/e2e-storage/app.html')
  await navigate(page, 'Budgets')
  await page.getByRole('button', { name: /Groceries/ }).click()
  await page.getByLabel('Monthly budget amount').fill('250')
  await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('dialog')).toBeHidden()
  const staged = await snapshot(page)
  await page.evaluate(() => localStorage.setItem('money-honey-debts', '{"legacy":"external edit"}'))
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Financial data could not be opened' })).toBeVisible()
  await expect(page.getByRole('alert')).toContainText('Legacy financial data changed')
  for (const [label, expected] of [
    ['Export original snapshot', legacy],
    ['Export staged data', staged],
    ['Export current local data', { ...legacy, 'money-honey-debts': '{"legacy":"external edit"}' }]
  ]) {
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: label }).click()
    const backup = JSON.parse(await readFile(await (await download).path(), 'utf8'))
    expect(backup.data).toEqual(expected)
  }
  await page.evaluate(value => localStorage.setItem('money-honey-debts', value), legacy['money-honey-debts'])
  await page.getByRole('button', { name: 'Retry' }).click()
  await expect(page.getByText('Bills Before Payday')).toBeVisible()
  expect(await snapshot(page)).toEqual(staged)
  expect(await legacySnapshot(page)).toEqual(legacy)
})

test('invalid legacy data can be exported without creating a staged snapshot', async ({ page }) => {
  const legacy = await seed(page)
  await page.evaluate(() => localStorage.setItem('money-honey-debts', '{"invalid":true}'))
  await page.goto('/e2e-storage/app.html')
  await expect(page.getByRole('heading', { name: 'Financial data could not be opened' })).toBeVisible()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export current local data' }).click()
  const backup = JSON.parse(await readFile(await (await download).path(), 'utf8'))
  expect(backup.data).toEqual({ ...legacy, 'money-honey-debts': '{"invalid":true}' })
  await page.getByRole('button', { name: 'Export staged data' }).click()
  await expect(page.getByRole('alert').last()).toContainText('No staged snapshot is available')
  expect(await legacySnapshot(page)).toEqual(backup.data)
})

test('a linked account payment updates the full-app debt dashboard only after commit', async ({ page }) => {
  await seed(page)
  await page.evaluate(async () => {
    const { saveAccountData } = await import('/src/accountStorage.js')
    const { saveDebts, setDebtPaymentLinkForTransaction } = await import('/src/debtData.js')
    const { createPaymentPlan } = await import('/src/debtSchedule.js')
    saveAccountData([{ id: 1, name: 'Synthetic account', type: 'Checking', openingBalance: 200, isMain: true }], [
      { id: 1, accountId: 1, name: 'Synthetic installment', amount: -25, date: '2098-01-01', cleared: false }
    ])
    saveDebts([{ id: 1, name: 'Synthetic debt', type: 'Other', startingBalance: 100, currentBalance: 100,
      interestRate: 0, accountId: 1, paymentHistory: [], paymentSchedule: createPaymentPlan([
        { dueDate: '2098-01-01', amount: 25 }, { dueDate: '2098-02-01', amount: 75 }
      ]) }])
    setDebtPaymentLinkForTransaction(1, 1, { installmentNumber: 1 })
  })
  const legacy = await legacySnapshot(page)
  await page.goto('/e2e-storage/app.html')
  await expect(page.getByText('0% paid off')).toBeVisible()
  await navigate(page, 'Accounts')
  await page.getByRole('button', { name: /Synthetic account/ }).click()
  await page.getByRole('button', { name: 'Mark cleared' }).click()
  await expect(page.getByRole('button', { name: 'Mark pending' })).toBeVisible()
  await navigate(page, 'Home')
  await expect(page.getByText('25% paid off')).toBeVisible()
  await page.reload()
  await expect(page.getByText('25% paid off')).toBeVisible()
  expect(await legacySnapshot(page)).toEqual(legacy)
})

test('full app creates a transfer pair and reopens both account balances', async ({ page }) => {
  await seed(page)
  await page.evaluate(async () => {
    const { loadSavedAccountData, saveAccountData } = await import('/src/accountStorage.js')
    const current = loadSavedAccountData()
    saveAccountData([...current.accounts, { id: 2, name: 'Synthetic savings', type: 'Savings', openingBalance: 50 }], current.transactions)
  })
  const legacy = await legacySnapshot(page)
  await page.goto('/e2e-storage/app.html')
  await navigate(page, 'Accounts')
  await page.getByRole('button', { name: /Synthetic account/ }).click()
  await page.getByRole('button', { name: 'Add transaction', exact: true }).click()
  await page.getByLabel('Transaction type').selectOption('transfer')
  await page.getByLabel('Transfer to account').selectOption('2')
  await page.getByLabel('Payee or description').fill('App transfer')
  await page.getByLabel('Amount', { exact: true }).fill('30')
  await page.getByLabel('Transaction date').fill('2098-01-01')
  await page.getByRole('dialog').getByRole('button', { name: 'Add Transaction', exact: true }).click()
  await expect(page.getByRole('dialog')).toBeHidden()
  await expect(page.getByLabel('Account balances')).toContainText('$170.00')
  await page.reload()
  await navigate(page, 'Accounts')
  await page.getByRole('button', { name: /Synthetic savings/ }).click()
  await expect(page.getByLabel('Account balances')).toContainText('$80.00')
  const transfers = JSON.parse((await snapshot(page))['money-honey-account-data']).transactions
  expect(transfers).toHaveLength(2)
  expect(transfers[0].transferId).toBe(transfers[1].transferId)
  expect(await legacySnapshot(page)).toEqual(legacy)
})

test('a stale budget editor cannot overwrite another session', async ({ context, page }) => {
  const legacy = await seed(page)
  await page.goto('/e2e-storage/app.html')
  const other = await context.newPage()
  await other.goto('/e2e-storage/app.html')
  for (const tab of [page, other]) {
    await navigate(tab, 'Budgets')
    await tab.getByRole('button', { name: /Groceries/ }).click()
  }
  await page.getByLabel('Monthly budget amount').fill('250')
  await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('dialog')).toBeHidden()
  await other.getByLabel('Monthly budget amount').fill('300')
  await other.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click()
  await expect(other.getByRole('dialog').getByRole('alert')).toContainText('Financial data changed')
  expect(JSON.parse((await snapshot(page))['money-honey-manual-budgets']).budgets.Groceries).toBe(250)
  expect(await legacySnapshot(page)).toEqual(legacy)
})

test('payoff planner saves and reloads through the session without changing debt or legacy data', async ({ page }) => {
  const legacy = await seed(page)
  await page.goto('/e2e-storage/app.html?planner')
  await page.getByLabel('Total extra toward all debts each month').fill('30')
  await page.getByRole('button', { name: 'Save my plan' }).click()
  await expect(page.getByText('Plan saved on this device.')).toBeVisible()
  const current = await snapshot(page)
  expect(JSON.parse(current['money-honey-payoff-plan']).extraMonthlyPayment).toBe(30)
  expect(current['money-honey-debts']).toBe(legacy['money-honey-debts'])
  expect(await legacySnapshot(page)).toEqual(legacy)
  await page.reload()
  await expect(page.getByLabel('Total extra toward all debts each month')).toHaveValue('30')
})
