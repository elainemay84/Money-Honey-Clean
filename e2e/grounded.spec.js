import { expect, test } from '@playwright/test'

if (process.env.CHROME_EXECUTABLE_PATH) {
  test.use({ launchOptions: { executablePath: process.env.CHROME_EXECUTABLE_PATH } })
}

test('Grounded applies its wallpaper and readable controls across pages', async ({ page }) => {
  await page.route('https://fonts.googleapis.com/**', route => route.abort())
  await page.addInitScript(() => {
    localStorage.setItem('money-honey-theme-settings', JSON.stringify({ themeId: 'sage-stone' }))
    localStorage.setItem('money-honey-account-data', JSON.stringify({
      version: 1,
      accounts: [{ id: 1, name: 'Checking', type: 'Checking', openingBalance: 500, openingDate: '2025-01-01', isMain: true }],
      transactions: [
        { id: 1, accountId: 1, name: 'Cleared purchase', amount: -25, date: '2026-12-11', cleared: true },
        { id: 2, accountId: 1, name: 'Pending income', amount: 40, date: '2026-12-10', cleared: false }
      ]
    }))
  })
  await page.goto('/')
  const continueButton = page.getByRole('button', { name: 'Continue with existing local storage' })
  await expect(page.locator('.app-shell').or(continueButton)).toBeVisible()
  if (await continueButton.isVisible()) await continueButton.click()

  const wallpaper = () => page.evaluate(() => getComputedStyle(document.body, '::before').backgroundImage)
  expect(await wallpaper()).toContain('/themes/sage-stone/home-background.png')
  expect(await page.evaluate(() => getComputedStyle(document.body, '::before').backgroundSize)).toBe('cover')
  const projected = page.locator('.home-projected-card')
  await expect(projected).toHaveCSS('background-image', /rgb\(52, 69, 46\).*rgb\(82, 103, 71\)/)
  await expect(projected.locator('h2')).toHaveCSS('color', 'rgb(243, 236, 221)')
  await expect(page.locator('.home-bills-card')).toHaveCSS('background-image', /rgb\(243, 236, 221\).*rgb\(227, 220, 203\)/)
  await expect(page.getByRole('button', { name: 'Open quick add menu' })).toHaveCSS('background-color', 'rgb(196, 177, 140)')
  await expect(page.locator('nav > .theme-nav-item-active')).toHaveCSS('color', 'rgb(52, 69, 46)')
  await page.getByRole('button', { name: 'Open daily spending allowance explanation' }).click()
  await expect(page.getByRole('dialog').getByText('Available to spend today').first().locator('..')).toHaveCSS('background-color', 'rgb(227, 220, 203)')
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click()

  await page.locator('nav > div').filter({ hasText: 'Accounts' }).click()
  await page.getByRole('button', { name: /Checking/ }).first().click()
  const cleared = page.locator('[data-transaction-id="1"]')
  const pending = page.locator('[data-transaction-id="2"]')
  await expect(cleared).toHaveCSS('background-color', 'rgb(210, 221, 196)')
  await expect(pending).toHaveCSS('background-color', 'rgb(243, 236, 221)')
  await expect(cleared.locator('button')).toHaveCSS('background-color', 'rgb(71, 113, 61)')
  await expect(cleared.locator('button')).toHaveCSS('color', 'rgb(255, 255, 255)')
  await expect(pending.locator('button')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(cleared.locator('.account-transaction-amount')).toHaveCSS('color', 'rgb(165, 45, 56)')
  await expect(pending.locator('.account-transaction-amount')).toHaveCSS('color', 'rgb(40, 98, 59)')
  for (const [foreground, surface] of [
    [cleared.locator('.account-transaction-amount'), cleared],
    [pending.locator('.account-transaction-amount'), pending],
    [cleared.locator('button'), cleared.locator('button')]
  ]) {
    const color = await foreground.evaluate(element => getComputedStyle(element).color)
    const background = await surface.evaluate(element => getComputedStyle(element).backgroundColor)
    expect(contrast(color, background)).toBeGreaterThanOrEqual(4.5)
  }

  await page.locator('nav > div').filter({ hasText: 'Bills' }).click()
  expect(await wallpaper()).toContain('/themes/sage-stone/shared-background.png')
  const out = page.getByRole('button', { name: 'Money Out', exact: true })
  const incoming = page.getByRole('button', { name: 'Money In', exact: true })
  await expect(out.locator('span')).toHaveCSS('color', 'rgb(243, 236, 221)')
  await expect(incoming.locator('span')).toHaveCSS('color', 'rgb(48, 60, 52)')
  await incoming.click()
  await expect(incoming).toHaveCSS('background-color', 'rgb(82, 103, 71)')
  await expect(incoming.locator('span')).toHaveCSS('color', 'rgb(243, 236, 221)')
  await expect(out.locator('span')).toHaveCSS('color', 'rgb(48, 60, 52)')
  expect(contrast(await incoming.evaluate(element => getComputedStyle(element).color), await incoming.evaluate(element => getComputedStyle(element).backgroundColor))).toBeGreaterThanOrEqual(4.5)
  await page.getByRole('button', { name: 'Calendar', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Calendar', exact: true }).locator('span')).toHaveCSS('color', 'rgb(243, 236, 221)')
  await expect(page.getByRole('button', { name: 'List', exact: true }).locator('span')).toHaveCSS('color', 'rgb(48, 60, 52)')

  await page.locator('nav > div').filter({ hasText: 'More' }).click()
  await page.getByRole('button', { name: 'Settings' }).click()
  const sizeButtons = page.locator('.settings-appearance-options button')
  for (const button of await sizeButtons.all()) {
    await button.click()
    await expect(button).toHaveCSS('background-color', 'rgb(82, 103, 71)')
    await expect(button).toHaveCSS('color', 'rgb(243, 236, 221)')
    for (const other of await sizeButtons.locator('[aria-pressed="false"]').all()) {
      await expect(other).toHaveCSS('background-color', 'rgb(227, 220, 203)')
      await expect(other).toHaveCSS('color', 'rgb(48, 60, 52)')
    }
  }
  await expect(page.locator('.settings-menu-chevron').first()).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await page.getByRole('button', { name: /Backup & Transfer/ }).click()
  await expect(page.getByRole('button', { name: 'Download Backup' })).toHaveCSS('background-color', 'rgb(52, 69, 46)')
  await expect(page.getByLabel('Backup file')).toHaveCSS('background-color', 'rgb(227, 220, 203)')
  expect(await page.getByLabel('Backup file').evaluate(input => getComputedStyle(input, '::file-selector-button').backgroundColor)).toBe('rgb(52, 69, 46)')
  await page.locator('.page-back').click()
  await page.getByRole('button', { name: /Reset App Data/ }).click()
  await expect(page.locator('.profile-action-warning').first()).toHaveCSS('color', 'rgb(165, 45, 56)')
  await expect(page.locator('.profile-action-button-danger')).toHaveCSS('background-color', 'rgb(165, 45, 56)')
  await page.locator('.page-back').click()
  await page.getByRole('button', { name: /Themes & Fonts/ }).click()
  const groundedPreview = page.locator('.theme-preview').filter({ hasText: 'Grounded' })
  await expect(groundedPreview).toHaveAttribute('aria-pressed', 'true')
  await expect(groundedPreview).toHaveCSS('background-image', /rgba\(243, 236, 221, 0\.75\).*preview-background\.png/)
  await expect(groundedPreview).toHaveCSS('border-top-color', 'rgb(82, 103, 71)')
  await expect(groundedPreview.locator('.theme-preview-swatch')).toHaveCount(3)
})

function contrast(first, second) {
  const luminance = color => color.match(/\d+/g).slice(0, 3).map(Number).map(channel => {
    const value = channel / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  }).reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0)
  const values = [luminance(first), luminance(second)]
  return (Math.max(...values) + 0.05) / (Math.min(...values) + 0.05)
}
