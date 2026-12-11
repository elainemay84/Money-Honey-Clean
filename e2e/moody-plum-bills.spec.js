import { expect, test } from '@playwright/test'

test('Moody Plum keeps long Bills cards and interior backgrounds consistent', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('money-honey-theme-settings', JSON.stringify({ themeId: 'moody-plum' }))
  })
  await page.goto('/')
  const continueButton = page.getByRole('button', { name: 'Continue with existing local storage' })
  await expect(page.locator('.app-shell').or(continueButton)).toBeVisible()
  if (await continueButton.isVisible()) await continueButton.click()

  const shell = page.locator('.app-shell')
  const home = await shell.evaluate(element => ({
    background: getComputedStyle(document.body, '::before').background,
    card: getComputedStyle(element.querySelector('main > section')).backgroundImage
  }))
  await page.locator('.theme-nav-item, .theme-nav-item-active').filter({ hasText: 'Bills' }).click()
  const list = page.locator('.bills-list')
  await expect(list).toBeVisible()
  const styles = await list.evaluate(element => {
    const shell = element.closest('.app-shell')
    const background = getComputedStyle(element)
    const nested = getComputedStyle(element.querySelector('.bill-list-month'))
    return {
      background: getComputedStyle(document.body, '::before').background,
      card: background.backgroundImage,
      size: background.backgroundSize,
      height: element.getBoundingClientRect().height,
      nested: nested.backgroundImage,
      nestedColor: nested.backgroundColor,
      headingTop: document.querySelector('.bills-page-header').getBoundingClientRect().top,
      shellPadding: parseFloat(getComputedStyle(shell.querySelector('.app-scroll')).paddingTop)
    }
  })
  expect(styles.background).toBe(home.background)
  expect(styles.card).toBe(home.card)
  expect(styles.height).toBeGreaterThan(844)
  expect(styles.size).toContain('min(100%')
  expect(styles.nested).toBe('none')
  expect(styles.nestedColor).toBe('rgba(0, 0, 0, 0)')
  expect(styles.headingTop).toBe(styles.shellPadding)

  const box = await list.boundingBox()
  const screenshot = await page.screenshot({ scale: 'css' })
  const colors = await page.evaluate(async ({ image, x, y }) => {
    const bitmap = new Image()
    bitmap.src = `data:image/png;base64,${image}`
    await bitmap.decode()
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const context = canvas.getContext('2d')
    context.drawImage(bitmap, 0, 0)
    return [30, 430].map(offset => [...context.getImageData(x, y + offset, 1, 1).data])
  }, { image: screenshot.toString('base64'), x: Math.round(box.x + 6), y: Math.round(box.y) })
  expect(colors[0][0] - colors[1][0]).toBeGreaterThan(8)

  await page.getByRole('button', { name: 'Money In' }).click()
  await expect(page.getByText('Nothing scheduled in this date range.')).toBeVisible()
  await page.getByRole('button', { name: 'Calendar' }).click()
  const calendarCards = page.locator('main > section')
  await expect(calendarCards).toHaveCount(2)
  for (const card of await calendarCards.all()) {
    expect(await card.evaluate(element => getComputedStyle(element).backgroundImage)).toBe(home.card)
  }
  await expect(page.getByText('Nothing scheduled for this date.')).toBeVisible()
})
