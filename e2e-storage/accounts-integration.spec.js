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
  await page.waitForFunction(() => Boolean(window.indexedSession))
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

test('transaction sort persists in IndexedDB without writing legacy storage', async ({ page }) => {
  const legacy = await seed(page)
  await openAccounts(page)
  await page.getByLabel('Transaction sorting order').selectOption('asc')
  await expect.poll(async () => (await saved(page))['money-honey-transaction-sort']).toBe('asc')
  await openAccounts(page)
  await expect(page.getByLabel('Transaction sorting order')).toHaveValue('asc')
  expect(await page.evaluate(async () => {
    const { createBackupSnapshot } = await import('/src/backupData.js')
    return createBackupSnapshot().data
  })).toEqual(legacy)
})

test('creates, edits, duplicates, and deletes transactions without changing other records', async ({ page }) => {
  const legacy = await seed(page)
  await openAccounts(page)
  await page.getByRole('button', { name: 'Add transaction', exact: true }).click()
  await page.getByLabel('Payee or description').fill('Synthetic grocery')
  await page.getByLabel('Amount', { exact: true }).fill('15')
  await page.getByLabel('Transaction date').fill('2098-01-03')
  await page.getByRole('dialog').getByRole('button', { name: 'Add Transaction', exact: true }).click()
  await expect(page.getByRole('dialog')).toBeHidden()
  const grocery = page.getByRole('group', { name: 'Transaction row: Synthetic grocery' })
  await expect(grocery).toBeVisible()
  await expect(page.getByLabel('Account balances')).toContainText('$160.00')
  await grocery.getByText('Synthetic grocery', { exact: true }).click()
  await page.getByLabel('Amount', { exact: true }).fill('20')
  await page.getByLabel('Transaction date').fill('2098-01-04')
  await page.getByRole('button', { name: 'Save Transaction' }).click()
  await expect(page.getByRole('dialog')).toBeHidden()
  await grocery.getByText('Synthetic grocery', { exact: true }).click()
  await page.getByRole('button', { name: 'Duplicate', exact: true }).click()
  await page.getByLabel('Payee or description').fill('Synthetic copy')
  await page.getByRole('dialog').getByRole('button', { name: 'Add Transaction', exact: true }).click()
  await expect(page.getByRole('dialog')).toBeHidden()
  await page.getByRole('group', { name: 'Transaction row: Synthetic copy' }).getByText('Synthetic copy', { exact: true }).click()
  await page.getByRole('button', { name: 'Delete Transaction', exact: true }).click()
  await page.getByRole('dialog', { name: 'Delete Transaction?' }).getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(page.getByRole('group', { name: 'Transaction row: Synthetic copy' })).toHaveCount(0)
  await openAccounts(page)
  const current = await saved(page)
  const transactions = JSON.parse(current['money-honey-account-data']).transactions
  expect(transactions).toHaveLength(2)
  expect(transactions.find(item => item.name === 'Synthetic grocery')).toMatchObject({ amount: -20, date: '2098-01-04' })
  expect(transactions.find(item => item.name === 'Synthetic plan')).toEqual(JSON.parse(legacy['money-honey-account-data']).transactions[0])
  expect(current['money-honey-debts']).toBe(legacy['money-honey-debts'])
  expect(current['money-honey-bills']).toBe(legacy['money-honey-bills'])
  expect(await page.evaluate(async () => (await import('/src/backupData.js')).createBackupSnapshot().data)).toEqual(legacy)
})

test('account creation and rapid edits persist after reopening without changing linked debt', async ({ page }) => {
  const legacy = await seed(page)
  await page.goto('/e2e-storage/accounts.html')
  await page.getByRole('button', { name: 'Add account' }).click()
  await page.getByLabel('Account name', { exact: true }).fill('Synthetic savings')
  await page.getByLabel('Account type').selectOption('Savings')
  await page.getByLabel('Opening balance', { exact: true }).fill('75')
  await page.getByRole('button', { name: 'Create Account' }).click()
  await expect(page.getByRole('button', { name: /Synthetic savings/ })).toBeVisible()
  await page.getByRole('button', { name: 'Manage accounts' }).click()
  await page.getByLabel('Name for Synthetic savings').clear()
  await page.locator('input[aria-label^="Name for "]').last().pressSequentially('Renamed savings')
  await expect.poll(async () => JSON.parse((await saved(page))['money-honey-account-data']).accounts[1].name).toBe('Renamed savings')
  await page.getByRole('button', { name: 'Done' }).click()
  await page.reload()
  await expect(page.getByRole('button', { name: /Renamed savings/ })).toBeVisible()
  const current = await saved(page)
  expect(JSON.parse(current['money-honey-account-data']).accounts[0]).toEqual(JSON.parse(legacy['money-honey-account-data']).accounts[0])
  expect(current['money-honey-debts']).toBe(legacy['money-honey-debts'])
  expect(await page.evaluate(async () => (await import('/src/backupData.js')).createBackupSnapshot().data)).toEqual(legacy)
})

test('failed account save leaves the staged and legacy records unchanged', async ({ page, context }) => {
  const legacy = await seed(page)
  await page.goto('/e2e-storage/accounts.html')
  const other = await context.newPage()
  await other.goto('/e2e-storage/accounts.html')
  await page.getByRole('button', { name: 'Add account' }).click()
  await page.getByLabel('Account name', { exact: true }).fill('First')
  await page.getByRole('button', { name: 'Create Account' }).click()
  await expect(page.getByRole('button', { name: /First/ })).toBeVisible()
  await expect.poll(async () => JSON.parse((await saved(page))['money-honey-account-data']).accounts.length).toBe(2)
  const committed = await saved(page)
  await other.getByRole('button', { name: 'Add account' }).click()
  await other.getByLabel('Account name', { exact: true }).fill('Stale')
  await other.getByRole('button', { name: 'Create Account' }).click()
  await expect(other.getByRole('alert')).toContainText('Financial data changed')
  expect(await saved(page)).toEqual(committed)
  expect(await other.evaluate(async () => (await import('/src/backupData.js')).createBackupSnapshot().data)).toEqual(legacy)
})

test('editing and deleting a linked payment updates debt atomically and preserves the other plan', async ({ page }) => {
  const legacy = await seed(page)
  await openAccounts(page)
  await page.getByText('Synthetic plan', { exact: true }).click()
  await page.getByLabel('Amount', { exact: true }).fill('30')
  await page.getByRole('button', { name: 'Save Transaction' }).click()
  await expect(page.getByRole('dialog')).toBeHidden()
  let current = await saved(page)
  let debts = JSON.parse(current['money-honey-debts']).debts
  expect(debts[0].currentBalance).toBe(60)
  expect(debts[0].paymentHistory[0].total).toBe(30)
  expect(debts[0].paymentSchedule).toEqual(JSON.parse(legacy['money-honey-debts']).debts[0].paymentSchedule)
  expect(debts[1]).toEqual(JSON.parse(legacy['money-honey-debts']).debts[1])
  await openAccounts(page)
  await page.getByText('Synthetic plan', { exact: true }).click()
  await page.getByRole('button', { name: 'Delete Transaction', exact: true }).click()
  await page.getByRole('dialog', { name: 'Delete Transaction?' }).getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(page.getByRole('group', { name: 'Transaction row: Synthetic plan' })).toHaveCount(0)
  current = await saved(page)
  debts = JSON.parse(current['money-honey-debts']).debts
  expect(debts[0].currentBalance).toBe(60)
  expect(debts[0].paymentHistory).toHaveLength(0)
  expect(debts[1]).toEqual(JSON.parse(legacy['money-honey-debts']).debts[1])
  expect(current['money-honey-bills']).toBe(legacy['money-honey-bills'])
  await page.reload()
  expect(JSON.parse((await saved(page))['money-honey-account-data']).transactions).toHaveLength(0)
})

test('a failed IndexedDB transaction leaves the editor and every stored record intact', async ({ page }) => {
  const legacy = await seed(page)
  await openAccounts(page)
  await page.evaluate(() => {
    window.originalPut = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function () { throw new Error('Synthetic write failure') }
  })
  await page.getByText('Synthetic plan', { exact: true }).click()
  await page.getByLabel('Amount', { exact: true }).fill('30')
  await page.getByRole('button', { name: 'Save Transaction' }).click()
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('Synthetic write failure')
  expect(await saved(page)).toEqual(legacy)
  await page.evaluate(() => { IDBObjectStore.prototype.put = window.originalPut })
  await page.reload()
  expect(await saved(page)).toEqual(legacy)
  expect(await page.evaluate(async () => (await import('/src/backupData.js')).createBackupSnapshot().data)).toEqual(legacy)
})

test('account deletion refuses linked records and deletes an unlinked account safely', async ({ page }) => {
  const legacy = await seed(page)
  await page.goto('/e2e-storage/accounts.html')
  await page.getByRole('button', { name: 'Add account' }).click()
  await page.getByLabel('Account name', { exact: true }).fill('Temporary')
  await page.getByRole('button', { name: 'Create Account' }).click()
  await expect.poll(async () => JSON.parse((await saved(page))['money-honey-account-data']).accounts.length).toBe(2)
  await page.getByRole('button', { name: 'Manage accounts' }).click()
  page.on('dialog', dialog => dialog.accept())
  await page.locator('section').filter({ hasText: 'Synthetic checking' }).getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('linked financial records')
  await page.locator('section').filter({ hasText: 'Temporary' }).getByRole('button', { name: 'Delete', exact: true }).click()
  await expect.poll(async () => JSON.parse((await saved(page))['money-honey-account-data']).accounts.length).toBe(1)
  const current = await saved(page)
  expect(current['money-honey-account-data']).toBe(legacy['money-honey-account-data'])
  expect(current['money-honey-debts']).toBe(legacy['money-honey-debts'])
  await page.reload()
  await expect(page.getByRole('button', { name: /Temporary/ })).toHaveCount(0)
})

test('empty storage opens without demo accounts and creates the first account transactionally', async ({ page }) => {
  await page.goto('/storage-test.html')
  await page.goto('/e2e-storage/accounts.html')
  await expect(page.getByText('No active accounts.')).toBeVisible()
  expect((await saved(page))['money-honey-account-data']).toBeNull()
  await page.getByRole('button', { name: 'Add account' }).click()
  await page.getByLabel('Account name', { exact: true }).fill('First synthetic account')
  await page.getByRole('button', { name: 'Create Account' }).click()
  await expect.poll(async () => JSON.parse((await saved(page))['money-honey-account-data'])?.accounts.length).toBe(1)
  await page.reload()
  await expect(page.getByRole('button', { name: /First synthetic account/ })).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('money-honey-account-data'))).toBeNull()
})

test('a failed first account save restores the empty account view without creating records', async ({ page }) => {
  await page.goto('/storage-test.html')
  await page.goto('/e2e-storage/accounts.html')
  await expect(page.getByText('No active accounts.')).toBeVisible()
  await page.evaluate(() => {
    window.originalPut = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function () { throw new Error('Synthetic first-account write failure') }
  })
  await page.getByRole('button', { name: 'Add account' }).click()
  await page.getByLabel('Account name', { exact: true }).fill('Not saved')
  await page.getByRole('button', { name: 'Create Account' }).click()
  await expect(page.getByRole('alert')).toContainText('Synthetic first-account write failure')
  await expect(page.getByText('No active accounts.')).toBeVisible()
  expect((await saved(page))['money-honey-account-data']).toBeNull()
  expect(await page.evaluate(() => localStorage.getItem('money-honey-account-data'))).toBeNull()
  await page.evaluate(() => { IDBObjectStore.prototype.put = window.originalPut })
  await page.reload()
  await expect(page.getByText('No active accounts.')).toBeVisible()
  expect((await saved(page))['money-honey-account-data']).toBeNull()
})

test('paired transfer edits and deletion update both accounts without orphaning either side', async ({ page }) => {
  await seed(page)
  await page.evaluate(async () => {
    const { saveAccountData } = await import('/src/accountStorage.js')
    saveAccountData([
      { id: 1, name: 'Synthetic checking', type: 'Checking', openingBalance: 200 },
      { id: 2, name: 'Synthetic savings', type: 'Savings', openingBalance: 50 }
    ], [
      { id: 1, accountId: 1, name: 'Transfer out', amount: -25, date: '2098-01-01', cleared: false, transferId: 'synthetic-transfer' },
      { id: 2, accountId: 2, name: 'Transfer in', amount: 25, date: '2098-01-01', cleared: false, transferId: 'synthetic-transfer' }
    ])
    localStorage.removeItem('money-honey-debts')
  })
  await page.goto('/e2e-storage/accounts.html')
  await page.getByRole('button', { name: /Synthetic checking/ }).click()
  const before = await saved(page)
  await expect(page.getByLabel('Account balances')).toContainText('$175.00')
  await page.getByRole('button', { name: 'Mark cleared' }).click()
  await expect(page.getByRole('button', { name: 'Mark pending' })).toBeVisible()
  let cleared = await saved(page)
  expect(JSON.parse(cleared['money-honey-account-data']).transactions[1]).toEqual(
    JSON.parse(before['money-honey-account-data']).transactions[1])
  await page.getByRole('button', { name: 'Mark pending' }).click()
  await expect(page.getByRole('button', { name: 'Mark cleared' })).toBeVisible()
  cleared = await saved(page)
  expect(JSON.parse(cleared['money-honey-account-data']).transactions).toEqual(
    JSON.parse(before['money-honey-account-data']).transactions)
  await page.getByText('Transfer out', { exact: true }).click()
  await page.getByLabel('Amount', { exact: true }).fill('30')
  await page.getByLabel('Transaction date').fill('2098-01-05')
  await page.getByRole('button', { name: 'Save Transaction' }).click()
  await expect(page.getByRole('dialog')).toBeHidden()
  let edited = await saved(page)
  let pair = JSON.parse(edited['money-honey-account-data']).transactions
  expect(pair.map(item => [item.amount, item.date])).toEqual([[-30, '2098-01-05'], [30, '2098-01-05']])
  await expect(page.getByLabel('Account balances')).toContainText('$170.00')
  await page.reload()
  await page.getByRole('button', { name: /Synthetic savings/ }).click()
  await expect(page.getByLabel('Account balances')).toContainText('$80.00')
  await page.getByLabel('Date for Transfer in').fill('2098-01-06')
  await expect.poll(async () => JSON.parse((await saved(page))['money-honey-account-data']).transactions.map(item => item.date))
    .toEqual(['2098-01-06', '2098-01-06'])
  await page.getByText('Transfer in', { exact: true }).click()
  await page.getByRole('button', { name: 'Delete Transaction', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Delete Transaction?' })).toContainText('Both sides')
  await page.getByRole('dialog', { name: 'Delete Transaction?' }).getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(page.getByRole('group', { name: 'Transaction row: Transfer in' })).toHaveCount(0)
  await expect(page.getByLabel('Account balances')).toContainText('$50.00')
  edited = await saved(page)
  pair = JSON.parse(edited['money-honey-account-data']).transactions
  expect(pair).toEqual([])
  await page.reload()
  expect(await saved(page)).toEqual(edited)
})

test('creates and duplicates complete transfer pairs and preserves the legacy snapshot', async ({ page }) => {
  await seed(page)
  await page.evaluate(async () => {
    const { loadSavedAccountData, saveAccountData } = await import('/src/accountStorage.js')
    const data = loadSavedAccountData()
    saveAccountData([...data.accounts, { id: 2, name: 'Synthetic savings', type: 'Savings', openingBalance: 50 }], data.transactions)
  })
  const legacy = await page.evaluate(async () => (await import('/src/backupData.js')).createBackupSnapshot().data)
  await openAccounts(page)
  await page.getByRole('button', { name: 'Add transaction', exact: true }).click()
  await page.getByLabel('Transaction type').selectOption('transfer')
  await page.getByLabel('Transfer to account').selectOption('2')
  await page.getByLabel('Payee or description').fill('Synthetic transfer')
  await page.getByLabel('Amount', { exact: true }).fill('30')
  await page.getByLabel('Transaction date').fill('2098-01-07')
  await page.getByRole('dialog').getByRole('button', { name: 'Add Transaction', exact: true }).click()
  await expect(page.getByRole('dialog')).toBeHidden()
  let data = JSON.parse((await saved(page))['money-honey-account-data'])
  const pair = data.transactions.filter(item => item.transferId)
  expect(pair).toHaveLength(2)
  expect(pair.map(item => [item.accountId, item.amount])).toEqual([[1, -30], [2, 30]])
  expect(pair[0].transferId).toBe(pair[1].transferId)
  await expect(page.getByLabel('Account balances')).toContainText('$145.00')
  await page.reload()
  await page.getByRole('button', { name: /Synthetic savings/ }).click()
  await expect(page.getByLabel('Account balances')).toContainText('$80.00')
  await page.getByText('Synthetic transfer', { exact: true }).click()
  await page.getByRole('button', { name: 'Duplicate', exact: true }).click()
  await page.getByLabel('Payee or description').fill('Synthetic second transfer')
  await page.getByRole('dialog').getByRole('button', { name: 'Add Transaction', exact: true }).click()
  await expect(page.getByRole('dialog')).toBeHidden()
  data = JSON.parse((await saved(page))['money-honey-account-data'])
  const transfers = data.transactions.filter(item => item.transferId)
  expect(transfers).toHaveLength(4)
  const second = transfers.filter(item => item.transferId !== pair[0].transferId)
  expect(second.map(item => [item.accountId, item.amount])).toEqual([[1, -30], [2, 30]])
  expect(data.transactions[0]).toEqual(JSON.parse(legacy['money-honey-account-data']).transactions[0])
  expect(await page.evaluate(async () => (await import('/src/backupData.js')).createBackupSnapshot().data)).toEqual(legacy)
})

test('a failed transfer creation saves neither side', async ({ page }) => {
  await seed(page)
  await page.evaluate(async () => {
    const { loadSavedAccountData, saveAccountData } = await import('/src/accountStorage.js')
    const data = loadSavedAccountData()
    saveAccountData([...data.accounts, { id: 2, name: 'Synthetic savings', type: 'Savings', openingBalance: 50 }], data.transactions)
  })
  await openAccounts(page)
  const before = await saved(page)
  await page.evaluate(() => {
    window.originalPut = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function () { throw new Error('Synthetic transfer failure') }
  })
  await page.getByRole('button', { name: 'Add transaction', exact: true }).click()
  await page.getByLabel('Transaction type').selectOption('transfer')
  await page.getByLabel('Transfer to account').selectOption('2')
  await page.getByLabel('Payee or description').fill('Synthetic transfer')
  await page.getByLabel('Amount', { exact: true }).fill('30')
  await page.getByRole('dialog').getByRole('button', { name: 'Add Transaction', exact: true }).click()
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('Synthetic transfer failure')
  expect(await saved(page)).toEqual(before)
  await page.evaluate(() => { IDBObjectStore.prototype.put = window.originalPut })
  await page.reload()
  expect(await saved(page)).toEqual(before)
})

test('failed transfer edits and deletion keep both account transactions unchanged', async ({ page }) => {
  await page.goto('/storage-test.html')
  await page.evaluate(async () => {
    const { saveAccountData } = await import('/src/accountStorage.js')
    saveAccountData([
      { id: 1, name: 'Synthetic checking', type: 'Checking', openingBalance: 200 },
      { id: 2, name: 'Synthetic savings', type: 'Savings', openingBalance: 50 }
    ], [
      { id: 1, accountId: 1, name: 'Transfer out', amount: -25, date: '2098-01-01', cleared: false, transferId: 'transfer-test' },
      { id: 2, accountId: 2, name: 'Transfer in', amount: 25, date: '2098-01-01', cleared: false, transferId: 'transfer-test' }
    ])
  })
  await page.goto('/e2e-storage/accounts.html')
  await page.getByRole('button', { name: /Synthetic checking/ }).click()
  const before = await saved(page)
  await page.evaluate(() => {
    window.originalPut = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function () { throw new Error('Synthetic transfer edit failure') }
  })
  await page.getByText('Transfer out', { exact: true }).click()
  await page.getByLabel('Amount', { exact: true }).fill('40')
  await page.getByRole('button', { name: 'Save Transaction' }).click()
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('Synthetic transfer edit failure')
  expect(await saved(page)).toEqual(before)
  await page.getByRole('button', { name: 'Delete Transaction', exact: true }).click()
  await page.getByRole('dialog', { name: 'Delete Transaction?' }).getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Edit Transaction' }).getByRole('alert')).toContainText('Synthetic transfer edit failure')
  expect(await saved(page)).toEqual(before)
  await page.evaluate(() => { IDBObjectStore.prototype.put = window.originalPut })
  await page.reload()
  expect(await saved(page)).toEqual(before)
})

test('editing a bill-linked installment preserves its bill, schedule, link and unrelated debt', async ({ page }) => {
  await seed(page)
  await page.evaluate(async () => {
    const { loadSavedAccountData, saveAccountData } = await import('/src/accountStorage.js')
    const { saveBillData } = await import('/src/billData.js')
    const { loadDebts, saveDebts } = await import('/src/debtData.js')
    const data = loadSavedAccountData()
    Object.assign(data.transactions[0], {
      linkedBillOccurrenceId: 'bill:1:2098-01-01',
      linkedOccurrenceId: 'bill:1:2098-01-01', linkedOccurrenceType: 'bill'
    })
    saveAccountData(data.accounts, data.transactions)
    const debts = loadDebts()
    debts[0].billId = 1
    debts[0].paymentHistory[0].billOccurrenceId = 'bill:1:2098-01-01'
    saveDebts(debts)
    saveBillData({ bills: [{ id: 1, name: 'Synthetic bill', amount: 25, dueDate: '2098-01-01', debtId: 1,
      paymentHistory: [{ dueDate: '2098-01-01', paid: true, transactionId: 1 }] }], incomes: [] })
  })
  const legacy = await page.evaluate(async () => (await import('/src/backupData.js')).createBackupSnapshot().data)
  await openAccounts(page)
  await page.getByText('Synthetic plan', { exact: true }).click()
  await page.getByLabel('Amount', { exact: true }).fill('30')
  await page.getByLabel('Transaction date').fill('2098-01-15')
  await page.getByRole('button', { name: 'Save Transaction' }).click()
  await expect(page.getByRole('dialog')).toBeHidden()
  const current = await saved(page)
  const debts = JSON.parse(current['money-honey-debts']).debts
  const originalDebts = JSON.parse(legacy['money-honey-debts']).debts
  const transaction = JSON.parse(current['money-honey-account-data']).transactions[0]
  expect(current['money-honey-bills']).toBe(legacy['money-honey-bills'])
  expect(debts[0].paymentSchedule).toEqual(originalDebts[0].paymentSchedule)
  expect(debts[0].paymentHistory[0]).toMatchObject({
    transactionId: 1, total: 30, date: '2098-01-15', billOccurrenceId: 'bill:1:2098-01-01'
  })
  expect(debts[1]).toEqual(originalDebts[1])
  expect(transaction).toMatchObject({
    amount: -30, date: '2098-01-15', linkedDebtId: 1, linkedBillOccurrenceId: 'bill:1:2098-01-01'
  })
  await openAccounts(page)
  expect(await saved(page)).toEqual(current)
  await page.getByText('Synthetic plan', { exact: true }).click()
  await page.getByLabel('Transaction type').selectOption('income')
  await page.getByRole('button', { name: 'Save Transaction' }).click()
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('linked to a bill or income schedule')
  expect(await saved(page)).toEqual(current)
  expect(await page.evaluate(async () => (await import('/src/backupData.js')).createBackupSnapshot().data)).toEqual(legacy)
})

test('deleting a linked bill and debt transaction is atomic and preserves unrelated schedules', async ({ page }) => {
  await seed(page)
  await page.evaluate(async () => {
    const { loadSavedAccountData, saveAccountData } = await import('/src/accountStorage.js')
    const { saveBillData } = await import('/src/billData.js')
    const { loadDebts, saveDebts } = await import('/src/debtData.js')
    const accountData = loadSavedAccountData()
    Object.assign(accountData.transactions[0], {
      linkedBillOccurrenceId: 'bill:1:2098-01-01',
      linkedOccurrenceId: 'bill:1:2098-01-01',
      linkedOccurrenceType: 'bill'
    })
    saveAccountData(accountData.accounts, accountData.transactions)
    const debts = loadDebts()
    debts[0].billId = 1
    debts[0].paymentHistory[0].billOccurrenceId = 'bill:1:2098-01-01'
    saveDebts(debts)
    saveBillData({ bills: [
      { id: 1, name: 'Synthetic bill', amount: 25, dueDate: '2098-01-01', debtId: 1,
        paymentHistory: [{ dueDate: '2098-01-01', paid: true, transactionId: 1 }] },
      { id: 2, name: 'Unrelated bill', amount: 35, dueDate: '2098-02-01' }
    ], incomes: [{ id: 1, name: 'Unrelated income', amount: 50, dueDate: '2098-01-01' }] })
  })
  const legacy = await page.evaluate(async () => (await import('/src/backupData.js')).createBackupSnapshot().data)
  await openAccounts(page)
  await page.getByText('Synthetic plan', { exact: true }).click()
  await page.getByRole('button', { name: 'Delete Transaction', exact: true }).click()
  await page.getByRole('button', { name: 'Delete & Return to Bills' }).click()
  await expect(page.getByRole('group', { name: 'Transaction row: Synthetic plan' })).toHaveCount(0)
  const current = await saved(page)
  const billData = JSON.parse(current['money-honey-bills'])
  const originalBillData = JSON.parse(legacy['money-honey-bills'])
  expect(billData.bills[0].paymentHistory).toEqual([])
  expect(billData.bills[1]).toEqual(originalBillData.bills[1])
  expect(billData.incomes).toEqual(originalBillData.incomes)
  expect(JSON.parse(current['money-honey-debts']).debts[0].paymentHistory).toEqual([])
  expect(JSON.parse(current['money-honey-debts']).debts[1]).toEqual(JSON.parse(legacy['money-honey-debts']).debts[1])
  expect(await page.evaluate(async () => (await import('/src/backupData.js')).createBackupSnapshot().data)).toEqual(legacy)
  await page.reload()
  expect(await saved(page)).toEqual(current)
})

test('saving a payee in the transaction editor uses the staged store', async ({ page }) => {
  const legacy = await seed(page)
  await openAccounts(page)
  await page.getByRole('button', { name: 'Add transaction', exact: true }).click()
  await page.getByLabel('Payee or description').fill('Synthetic payee')
  await page.getByRole('button', { name: 'Save as New Payee' }).click()
  await expect.poll(async () => JSON.parse((await saved(page))['money-honey-payees'])?.payees).toContain('Synthetic payee')
  expect(await page.evaluate(async () => (await import('/src/backupData.js')).createBackupSnapshot().data)).toEqual(legacy)
  await page.reload()
  expect(JSON.parse((await saved(page))['money-honey-payees']).payees).toContain('Synthetic payee')
})

test('deleting a bill-only transaction does not create or rewrite debt data', async ({ page }) => {
  await page.goto('/storage-test.html')
  await page.evaluate(async () => {
    const { saveAccountData } = await import('/src/accountStorage.js')
    const { saveBillData } = await import('/src/billData.js')
    saveAccountData([{ id: 1, name: 'Synthetic account', type: 'Checking', openingBalance: 100 }], [
      { id: 1, accountId: 1, name: 'Synthetic bill', amount: -20, date: '2098-01-01', cleared: false,
        linkedBillOccurrenceId: 'bill:1:2098-01-01', linkedOccurrenceType: 'bill', linkedOccurrenceId: 'bill:1:2098-01-01' }
    ])
    saveBillData({ bills: [{ id: 1, name: 'Synthetic bill', amount: 20, dueDate: '2098-01-01',
      paymentHistory: [{ dueDate: '2098-01-01', paid: true, transactionId: 1 }] }], incomes: [] })
  })
  await page.goto('/e2e-storage/accounts.html')
  await page.getByRole('button', { name: /Synthetic account/ }).click()
  await page.getByText('Synthetic bill', { exact: true }).click()
  await page.getByRole('button', { name: 'Delete Transaction', exact: true }).click()
  await page.getByRole('dialog', { name: 'Delete Transaction?' }).getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(page.getByRole('group', { name: 'Transaction row: Synthetic bill' })).toHaveCount(0)
  const current = await saved(page)
  expect(current['money-honey-debts']).toBeNull()
  expect(JSON.parse(current['money-honey-bills']).bills[0].paymentHistory).toEqual([])
})
