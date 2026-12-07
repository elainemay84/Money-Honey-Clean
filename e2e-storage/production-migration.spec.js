import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'

async function seed(page) {
  await page.goto('/storage-test.html')
  return page.evaluate(async () => {
    const { saveAccountData } = await import('/src/accountStorage.js')
    const { createBackupSnapshot } = await import('/src/backupData.js')
    const { saveBillData, savePaySchedule } = await import('/src/billData.js')
    const { saveDebts } = await import('/src/debtData.js')
    const { savePayoffPlan } = await import('/src/payoffPlannerData.js')
    saveAccountData([{ id: 1, name: 'Synthetic account', type: 'Checking', openingBalance: 425.5,
      openingDate: '2098-01-01', isMain: true }], [
      { id: 1, accountId: 1, name: 'Synthetic transaction', amount: -17.25, date: '2098-01-02', cleared: true }
    ])
    saveBillData({ bills: [{ id: 1, name: 'Synthetic bill', amount: 25.5, dueDate: '2098-01-03', frequency: 'monthly' }], incomes: [] })
    savePaySchedule({ frequency: 'weekly', nextPayday: '2098-01-08' })
    saveDebts([{ id: 1, name: 'Synthetic debt', type: 'Other', startingBalance: 120, currentBalance: 95,
      minimumPayment: 25, interestRate: 0, paymentHistory: [] }])
    savePayoffPlan({ method: 'snowball', extraMonthlyPayment: 10, debtChoices: [{ id: 1, included: true }], customOrder: [1] })
    return createBackupSnapshot().data
  })
}

async function migrate(page) {
  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download recovery backup' }).click()
  const download = await downloadPromise
  const backup = JSON.parse(await readFile(await download.path(), 'utf8'))
  await page.getByLabel('I confirmed the recovery backup was saved.').check()
  await page.getByLabel('I closed all other Money Honey tabs and app instances.').check()
  await page.getByRole('button', { name: 'Start one-time upgrade' }).click()
  return backup
}

async function readStaged(page) {
  return page.evaluate(async () => {
    const { PRODUCTION_FINANCIAL_DATABASE } = await import('/src/FinancialStorageBootstrap.jsx')
    const { openStagedFinancialStore } = await import('/src/stagedFinancialStore.js')
    const store = await openStagedFinancialStore({ name: PRODUCTION_FINANCIAL_DATABASE, legacyStorage: localStorage })
    const state = await store.read()
    store.close()
    return state
  })
}

test.beforeEach(async ({ context }) => {
  await context.route('**/storage-test.html', route => route.fulfill({
    contentType: 'text/html', body: '<!doctype html><title>Synthetic migration fixture</title>'
  }))
})

test('production upgrade waits for explicit backup and tab confirmation, then verifies exact records and reopens IndexedDB', async ({ page }) => {
  const legacy = await seed(page)
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'One-time secure storage upgrade' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Start one-time upgrade' })).toBeDisabled()
  expect(await readStaged(page)).toBeNull()
  const backup = await migrate(page)
  expect(backup.data).toEqual(legacy)
  await expect(page.getByText('Your financial snapshot')).toBeVisible()
  const state = await readStaged(page)
  expect(state.legacy).toEqual(legacy)
  expect(state.data).toEqual(legacy)
  expect(await page.evaluate(() => import('/src/backupData.js').then(({ createBackupSnapshot }) => createBackupSnapshot().data))).toEqual(legacy)
  await page.reload()
  await expect(page.getByText('Your financial snapshot')).toBeVisible()
  expect((await readStaged(page)).data).toEqual(legacy)
})

test('failed validation leaves local records intact and offers recovery without starting the app on mixed data', async ({ page }) => {
  const legacy = await seed(page)
  await page.evaluate(() => localStorage.setItem('money-honey-custom-themes', '{"invalid":"theme-list"}'))
  const invalid = await page.evaluate(async () => {
    const { createBackupSnapshot } = await import('/src/backupData.js')
    return createBackupSnapshot().data
  })
  expect(invalid).not.toEqual(legacy)
  await page.goto('/')
  await migrate(page)
  await expect(page.getByRole('heading', { name: 'Financial data needs review' })).toBeVisible()
  await expect(page.getByRole('alert')).toContainText('Custom themes')
  expect(await readStaged(page)).toBeNull()
  expect(await page.evaluate(async () => (await import('/src/backupData.js')).createBackupSnapshot().data)).toEqual(invalid)
  await expect(page.getByRole('button', { name: 'Continue with existing local storage' })).toBeVisible()
})

test('a later legacy-tab write locks staged writes and provides all three recovery copies', async ({ page, context }) => {
  await seed(page)
  await page.goto('/')
  const oldTab = await context.newPage()
  await oldTab.goto('/')
  await oldTab.getByRole('button', { name: 'Continue with existing local storage' }).click()
  const legacy = await page.evaluate(async () => (await import('/src/backupData.js')).createBackupSnapshot().data)
  const backup = await migrate(page)
  expect(backup.data).toEqual(legacy)
  await expect(page.getByText('Your financial snapshot')).toBeVisible()
  await oldTab.evaluate(async () => {
    const { loadSavedAccountData, saveAccountData } = await import('/src/accountStorage.js')
    const current = loadSavedAccountData()
    saveAccountData(current.accounts.map(account => ({ ...account, name: 'Legacy tab change' })), current.transactions)
  })
  await expect(page.getByRole('alert', { name: 'Financial storage recovery' })).toContainText('Legacy financial data changed')
  const state = await readStaged(page)
  expect(state.data).toEqual(legacy)
  expect(state.legacy).toEqual(legacy)
  const current = await page.evaluate(async () => (await import('/src/backupData.js')).createBackupSnapshot().data)
  expect(JSON.parse(current['money-honey-account-data']).accounts[0].name).toBe('Legacy tab change')
  await expect(page.getByRole('button', { name: 'Export current local data' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Export original snapshot' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Export IndexedDB data' })).toBeVisible()
})
