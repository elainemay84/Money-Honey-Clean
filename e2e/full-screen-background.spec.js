import { expect, test } from '@playwright/test'

for (const size of [{ width: 375, height: 812 }, { width: 430, height: 932 }]) {
  test(`full-screen theme backgrounds at ${size.width}px`, async ({ page }) => {
    await page.setViewportSize(size)
    await page.route('https://fonts.googleapis.com/**', route => route.abort())
    await page.addInitScript(() => {
      localStorage.setItem('money-honey-theme-settings', JSON.stringify({ themeId: 'moody-plum', presetVersion: 2 }))
    })
    const initialHtml = await (await page.request.get('/')).text()
    expect(initialHtml).toMatch(/name="apple-mobile-web-app-capable"\s+content="yes"/)
    expect(initialHtml).toMatch(/name="apple-mobile-web-app-status-bar-style"\s+content="black-translucent"/)
    await page.goto('/')
    const continueButton = page.getByRole('button', { name: 'Continue with existing local storage' })
    await expect(page.locator('.app-shell').or(continueButton)).toBeVisible()
    if (await continueButton.isVisible()) await continueButton.click()

    const home = await page.evaluate(() => {
      const layer = getComputedStyle(document.body, '::before')
      const artwork = getComputedStyle(document.querySelector('.theme-home-floral'))
      const shell = getComputedStyle(document.querySelector('.app-shell'))
      return {
        viewport: document.querySelector('meta[name="viewport"]').content,
        status: document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]').content,
        position: layer.position,
        inset: [layer.top, layer.right, layer.bottom, layer.left],
        background: layer.background,
        shellBackground: shell.backgroundImage,
        shellColor: shell.backgroundColor,
        mask: artwork.maskImage,
        webkitMask: artwork.webkitMaskImage,
        pointerEvents: artwork.pointerEvents
      }
    })
    expect(home.viewport).toContain('viewport-fit=cover')
    expect(home.status).toBe('black-translucent')
    expect(home.position).toBe('fixed')
    expect(home.inset).toEqual(['0px', '0px', '0px', '0px'])
    expect(home.background).toContain('damask-texture.webp')
    expect(home.shellBackground).toBe('none')
    expect(home.shellColor).toBe('rgba(0, 0, 0, 0)')
    expect(home.mask).toContain('linear-gradient')
    expect(home.webkitMask).toContain('linear-gradient')
    expect(home.pointerEvents).toBe('none')

    let interior
    for (const label of ['Bills', 'Accounts', 'Debt', 'More']) {
      await page.locator('.theme-nav-item, .theme-nav-item-active').filter({ hasText: label }).click()
      const current = await page.evaluate(() => {
        const floral = document.querySelector('.theme-interior-floral')
        const heading = document.querySelector('main h1')
        const nav = document.querySelector('nav').getBoundingClientRect()
        const style = getComputedStyle(floral)
        return {
          background: getComputedStyle(document.body, '::before').background,
          floral: [style.top, style.right, style.width, style.height, style.backgroundImage, style.maskImage],
          headingTop: heading?.getBoundingClientRect().top,
          navBottom: nav.bottom,
          width: document.documentElement.scrollWidth,
          viewport: innerWidth
        }
      })
      expect(current.background).toBe(home.background)
      if (interior) expect(current.floral).toEqual(interior)
      interior = current.floral
      if (current.headingTop !== undefined) {
        expect(current.headingTop).toBeGreaterThanOrEqual(0)
        expect(current.headingTop).toBeLessThan(100)
      }
      expect(current.width).toBeLessThanOrEqual(current.viewport)
      expect(current.navBottom).toBeLessThanOrEqual(size.height)
    }
  })
}
