import { expect, test } from '@playwright/test'

test('synthetic snapshots survive reopening, reject stale writes, and detect legacy conflicts', async ({ context }) => {
  await context.route('**/storage-test.html', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Storage test</title>' }))
  const first = await context.newPage()
  await first.goto('/storage-test.html')
  const initial = await first.evaluate(async () => {
    localStorage.setItem('money-honey-account-data', JSON.stringify({
      version: 1, accounts: [{ id: 1, name: 'Test' }],
      transactions: [{ id: 2, name: 'Payment', amount: -31.25, date: '2027-02-14', cleared: false }]
    }))
    localStorage.setItem('money-honey-debts', JSON.stringify({
      version: 1, debts: [{ id: 9, name: 'Test debt', startingBalance: 125, currentBalance: 125, paymentHistory: [],
        paymentSchedule: { kind: 'custom', totalInstallments: 4, completedInstallments: 0, installments: [
          { date: '2027-02-14', amount: 31.25 }, { date: '2027-03-16', amount: 31.25 }
        ] } }]
    }))
    localStorage.setItem('money-honey-payoff-plan', '{"version":1,"method":"snowball"}')
    localStorage.setItem('money-honey-theme-settings', '{"themeId":"test"}')
    const { openStagedFinancialStore } = await import('/src/stagedFinancialStore.js')
    window.testStore = await openStagedFinancialStore({ name: 'isolated-browser-test', legacyStorage: localStorage })
    return window.testStore.migrate()
  })
  expect(initial.revision).toBe(0)
  expect(initial.data).toEqual(initial.legacy)

  const second = await context.newPage()
  await second.goto('/storage-test.html')
  await second.evaluate(async () => {
    const { openStagedFinancialStore } = await import('/src/stagedFinancialStore.js')
    window.testStore = await openStagedFinancialStore({ name: 'isolated-browser-test', legacyStorage: localStorage })
  })
  const result = await first.evaluate(async () => {
    const debts = JSON.parse((await window.testStore.read()).data['money-honey-debts'])
    debts.debts[0].currentBalance = 93.75
    return window.testStore.commit(0, { 'money-honey-debts': JSON.stringify(debts) }, () => {})
  })
  expect(result.revision).toBe(1)
  const stale = await second.evaluate(async () => {
    try {
      await window.testStore.commit(0, { 'money-honey-account-data': '{}' }, () => {})
      return 'unexpected success'
    } catch (error) {
      return error.message
    }
  })
  expect(stale).toMatch(/changed/)
  expect(await second.evaluate(() => window.testStore.read())).toEqual(result)

  const aborted = await second.evaluate(async () => {
    const request = indexedDB.open('isolated-browser-test', 1)
    const db = await new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    await new Promise(resolve => {
      const tx = db.transaction('state', 'readwrite')
      tx.objectStore('state').put({ invalid: true }, 'staged')
      tx.onabort = resolve
      tx.abort()
    })
    db.close()
    return window.testStore.read()
  })
  expect(aborted).toEqual(result)

  await first.reload()
  const reopened = await first.evaluate(async () => {
    const { openStagedFinancialStore } = await import('/src/stagedFinancialStore.js')
    window.testStore = await openStagedFinancialStore({ name: 'isolated-browser-test', legacyStorage: localStorage })
    return window.testStore.migrate()
  })
  expect(reopened).toEqual(result)
  expect(await first.evaluate(() => localStorage.getItem('money-honey-debts'))).toBe(initial.legacy['money-honey-debts'])

  await second.evaluate(() => localStorage.setItem('money-honey-debts', '{"legacy":"changed"}'))
  const conflict = await first.evaluate(async () => {
    try {
      await window.testStore.commit(1, { 'money-honey-account-data': '{}' }, () => {})
      return 'unexpected success'
    } catch (error) {
      return error.message
    }
  })
  expect(conflict).toMatch(/Legacy financial data changed/)
  expect(await first.evaluate(() => window.testStore.read())).toEqual(result)
})
