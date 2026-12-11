import { expect, test } from '@playwright/test'
import { THEME_PRESETS } from '../src/themeData.js'

test('transaction add stays fixed, clear of the register and navigation in every theme', async ({ page }) => {
  await page.route('https://fonts.googleapis.com/**', route => route.abort())
  await page.addInitScript(() => {
    if (localStorage.getItem('money-honey-account-data')) return
    const transactions = Array.from({ length: 60 }, (_, index) => ({
      id: index + 1, accountId: 1, name: `Transaction ${index + 1}`, amount: -(index + 1),
      date: `2026-01-${String(index % 28 + 1).padStart(2, '0')}`, cleared: index % 2 === 0
    }))
    localStorage.setItem('money-honey-account-data', JSON.stringify({
      version: 1, accounts: [{ id: 1, name: 'Checking', type: 'Checking', openingBalance: 5000,
        openingDate: '2025-01-01', defaultCleared: false, archived: false }], transactions
    }))
  })
  await page.goto('/')
  for (const theme of THEME_PRESETS) {
    await page.evaluate(id => localStorage.setItem('money-honey-theme-settings', JSON.stringify({
      themeId: id, presetVersion: 2
    })), theme.id)
    await page.reload()
    await page.getByRole('button', { name: 'Continue with existing local storage' }).click()
    await page.locator('.theme-nav-item, .theme-nav-item-active').filter({ hasText: 'Accounts' }).click()
    await page.getByRole('button', { name: /Checking/ }).first().click()
    const add = page.getByRole('button', { name: 'Add transaction', exact: true })
    await expect(add).toBeVisible()
    const before = await page.evaluate(() => localStorage.getItem('money-honey-account-data'))
    const initialRows = await page.locator('.account-transaction-row').allTextContents()
    const states = await page.locator('.account-transaction-row button[aria-pressed]').evaluateAll(buttons =>
      buttons.map(button => button.getAttribute('aria-pressed')))
    let firstRect
    for (const fraction of [0, 0.5, 1]) {
      await page.evaluate(value => {
        const scroll = document.querySelector('.app-scroll')
        scroll.scrollTop = (scroll.scrollHeight - scroll.clientHeight) * value
      }, fraction)
      const geometry = await page.evaluate(() => {
        const button = document.querySelector('.account-add-fixed')
        const nav = document.querySelector('nav')
        const rect = element => {
          const box = element.getBoundingClientRect()
          return { left: box.left, right: box.right, top: box.top, bottom: box.bottom }
        }
        return { button: rect(button), nav: rect(nav), scroll: rect(document.querySelector('.app-scroll')), position: getComputedStyle(button).position,
          fields: [...document.querySelectorAll('.account-transaction-date, .account-transaction-amount, .account-transaction-running')].map(rect) }
      })
      expect(geometry.position, theme.id).toBe('fixed')
      expect(geometry.button.bottom, theme.id).toBeLessThanOrEqual(geometry.nav.top)
      expect(geometry.button.top, theme.id).toBeGreaterThanOrEqual(0)
      expect(geometry.button.right, theme.id).toBeLessThanOrEqual(page.viewportSize().width)
      if (firstRect) expect(Math.abs(geometry.button.top - firstRect.top), theme.id).toBeLessThan(1)
      firstRect = geometry.button
      for (const field of geometry.fields) {
        const visible = field.bottom > geometry.scroll.top && field.top < geometry.scroll.bottom
        const overlaps = visible && field.left < geometry.button.right && field.right > geometry.button.left
          && field.top < geometry.button.bottom && field.bottom > geometry.button.top
        expect(overlaps, theme.id).toBe(false)
      }
    }
    expect(await page.locator('.account-transaction-row').allTextContents()).toEqual(initialRows)
    expect(await page.locator('.account-transaction-row button[aria-pressed]').evaluateAll(buttons =>
      buttons.map(button => button.getAttribute('aria-pressed')))).toEqual(states)
    expect(await page.evaluate(() => localStorage.getItem('money-honey-account-data'))).toBe(before)
    await add.click()
    await expect(page.getByRole('dialog').getByRole('heading', { name: 'Add Transaction' })).toBeVisible()
  }
})
