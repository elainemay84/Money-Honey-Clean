import { expect, test } from '@playwright/test'

async function seed(page, payments = false) {
  await page.clock.setFixedTime(new Date('2035-01-15T12:00:00Z'))
  await page.goto('/storage-test.html')
  return page.evaluate(async hasPayments => {
    const { saveAccountData } = await import('/src/accountStorage.js')
    const { saveBillData } = await import('/src/billData.js')
    const { createPaymentPlan } = await import('/src/debtSchedule.js')
    const { saveDebts, synchronizeDebtBills, createDebtPayment, setDebtTransactionCleared } = await import('/src/debtData.js')
    const { createBackupSnapshot } = await import('/src/backupData.js')
    saveAccountData([{ id: 1, name: 'Synthetic account', type: 'Checking', openingBalance: 300, isMain: true }], [
      { id: 1, accountId: 1, name: 'Unrelated', amount: -5, date: '2035-01-01', cleared: true }
    ])
    saveBillData({ bills: [{ id: 1, name: 'Unrelated bill', amount: 8, dueDate: '2035-01-20', frequency: 'monthly', paymentHistory: [] }],
      incomes: [{ id: 1, name: 'Unrelated income', amount: 100, dueDate: '2035-01-21', frequency: 'monthly', paymentHistory: [] }] })
    saveDebts([
      { id: 1, name: 'Bassdash synthetic', provider: 'Synthetic provider', type: 'Other', startingBalance: 35, currentBalance: 42.4,
        interestRate: 0, minimumPayment: 14.1, accountId: 1, paymentHistory: [],
        statementDetails: { purchaseAmount: 35, totalRepayment: 42.4, totalInterest: 7.4 },
        paymentSchedule: createPaymentPlan([
          { dueDate: '2035-02-01', amount: 14.1 }, { dueDate: '2035-03-01', amount: 14.1 }, { dueDate: '2035-04-01', amount: 14.2 }
        ]) },
      { id: 2, name: 'Electric scooter synthetic', provider: 'Synthetic provider', type: 'Other', startingBalance: 70, currentBalance: 81,
        interestRate: 0, minimumPayment: 20, accountId: 1, paymentHistory: [],
        paymentSchedule: createPaymentPlan([
          { dueDate: '2035-02-10', amount: 20 }, { dueDate: '2035-03-10', amount: 20 },
          { dueDate: '2035-04-10', amount: 20 }, { dueDate: '2035-05-10', amount: 21 }
        ]) }
    ])
    synchronizeDebtBills()
    if (hasPayments) {
      createDebtPayment(1, '1:1', { total: 14.1, principal: 14.1, date: '2035-02-01', accountId: 1 })
      setDebtTransactionCleared(2, true)
      createDebtPayment(1, '1:2', { total: 14.1, principal: 14.1, date: '2035-03-01', accountId: 1 })
    }
    return createBackupSnapshot().data
  }, payments)
}

async function snapshot(page) {
  await page.waitForFunction(() => Boolean(window.indexedSession))
  return page.evaluate(async () => (await import('/src/backupData.js')).createBackupSnapshot(window.indexedSession.storage).data)
}

async function navigate(page, label) {
  await page.locator('.theme-nav-item, .theme-nav-item-active').filter({ hasText: label }).click()
}

async function open(page) {
  await page.goto('/e2e-storage/app.html')
  await navigate(page, 'Debt')
  await expect(page.getByRole('button', { name: 'Add debt', exact: true })).toBeVisible()
}

async function editDebt(page, name) {
  await page.getByRole('button', { name: `Debt row: ${name}` }).click()
  await page.getByRole('button', { name: 'Edit Debt', exact: true }).click()
}

test.beforeEach(async ({ context }) => {
  await context.route('**/storage-test.html', route => route.fulfill({
    contentType: 'text/html', body: '<!doctype html><title>Synthetic fixture</title>'
  }))
})

test('Bassdash and scooter plans stay independent when editing installment dates and amounts', async ({ page }) => {
  const legacy = await seed(page)
  await open(page)
  await editDebt(page, 'Bassdash synthetic')
  const form = page.getByRole('dialog', { name: 'Edit debt form' })
  await form.locator('.payment-plan-row').nth(1).locator('summary').click()
  await form.getByLabel('Installment 2 amount').fill('15.12')
  await form.getByLabel('Installment 2 date').fill('2035-03-04')
  page.once('dialog', dialog => dialog.accept())
  await form.getByRole('button', { name: 'Save Debt' }).click()
  await expect(form).toBeHidden()
  const saved = await snapshot(page)
  const debts = JSON.parse(saved['money-honey-debts']).debts
  const original = JSON.parse(legacy['money-honey-debts']).debts
  expect(debts[0].paymentSchedule.installments[1]).toMatchObject({
    scheduledDate: '2035-03-01', dueDate: '2035-03-04', amount: 15.12, installmentNumber: 2
  })
  expect(debts[0].currentBalance).toBe(42.4)
  expect(debts[0].statementDetails).toEqual(original[0].statementDetails)
  expect(debts[1]).toEqual(original[1])
  const bills = JSON.parse(saved['money-honey-bills'])
  const originalBills = JSON.parse(legacy['money-honey-bills'])
  expect(bills.bills.filter(bill => bill.debtId !== 1)).toEqual(originalBills.bills.filter(bill => bill.debtId !== 1))
  expect(bills.incomes).toEqual(originalBills.incomes)
  expect(saved['money-honey-account-data']).toBe(legacy['money-honey-account-data'])
  await page.reload()
  expect(await snapshot(page)).toEqual(saved)
  expect(await page.evaluate(async () => (await import('/src/backupData.js')).createBackupSnapshot().data)).toEqual(legacy)
})

test('deleting a debt atomically removes linked pending payments but keeps cleared history and unrelated data', async ({ page }) => {
  const legacy = await seed(page, true)
  await open(page)
  await editDebt(page, 'Bassdash synthetic')
  const before = await snapshot(page)
  await page.evaluate(() => {
    window.originalPut = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function () { throw new Error('Synthetic debt deletion failure') }
  })
  page.once('dialog', dialog => dialog.accept())
  await page.getByRole('button', { name: 'Delete Debt', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Edit debt form' }).getByRole('alert')).toContainText('Synthetic debt deletion failure')
  expect(await snapshot(page)).toEqual(before)
  await page.evaluate(() => { IDBObjectStore.prototype.put = window.originalPut })
  page.once('dialog', dialog => dialog.accept())
  await page.getByRole('button', { name: 'Delete Debt', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Edit debt form' })).toBeHidden()
  const saved = await snapshot(page)
  const transactions = JSON.parse(saved['money-honey-account-data']).transactions
  const previous = JSON.parse(before['money-honey-account-data']).transactions
  expect(transactions.map(item => item.id)).toEqual([1, 2])
  expect(transactions[0]).toEqual(previous[0])
  const cleared = { ...previous[1] }
  delete cleared.linkedDebtId
  delete cleared.linkedDebtPaymentId
  expect(transactions[1]).toEqual(cleared)
  expect(JSON.parse(saved['money-honey-debts']).debts).toEqual([JSON.parse(before['money-honey-debts']).debts[1]])
  const bills = JSON.parse(saved['money-honey-bills'])
  const oldBills = JSON.parse(before['money-honey-bills'])
  expect(bills.bills.filter(bill => bill.id !== 2)).toEqual(oldBills.bills.filter(bill => bill.id !== 2))
  expect(bills.bills.find(bill => bill.id === 2)).toMatchObject({ debtId: null, scheduleDisposition: 'deleted' })
  expect(bills.incomes).toEqual(oldBills.incomes)
  await page.reload()
  expect(await snapshot(page)).toEqual(saved)
  expect(await page.evaluate(async () => (await import('/src/backupData.js')).createBackupSnapshot().data)).toEqual(legacy)
})

test('debt edits reject stale data and failed commits without modifying bills or other debts', async ({ page }) => {
  await seed(page)
  await open(page)
  await editDebt(page, 'Bassdash synthetic')
  const form = page.getByRole('dialog', { name: 'Edit debt form' })
  await form.getByLabel('Debt name').fill('Attempted edit')
  await page.evaluate(async () => {
    const { loadDebts, saveDebts } = await import('/src/debtData.js')
    await window.indexedSession.transaction(draft => {
      const debts = loadDebts(draft)
      debts[0].currentBalance = 40
      saveDebts(debts, draft)
    })
  })
  const current = await snapshot(page)
  await form.getByRole('button', { name: 'Save Debt' }).click()
  await expect(form.getByRole('alert')).toContainText('changed while you were editing')
  expect(await snapshot(page)).toEqual(current)
  await form.getByRole('button', { name: 'Cancel' }).click()
  await editDebt(page, 'Bassdash synthetic')
  await form.getByLabel('Debt name').fill('Failed edit')
  await page.evaluate(() => {
    window.originalPut = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function () { throw new Error('Synthetic debt save failure') }
  })
  await form.getByRole('button', { name: 'Save Debt' }).click()
  await expect(form.getByRole('alert')).toContainText('Synthetic debt save failure')
  expect(await snapshot(page)).toEqual(current)
  await page.evaluate(() => { IDBObjectStore.prototype.put = window.originalPut })
  await page.reload()
  expect(await snapshot(page)).toEqual(current)
})

test('a stale debt editor in another tab cannot overwrite a committed schedule', async ({ page, context }) => {
  const legacy = await seed(page)
  await open(page)
  const other = await context.newPage()
  await other.clock.setFixedTime(new Date('2035-01-15T12:00:00Z'))
  await open(other)
  await editDebt(page, 'Bassdash synthetic')
  await editDebt(other, 'Bassdash synthetic')
  await page.getByLabel('Debt name').fill('Edited synthetic debt')
  await page.getByRole('button', { name: 'Save Debt' }).click()
  await expect(page.getByRole('dialog', { name: 'Edit debt form' })).toBeHidden()
  const saved = await snapshot(page)
  await other.getByLabel('Debt name').fill('Stale edit')
  await other.getByRole('button', { name: 'Save Debt' }).click()
  await expect(other.getByRole('dialog', { name: 'Edit debt form' }).getByRole('alert')).toContainText('Financial data changed')
  expect(await snapshot(page)).toEqual(saved)
  await other.reload()
  expect(await snapshot(other)).toEqual(saved)
  expect(JSON.parse(saved['money-honey-debts']).debts[1]).toEqual(JSON.parse(legacy['money-honey-debts']).debts[1])
})

test('payoff planner opened from Debt persists independently of debt records', async ({ page }) => {
  const legacy = await seed(page)
  await open(page)
  await page.getByRole('button', { name: 'Payoff Planner' }).click()
  await page.getByLabel('Total extra toward all debts each month').fill('30')
  await page.getByRole('button', { name: 'Save my plan' }).click()
  await expect(page.getByText('Plan saved on this device.')).toBeVisible()
  const saved = await snapshot(page)
  expect(JSON.parse(saved['money-honey-payoff-plan']).extraMonthlyPayment).toBe(30)
  expect(saved['money-honey-debts']).toBe(legacy['money-honey-debts'])
  await page.reload()
  await navigate(page, 'Debt')
  await page.getByRole('button', { name: 'Payoff Planner' }).click()
  await expect(page.getByLabel('Total extra toward all debts each month')).toHaveValue('30')
  expect(await snapshot(page)).toEqual(saved)
})

test('a synthetic screenshot imports its own installment dates and amounts without replacing other plans', async ({ page }) => {
  test.setTimeout(150_000)
  const legacy = await seed(page)
  await open(page)
  const image = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 1400
    canvas.height = 700
    const context = canvas.getContext('2d')
    context.fillStyle = 'white'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.fillStyle = 'black'
    context.font = '44px Arial'
    for (const [index, line] of [
      'Payment schedule',
      'Payment 1 Feb 05, 2035 $11.12 due',
      'Payment 2 Mar 05, 2035 $11.12 due',
      'Payment 3 Apr 05, 2035 $11.13 due'
    ].entries()) context.fillText(line, 60, 110 + index * 100)
    return canvas.toDataURL('image/png').split(',')[1]
  })
  await page.getByRole('button', { name: 'Add debt', exact: true }).click()
  await page.getByRole('button', { name: 'Add Payment Plan' }).click()
  await page.getByRole('button', { name: 'Scan / Upload Payment Plan' }).click()
  await page.getByLabel('Statement image').setInputFiles({
    name: 'synthetic-plan.png', mimeType: 'image/png', buffer: Buffer.from(image, 'base64')
  })
  const form = page.getByRole('dialog', { name: 'Add payment plan form' })
  await expect(form).toBeVisible({ timeout: 90_000 })
  await form.getByLabel('Debt name').fill('Imported synthetic plan')
  const confirmation = form.getByText('I confirmed this plan is active and reviewed the payment statuses.')
  if (await confirmation.isVisible()) await confirmation.locator('input').check()
  await form.getByRole('button', { name: 'Add Payment Plan' }).click()
  await expect(form).toBeHidden()
  const saved = await snapshot(page)
  const debts = JSON.parse(saved['money-honey-debts']).debts
  expect(debts.slice(0, 2)).toEqual(JSON.parse(legacy['money-honey-debts']).debts)
  expect(debts[2].paymentSchedule.installments.map(row => [row.dueDate, row.amount])).toEqual([
    ['2035-02-05', 11.12], ['2035-03-05', 11.12], ['2035-04-05', 11.13]
  ])
  await page.reload()
  expect(await snapshot(page)).toEqual(saved)
})

test('rescheduling and skipping a debt occurrence leaves both original installment plans and balances intact', async ({ page }) => {
  const legacy = await seed(page)
  await open(page)
  await navigate(page, 'Bills')
  await page.getByRole('group', { name: 'Bill row: Bassdash synthetic' }).first().click()
  await page.getByLabel('Due date').fill('2035-02-03')
  await page.getByLabel('Amount', { exact: true }).fill('13.95')
  await page.getByRole('button', { name: 'Save Bill' }).click()
  await expect(page.getByRole('dialog')).toBeHidden()
  let saved = await snapshot(page)
  expect(saved['money-honey-debts']).toBe(legacy['money-honey-debts'])
  expect(saved['money-honey-account-data']).toBe(legacy['money-honey-account-data'])
  await page.getByRole('group', { name: 'Bill row: Bassdash synthetic' }).first().click()
  await expect(page.getByLabel('Due date')).toHaveValue('2035-02-03')
  await expect(page.getByLabel('Amount', { exact: true })).toHaveValue('13.95')
  page.once('dialog', dialog => dialog.accept())
  await page.getByRole('button', { name: 'Skip This Payment' }).click()
  await expect(page.getByRole('button', { name: 'Undo Skip' })).toBeVisible()
  saved = await snapshot(page)
  expect(saved['money-honey-debts']).toBe(legacy['money-honey-debts'])
  expect(saved['money-honey-account-data']).toBe(legacy['money-honey-account-data'])
  expect(JSON.parse(saved['money-honey-bills']).bills.find(bill => bill.debtId === 2))
    .toEqual(JSON.parse(legacy['money-honey-bills']).bills.find(bill => bill.debtId === 2))
  await page.reload()
  expect(await snapshot(page)).toEqual(saved)
})
