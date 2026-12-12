import { expect, test } from '@playwright/test'

if (process.env.CHROME_EXECUTABLE_PATH) {
  test.use({ launchOptions: { executablePath: process.env.CHROME_EXECUTABLE_PATH } })
}

test('Desert Darling renders its surfaces, controls and confirmation colors', async ({ page }) => {
  await page.route('https://fonts.googleapis.com/**', route => route.abort())
  await page.addInitScript(() => {
    localStorage.setItem('money-honey-theme-settings', JSON.stringify({ themeId: 'desert-cactus' }))
  })
  await page.goto('/')
  const continueButton = page.getByRole('button', { name: 'Continue with existing local storage' })
  await expect(page.locator('.app-shell').or(continueButton)).toBeVisible()
  if (await continueButton.isVisible()) await continueButton.click()

  const projected = page.locator('.home-projected-card')
  await expect(projected).toHaveCSS('background-color', 'rgb(63, 91, 75)')
  for (const text of await projected.locator('p, h2').all()) {
    await expect(text).toHaveCSS('color', 'rgb(255, 241, 226)')
  }
  await expect(page.locator('main > .responsive-page-title')).toHaveCSS('color', 'rgb(57, 45, 38)')
  await expect(page.locator('main > p').first()).toHaveCSS('color', 'rgb(57, 45, 38)')
  await expect(page.locator('main > p').last()).toHaveCSS('color', 'rgb(57, 45, 38)')
  await expect(page.locator('.home-bills-card')).toHaveCSS('background-image', /rgb\(255, 241, 226\).*rgb\(246, 221, 202\)/)
  await expect(page.getByRole('button', { name: 'Open quick add menu' })).toHaveCSS('background-color', 'rgb(166, 77, 56)')
  await page.getByRole('button', { name: 'Open daily spending allowance explanation' }).click()
  await expect(page.getByRole('dialog')).toHaveCSS('background-image', /rgb\(255, 241, 226\).*rgb\(246, 221, 202\)/)
  await expect(page.getByRole('dialog').getByText('Available to spend today').first().locator('..')).toHaveCSS('background-color', 'rgb(246, 221, 202)')
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click()

  await page.locator('nav > div').filter({ hasText: 'Bills' }).click()
  for (const name of ['Money Out', 'List']) {
    const button = page.getByRole('button', { name, exact: true })
    await expect(button).toHaveCSS('background-color', 'rgb(166, 77, 56)')
    await expect(button).toHaveCSS('color', 'rgb(255, 255, 255)')
    await expect(button.locator('span')).toHaveCSS('color', 'rgb(255, 255, 255)')
  }
  for (const name of ['Money In', 'Calendar']) {
    const button = page.getByRole('button', { name, exact: true })
    await expect(button).toHaveCSS('background-color', 'rgb(255, 241, 226)')
    await expect(button).toHaveCSS('color', 'rgb(57, 45, 38)')
    await expect(button.locator('span')).toHaveCSS('color', 'rgb(57, 45, 38)')
  }
  await page.getByRole('button', { name: 'Money In', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Money In', exact: true }).locator('span')).toHaveCSS('color', 'rgb(255, 255, 255)')
  await expect(page.getByRole('button', { name: 'Money Out', exact: true }).locator('span')).toHaveCSS('color', 'rgb(57, 45, 38)')

  await page.locator('nav > div').filter({ hasText: 'More' }).click()
  await page.getByRole('button', { name: 'Settings' }).click()
  const settingsCard = page.locator('.settings-menu-list > button').first()
  await expect(settingsCard).toHaveCSS('background-image', /rgb\(255, 241, 226\).*rgb\(246, 221, 202\)/)
  await expect(settingsCard.locator('.settings-menu-icon')).toHaveCSS('background-color', 'rgb(63, 91, 75)')
  await expect(settingsCard.locator('.settings-menu-chevron')).toHaveCSS('color', 'rgb(166, 77, 56)')
  await page.getByRole('button', { name: /Themes & Fonts/ }).click()
  await expect(page.locator('.theme-manual-card')).toHaveCSS('background-image', /rgb\(255, 241, 226\).*rgb\(246, 221, 202\)/)
  await expect(page.locator('.theme-preview').filter({ hasText: 'Plain Jane' })).toHaveCSS('background-color', 'rgb(243, 244, 246)')

  await page.locator('.page-back').click()
  await page.getByRole('button', { name: /Backup & Transfer/ }).click()
  await expect(page.getByRole('button', { name: 'Download Backup' })).toHaveCSS('background-color', 'rgb(166, 77, 56)')
  await expect(page.getByLabel('Backup file')).toHaveCSS('background-color', 'rgb(255, 241, 226)')
  expect(await page.getByLabel('Backup file').evaluate(input => getComputedStyle(input, '::file-selector-button').backgroundColor)).toBe('rgb(166, 77, 56)')
  await page.locator('.page-back').click()
  await page.getByRole('button', { name: /Reset App Data/ }).click()
  await expect(page.locator('.profile-action-card')).toHaveCSS('background-image', /rgb\(255, 241, 226\).*rgb\(246, 221, 202\)/)
  await expect(page.locator('.profile-action-warning').first()).toHaveCSS('color', 'rgb(155, 44, 44)')
  await expect(page.getByRole('button', { name: 'Cancel' })).toHaveCSS('background-color', 'rgb(255, 241, 226)')
  await expect(page.locator('.profile-action-button-danger')).toHaveCSS('background-color', 'rgb(155, 44, 44)')
  await page.getByRole('button', { name: 'Cancel' }).click()
  await page.getByRole('button', { name: /Delete Profile/ }).click()
  await expect(page.locator('.profile-action-card')).toHaveCSS('background-image', /rgb\(255, 241, 226\).*rgb\(246, 221, 202\)/)
  await expect(page.locator('.profile-action-warning').first()).toHaveCSS('color', 'rgb(155, 44, 44)')
})
