import { expect, test } from '@playwright/test'
import { THEME_PRESETS } from '../src/themeData.js'

test('transaction add floats above the register and navigation in every theme', async ({ page }) => {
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
        const scroll = document.querySelector('.app-scroll')
        return { button: rect(button), nav: rect(nav), scroll: rect(scroll), position: getComputedStyle(button).position,
          paddingBottom: parseFloat(getComputedStyle(scroll).paddingBottom),
          lastRow: rect(document.querySelector('.account-transaction-row:last-child')) }
      })
      expect(geometry.position, theme.id).toBe('fixed')
      expect(geometry.button.bottom, theme.id).toBeLessThanOrEqual(geometry.nav.top)
      expect(Math.abs(geometry.scroll.bottom - geometry.nav.top), theme.id).toBeLessThan(1)
      expect(geometry.paddingBottom, theme.id).toBeLessThanOrEqual(10)
      expect(geometry.button.top, theme.id).toBeGreaterThanOrEqual(0)
      expect(geometry.button.right, theme.id).toBeLessThanOrEqual(page.viewportSize().width)
      if (firstRect) expect(Math.abs(geometry.button.top - firstRect.top), theme.id).toBeLessThan(1)
      firstRect = geometry.button
      if (fraction === 1) {
        expect(geometry.lastRow.top, theme.id).toBeGreaterThanOrEqual(geometry.scroll.top)
        expect(geometry.lastRow.bottom, theme.id).toBeLessThanOrEqual(geometry.scroll.bottom)
        expect(geometry.lastRow.bottom, theme.id).toBeLessThanOrEqual(geometry.button.top)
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

test('navigation and scroll viewport remain aligned at every appearance size', async ({ page }) => {
  await page.route('https://fonts.googleapis.com/**', route => route.abort())
  await page.goto('/')
  for (const size of ['small', 'medium', 'large']) {
    await page.evaluate(value => localStorage.setItem('money-honey-appearance-size', value), size)
    await page.reload()
    const continueButton = page.getByRole('button', { name: 'Continue with existing local storage' })
    await expect(page.locator('.app-shell').or(continueButton)).toBeVisible()
    if (await continueButton.isVisible()) await continueButton.click()
    await page.locator('.theme-nav-item, .theme-nav-item-active').filter({ hasText: 'Bills' }).click()
    const geometry = await page.evaluate(() => {
      const scroll = document.querySelector('.app-scroll')
      const dock = document.querySelector('.app-navigation-dock')
      const nav = document.querySelector('nav')
      return {
        scrollBottom: scroll.getBoundingClientRect().bottom,
        navTop: nav.getBoundingClientRect().top,
        dockBottom: dock.getBoundingClientRect().bottom,
        viewportBottom: window.innerHeight
      }
    })
    expect(Math.abs(geometry.scrollBottom - geometry.navTop), size).toBeLessThan(1)
    expect(Math.abs(geometry.dockBottom - geometry.viewportBottom), size).toBeLessThanOrEqual(2)
  }
})
