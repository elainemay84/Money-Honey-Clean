import { expect, test } from '@playwright/test'

async function seed(page) {
  await page.goto('/storage-test.html')
  return page.evaluate(async () => {
    const { saveAccountData } = await import('/src/accountStorage.js')
    const { createBackupSnapshot } = await import('/src/backupData.js')
    const { saveDebts, setDebtPaymentLinkForTransaction } = await import('/src/debtData.js')
    const { createPaymentPlan } = await import('/src/debtSchedule.js')
    const paymentSchedule = createPaymentPlan([
      { dueDate: '2098-01-01', amount: 25 }, { dueDate: '2098-02-01', amount: 35 }
    ])
    saveAccountData([{ id: 1, name: 'Synthetic checking', type: 'Checking', openingBalance: 200 }], [
      { id: 1, accountId: 1, name: 'Synthetic plan', amount: -25, date: '2098-01-01', cleared: false }
    ])
    saveDebts([
      { id: 1, name: 'Synthetic plan', type: 'Other', startingBalance: 60, currentBalance: 60, interestRate: 0, accountId: 1, paymentHistory: [], paymentSchedule },
      { id: 2, name: 'Other debt', type: 'Other', startingBalance: 60, currentBalance: 60, interestRate: 0, accountId: 1, paymentHistory: [], paymentSchedule }
    ])
    setDebtPaymentLinkForTransaction(1, 1, { installmentNumber: 1 })
    localStorage.setItem('money-honey-payoff-plan', '{"version":1,"method":"custom","debtChoices":[],"customOrder":[]}')
    return createBackupSnapshot().data
  })
}

async function openAccounts(page) {
  await page.goto('/e2e-storage/accounts.html')
  await page.getByRole('button', { name: /Synthetic checking/ }).click()
  await expect(page.getByRole('group', { name: 'Transaction row: Synthetic plan' })).toBeVisible()
}

async function saved(page) {
  return page.evaluate(async () => {
    const { createBackupSnapshot } = await import('/src/backupData.js')
    return createBackupSnapshot(window.indexedSession.storage).data
  })
}

test.beforeEach(async ({ context }) => {
  await context.route('**/storage-test.html', route => route.fulfill({
    contentType: 'text/html', body: '<!doctype html><title>Synthetic fixture</title>'
  }))
})

test('real account component clears and reverses a linked payment atomically across reopening', async ({ page }) => {
  const legacy = await seed(page)
  await openAccounts(page)
  const migrated = await saved(page)
  expect(migrated).toEqual(legacy)
  await page.getByRole('button', { name: 'Mark cleared' }).click()
  await expect(page.getByRole('button', { name: 'Mark pending' })).toBeVisible()
  let current = await saved(page)
  let debt = JSON.parse(current['money-honey-debts']).debts
  let transaction = JSON.parse(current['money-honey-account-data']).transactions[0]
  expect(debt[0].currentBalance).toBe(35)
  expect(debt[0].paymentHistory[0].status).toBe('completed')
  expect(debt[1]).toEqual(JSON.parse(legacy['money-honey-debts']).debts[1])
  expect([transaction.cleared, transaction.date, transaction.amount]).toEqual([true, '2098-01-01', -25])
  expect(await page.evaluate(async () => {
    const { createBackupSnapshot } = await import('/src/backupData.js')
    return createBackupSnapshot().data
  })).toEqual(legacy)

  await openAccounts(page)
  await expect(page.getByRole('button', { name: 'Mark pending' })).toBeVisible()
  await page.getByRole('button', { name: 'Mark pending' }).click()
  await expect(page.getByRole('button', { name: 'Mark cleared' })).toBeVisible()
  current = await saved(page)
  debt = JSON.parse(current['money-honey-debts']).debts
  transaction = JSON.parse(current['money-honey-account-data']).transactions[0]
  expect(debt[0].currentBalance).toBe(60)
  expect(debt[0].paymentHistory[0].status).toBe('scheduled')
  expect([transaction.cleared, transaction.date, transaction.amount]).toEqual([false, '2098-01-01', -25])
  expect(current['money-honey-payoff-plan']).toBe(legacy['money-honey-payoff-plan'])
})

test('stale account component and legacy writes cannot overwrite the staged payment', async ({ context, page }) => {
  await seed(page)
  await openAccounts(page)
  const other = await context.newPage()
  await openAccounts(other)
  await page.getByRole('button', { name: 'Mark cleared' }).click()
  await expect(page.getByRole('button', { name: 'Mark pending' })).toBeVisible()
  const committed = await saved(page)
  await other.getByRole('button', { name: 'Mark cleared' }).click()
  await expect(other.getByRole('alert')).toContainText('Financial data changed')
  expect(await saved(page)).toEqual(committed)

  await other.evaluate(() => localStorage.setItem('money-honey-debts', '{"legacy":"updated"}'))
  await page.getByRole('button', { name: 'Mark pending' }).click()
  await expect(page.getByRole('alert')).toContainText('Legacy financial data changed')
  expect(await saved(page)).toEqual(committed)
  expect(await page.evaluate(() => localStorage.getItem('money-honey-debts'))).toBe('{"legacy":"updated"}')
})

test('rescheduling a linked transaction preserves the installment plan and legacy snapshot', async ({ page }) => {
  const legacy = await seed(page)
  await openAccounts(page)
  await page.getByLabel('Date for Synthetic plan').fill('2098-01-15')
  await expect(page.getByLabel('Date for Synthetic plan')).toHaveValue('2098-01-15')
  await expect.poll(async () => JSON.parse((await saved(page))['money-honey-account-data']).transactions[0].date).toBe('2098-01-15')
  const current = await saved(page)
  const debt = JSON.parse(current['money-honey-debts']).debts[0]
  const originalDebt = JSON.parse(legacy['money-honey-debts']).debts[0]
  expect(debt.paymentSchedule).toEqual(originalDebt.paymentSchedule)
  expect(debt.currentBalance).toBe(60)
  expect(debt.paymentHistory[0].date).toBe('2098-01-15')
  expect(debt.paymentHistory[0].scheduledDueDate).toBe('2098-01-01')
  await openAccounts(page)
  await expect(page.getByLabel('Date for Synthetic plan')).toHaveValue('2098-01-15')
  expect(await page.evaluate(async () => {
    const { createBackupSnapshot } = await import('/src/backupData.js')
    return createBackupSnapshot().data
  })).toEqual(legacy)
})

test('unsupported account actions are blocked rather than writing legacy storage', async ({ page }) => {
  const legacy = await seed(page)
  await openAccounts(page)
  await page.getByLabel('Transaction sorting order').selectOption('asc')
  await expect(page.getByRole('alert')).toContainText('not available in the IndexedDB integration test')
  expect(await saved(page)).toEqual(legacy)
  expect(await page.evaluate(async () => {
    const { createBackupSnapshot } = await import('/src/backupData.js')
    return createBackupSnapshot().data
  })).toEqual(legacy)
})
