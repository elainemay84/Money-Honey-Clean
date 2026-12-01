import { expect, test } from '@playwright/test'
import { fileURLToPath } from 'node:url'

const dates = ['2026-12-18', '2027-01-18', '2027-02-18', '2027-03-18', '2027-04-18', '2027-05-18']
const amounts = ['106.55', '106.55', '106.55', '106.55', '106.55', '106.56']
const reviewLabel = 'I confirmed this plan is active and reviewed the payment statuses.'
const savedData = page => page.evaluate(() => Object.fromEntries(
  Object.keys(localStorage).filter(key => /accounts?|debts|bills|payees|categor/.test(key))
    .map(key => [key, localStorage.getItem(key)])
))

async function openPlan(page, scan) {
  await page.goto('/')
  await page.locator('.theme-nav-item').filter({ hasText: 'Debt' }).click()
  await page.getByRole('button', { name: 'Add debt', exact: true }).click()
  await page.getByRole('button', { name: 'Add Payment Plan', exact: true }).click()
  await page.getByRole('button', { name: scan ? 'Scan / Upload Payment Plan' : 'Enter Manually', exact: true }).click()
}

async function freezeToDec2026(page) {
  await page.addInitScript(() => {
    const now = new Date('2026-12-01T12:00:00').valueOf()
    const RealDate = Date
    class FrozenDate extends RealDate {
      constructor(...args) {
        if (args.length) super(...args)
        else super(now)
      }
      static now() { return now }
      static parse(value) { return RealDate.parse(value) }
      static UTC(...args) { return RealDate.UTC(...args) }
    }
    globalThis.Date = FrozenDate
  })
}

test.beforeEach(async ({ page }) => {
  await page.route('https://fonts.googleapis.com/**', route => route.abort())
})

test('real checkout image reaches the rendered form through canvas and the bundled OCR worker', async ({ page }) => {
  await freezeToDec2026(page)
  await openPlan(page, true)
  const before = await savedData(page)
  // Representative dark checkout photo: no schedule heading, sloping timeline, and no printed year/status.
  await page.getByLabel('Statement image', { exact: true }).setInputFiles(
    fileURLToPath(new URL('../src/fixtures/onepay-checkout.png', import.meta.url))
  )
  const form = page.locator('[aria-label="Add payment plan form"]')
  await expect(form).toBeVisible({ timeout: 110_000 })
  await expect(form.locator('.payment-plan-row')).toHaveCount(6)
  await expect(form.getByLabel('Number of payments', { exact: true })).toHaveValue('6')
  await expect(form.getByLabel('Generated schedule frequency')).toHaveValue('monthly')
  await expect(form.getByLabel('Total interest', { exact: true })).toHaveValue('58.08')
  await expect(form.getByLabel('Plan APR')).toHaveValue('33.49')
  await expect(form.getByLabel('First payment date', { exact: true })).toHaveValue(dates[0])
  await expect(form.getByLabel('Year of first payment')).toHaveCount(0)
  for (const [index, date] of dates.entries()) {
    await expect(form.locator('.payment-plan-row').nth(index).locator('summary')).toContainText(date)
    await expect(form.getByLabel(`Installment ${index + 1} amount`, { exact: true })).toHaveValue(amounts[index])
  }
  await expect(form.getByLabel('Balance Owing')).toHaveValue('639.31')
  for (const [index, date] of dates.entries()) {
    const row = form.locator('.payment-plan-row').nth(index)
    await expect(row.locator('summary')).toContainText(date)
    await expect(row.locator('summary')).toContainText(`$${amounts[index]}`)
    await row.locator('summary').click()
    await expect(form.getByLabel(`Installment ${index + 1} date`, { exact: true })).toHaveValue(date)
    await expect(form.getByLabel(`Installment ${index + 1} status`, { exact: true })).toHaveValue('due')
  }
  for (const label of ['Purchase amount', 'Total repayment', 'Current balance · amount still owed']) {
    await expect(form.getByLabel(label, { exact: true })).toHaveCount(0)
  }
  expect(await savedData(page)).toEqual(before)
  await form.getByRole('button', { name: 'Add Payment Plan', exact: true }).click()
  await expect(form.getByRole('alert')).toContainText('Confirm the plan is active')
  expect(await savedData(page)).toEqual(before)
  await form.getByLabel(reviewLabel).check()
  await form.getByRole('button', { name: 'Add Payment Plan', exact: true }).click()
  await expect(form).toHaveCount(0)
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('money-honey-debts')).debts)
  expect(saved).toHaveLength(1)
  expect(saved[0].currentBalance).toBe(639.31)
  expect(saved[0].paymentHistory).toEqual([])
  expect(saved[0].paymentSchedule.installments.map(row => [row.dueDate, row.amount]))
    .toEqual(dates.map((date, index) => [date, Number(amounts[index])]))
  const after = await savedData(page)
  for (const key of Object.keys(before).filter(key => !/debts|bills/.test(key))) expect(after[key]).toBe(before[key])
})

test('manual entry and editing keep exact installments and the verified saved balance', async ({ page }) => {
  await openPlan(page, false)
  const form = page.locator('[aria-label="Add payment plan form"]')
  await form.getByLabel('Debt name', { exact: true }).fill('Manual plan')
  await form.getByLabel('Balance Owing').fill('639.31')
  await form.getByLabel('Number of payments', { exact: true }).fill('6')
  await form.getByLabel('First payment date', { exact: true }).fill(dates[0])
  await form.getByLabel('Generated schedule frequency').selectOption('monthly')
  await expect(form.locator('.payment-plan-row')).toHaveCount(6)
  await expect(form.getByLabel(reviewLabel)).toHaveCount(0)
  await form.getByRole('button', { name: 'Add Payment Plan', exact: true }).click()
  await page.getByLabel('Debt row: Manual plan', { exact: true }).click()
  await page.getByRole('button', { name: 'Edit Debt', exact: true }).click()
  const edit = page.locator('[aria-label="Edit debt form"]')
  await expect(edit.getByLabel('Balance Owing')).toHaveValue('639.31')
  await expect(edit.getByLabel('Generated schedule frequency')).toHaveValue('monthly')
  await expect(edit.locator('.payment-plan-row')).toHaveCount(6)
  const rowsBefore = await edit.locator('.payment-plan-row summary').allTextContents()
  await edit.getByLabel('Debt name', { exact: true }).fill('Reviewed manual plan')
  await edit.getByLabel('Balance Owing').fill('600')
  await edit.getByRole('button', { name: 'Save Debt', exact: true }).click()
  await page.getByLabel('Debt row: Reviewed manual plan', { exact: true }).click()
  await page.getByRole('button', { name: 'Edit Debt', exact: true }).click()
  await expect(edit.getByLabel('Balance Owing')).toHaveValue('600')
  expect(await edit.locator('.payment-plan-row summary').allTextContents()).toEqual(rowsBefore)
})
