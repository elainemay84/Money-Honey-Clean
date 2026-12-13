import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, afterEach, test } from 'node:test'
import { Window } from 'happy-dom'
import { createServer } from 'vite'
import { saveDebts } from './debtData.js'
import { createPaymentPlan } from './debtSchedule.js'
import { saveBillData } from './billData.js'
import { saveAccountData } from './accountStorage.js'

const browser = new Window({ url: 'http://localhost/' })
for (const key of ['window', 'document', 'navigator', 'localStorage', 'Event', 'MouseEvent', 'HTMLElement', 'Node']) {
  Object.defineProperty(globalThis, key, {
    configurable: true,
    value: key === 'window' ? browser
      : key === 'document' ? browser.document
        : key === 'navigator' ? browser.navigator
          : key === 'localStorage' ? browser.localStorage
            : browser[key]
  })
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const themeMeta = browser.document.createElement('meta')
themeMeta.setAttribute('name', 'theme-color')
browser.document.head.append(themeMeta)
const statusBarMeta = browser.document.createElement('meta')
statusBarMeta.setAttribute('name', 'apple-mobile-web-app-status-bar-style')
statusBarMeta.setAttribute('content', 'black-translucent')
browser.document.head.append(statusBarMeta)

const React = await import('react')
const { act } = React
const { createRoot } = await import('react-dom/client')
const vite = await createServer({
  configFile: new URL('../vite.config.js', import.meta.url).pathname,
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'silent'
})
const { default: App } = await vite.ssrLoadModule('/src/App.jsx')
const roots = []

async function renderApp(props = {}) {
  const container = browser.document.createElement('div')
  browser.document.body.append(container)
  const root = createRoot(container)
  roots.push(root)
  await act(async () => root.render(React.createElement(App, props)))
  return container
}

const findButton = (container, label) =>
  [...container.querySelectorAll('button')].find(button => button.textContent.includes(label))

const findNavigationItem = (container, label) =>
  [...container.querySelectorAll('nav > div')].find(item => item.textContent.includes(label))

async function click(button) {
  await act(async () => {
    button.dispatchEvent(new browser.MouseEvent('click', { bubbles: true, cancelable: true }))
  })
}

afterEach(async () => {
  for (const root of roots.splice(0)) await act(async () => root.unmount())
  browser.document.body.replaceChildren()
  browser.localStorage.clear()
})

after(async () => {
  await vite.close()
})

test('Plain Jane preview and selection retain the shared layout without artwork', async () => {
  const container = await renderApp()
  await click(findNavigationItem(container, 'More'))
  await click(findButton(container, 'Settings'))
  await click(findButton(container, 'Themes & Fonts'))

  const previews = [...container.querySelectorAll('.theme-preview')]
  assert.match(previews[0].textContent, /Buzz Buzz/)
  assert.match(previews[1].textContent, /Plain Jane/)
  assert.equal(previews[1].style.getPropertyValue('--preview-pattern'), 'none')
  await click(previews[1])

  const shell = container.querySelector('.app-shell')
  assert.equal(JSON.parse(browser.localStorage.getItem('money-honey-theme-settings')).themeId, 'plain-jane')
  assert.equal(shell.style.getPropertyValue('--theme-page-background-image'), 'none')
  assert.equal(shell.style.getPropertyValue('--theme-card-padding'), '14px')
  assert.equal(shell.style.getPropertyValue('--theme-card-gap'), '10px')
  assert.equal(shell.style.getPropertyValue('--theme-radius'), '14px')
  assert.equal(shell.style.getPropertyValue('--theme-transaction-cleared-bg'), '#E5E7EB')
  assert.equal(shell.style.getPropertyValue('--theme-transaction-uncleared-bg'), '#FFFFFF')
  await click(findNavigationItem(container, 'Bills'))
  assert.equal(browser.document.documentElement.style.getPropertyValue('--app-background-image'), 'none')
  assert.equal(shell.querySelector('.theme-artwork'), null)

  const style = browser.document.createElement('style')
  const css = readFileSync(new URL('./index.css', import.meta.url), 'utf8')
  style.textContent = css
  browser.document.head.append(style)
  try {
    const rules = [...style.sheet.cssRules].filter(rule => rule.selectorText)
    const mutedSelector = css.match(/(\.app-shell\.theme-plain-jane\.theme-customized main :is\(\s*\[style\*='color: rgb\(121, 80, 42\)'\][^{]+)\s*\{\s*color: #646970 !important;/)?.[1]
    assert.ok(mutedSelector)
    for (const labels of [['Money Out', 'Money In'], ['List', 'Calendar']]) {
      const buttons = labels.map(label => findButton(container, label))
      for (const selected of [0, 1, 0]) {
        await click(buttons[selected])
        buttons.forEach((button, index) => {
          assert.equal(button.getAttribute('aria-pressed'), String(index === selected))
          assert.equal(button.matches(mutedSelector.replace(':not(.bills-segmented-option)', '')), true)
          assert.equal(button.matches(mutedSelector), false)
          const colorRule = rules.find(rule => rule.selectorText.includes('.bills-segmented-option[aria-pressed=') && button.matches(rule.selectorText))
          assert.equal(colorRule.style.color, index === selected ? '#FFFFFF' : '#42464D')
        })
      }
    }
  } finally {
    style.remove()
  }
})

test('Desert Darling segmented controls keep selected and unselected text colors at the button and label', async () => {
  const container = await renderApp()
  await click(findNavigationItem(container, 'More'))
  await click(findButton(container, 'Settings'))
  await click(findButton(container, 'Themes & Fonts'))
  await click(findButton(container, 'Desert Darling'))
  await click(findNavigationItem(container, 'Bills'))

  const style = browser.document.createElement('style')
  style.textContent = readFileSync(new URL('./index.css', import.meta.url), 'utf8')
  browser.document.head.append(style)
  try {
    const [selected, unselected] = container.querySelectorAll('.bills-segmented-control')[0].querySelectorAll('button')
    assert.equal(selected.getAttribute('aria-pressed'), 'true')
    assert.equal(unselected.getAttribute('aria-pressed'), 'false')
    assert.match(browser.getComputedStyle(selected).color, /^(#ffffff|rgb\(255, 255, 255\))$/i)
    assert.match(browser.getComputedStyle(selected.querySelector('span')).color, /^(#ffffff|rgb\(255, 255, 255\))$/i)
    assert.match(browser.getComputedStyle(unselected).color, /^(#392d26|rgb\(57, 45, 38\))$/i)
    assert.match(browser.getComputedStyle(unselected.querySelector('span')).color, /^(#392d26|rgb\(57, 45, 38\))$/i)
  } finally {
    style.remove()
  }
})

test('Themes back button returns to Settings without resetting the selected theme', async () => {
  const container = await renderApp()

  const more = findNavigationItem(container, 'More')
  assert.ok(more)
  await click(more)
  const settings = findButton(container, 'Settings')
  assert.ok(settings)
  await click(settings)
  const themes = findButton(container, 'Themes & Fonts')
  assert.ok(themes)
  await click(themes)
  const header = container.querySelector('.themes-page-header')
  assert.ok(header)
  assert.equal(header.querySelector('h1').textContent, 'Themes & Fonts')

  await click(findButton(container, 'Miami Vice'))
  assert.match(browser.document.documentElement.style.getPropertyValue('--app-background-image'), /funky-pop\/shared-background\.png/)
  assert.equal(browser.document.documentElement.style.getPropertyValue('--app-status-background'), '#080B20')
  assert.match(container.querySelector('.app-shell').style.getPropertyValue('--theme-page-background-image'), /funky-pop\/shared-background\.png/)
  assert.equal(JSON.parse(browser.localStorage.getItem('money-honey-theme-settings')).themeId, 'funky-pop')
  assert.equal(browser.document.querySelector('meta[name="theme-color"]').content, '#080B20')
  assert.equal(browser.document.documentElement.style.getPropertyValue('--app-status-scrim'), 'transparent')
  assert.equal(statusBarMeta.content, 'black-translucent')

  const midnight = findButton(container, 'After Hours')
  assert.ok(midnight)
  await click(midnight)
  assert.equal(JSON.parse(browser.localStorage.getItem('money-honey-theme-settings')).themeId, 'midnight')
  assert.equal(browser.document.documentElement.style.getPropertyValue('--app-status-scrim'), 'transparent')
  assert.equal(browser.document.querySelector('meta[name="theme-color"]').content, '#060E1C')
  assert.equal(statusBarMeta.content, 'black-translucent')

  const back = findButton(container, 'Settings')
  assert.ok(back)
  await click(back)

  assert.match(container.textContent, /Themes & Fonts/)
  assert.equal(JSON.parse(browser.localStorage.getItem('money-honey-theme-settings')).themeId, 'midnight')
  assert.equal(browser.document.documentElement.style.getPropertyValue('--app-background'), '#060E1C')
})

test('theme page backgrounds use the optional Home and shared interior artwork', async () => {
  const container = await renderApp()
  const shell = container.querySelector('.app-shell')
  const rootStyle = browser.document.documentElement.style

  assert.match(rootStyle.getPropertyValue('--app-background-image'), /buzz-buzz\/home-background\.png/)
  assert.equal(rootStyle.getPropertyValue('--app-background-size'), 'cover')
  assert.match(shell.querySelector('main').textContent, /Money, Honey 🍯/)
  const buzzSubtitle = shell.querySelector('.home-projected-card').previousElementSibling
  assert.equal(buzzSubtitle.textContent.trim(), 'Your financial snapshot')
  const buzzSubtitleMargin = buzzSubtitle.style.margin

  await click(findNavigationItem(container, 'Bills'))
  assert.match(rootStyle.getPropertyValue('--app-background-image'), /buzz-buzz\/shared-background\.png/)
  assert.match(shell.style.getPropertyValue('--theme-page-background-image'), /buzz-buzz\/shared-background\.png/)

  await click(findNavigationItem(container, 'More'))
  assert.match(rootStyle.getPropertyValue('--app-background-image'), /buzz-buzz\/shared-background\.png/)

  await click(findButton(container, 'Settings'))
  await click(findButton(container, 'Themes & Fonts'))
  await click(findButton(container, 'Miami Vice'))
  assert.match(rootStyle.getPropertyValue('--app-background-image'), /funky-pop\/shared-background\.png/)
  assert.match(shell.style.getPropertyValue('--theme-page-background-image'), /funky-pop\/shared-background\.png/)

  await click(findNavigationItem(container, 'Home'))
  assert.match(rootStyle.getPropertyValue('--app-background-image'), /funky-pop\/home-background\.png/)
  await click(findNavigationItem(container, 'Accounts'))
  assert.match(rootStyle.getPropertyValue('--app-background-image'), /funky-pop\/shared-background\.png/)
  assert.match(shell.style.getPropertyValue('--theme-page-background-image'), /funky-pop\/shared-background\.png/)
  await click(findNavigationItem(container, 'Bills'))
  assert.match(rootStyle.getPropertyValue('--app-background-image'), /funky-pop\/shared-background\.png/)
  await click(findNavigationItem(container, 'More'))
  assert.match(rootStyle.getPropertyValue('--app-background-image'), /funky-pop\/shared-background\.png/)
  await click(findButton(container, 'Settings'))
  await click(findButton(container, 'Themes & Fonts'))
  assert.match(rootStyle.getPropertyValue('--app-background-image'), /funky-pop\/shared-background\.png/)

  await click(findButton(container, 'Pink Sugar'))
  assert.match(rootStyle.getPropertyValue('--app-background-image'), /pink-sugar\/shared-background\.png/)
  assert.equal(rootStyle.getPropertyValue('--app-background-size'), 'cover')
  assert.equal(shell.style.getPropertyValue('--theme-transaction-cleared-bg'), '#F3B9C5')
  assert.equal(shell.style.getPropertyValue('--theme-transaction-uncleared-bg'), '#FCE9ED')
  assert.equal(shell.style.getPropertyValue('--theme-income-text'), '#1D6339')
  await click(findNavigationItem(container, 'Home'))
  assert.match(rootStyle.getPropertyValue('--app-background-image'), /pink-sugar\/home-background\.png/)
  assert.match(shell.style.getPropertyValue('--theme-page-background-image'), /pink-sugar\/home-background\.png/)
  assert.equal(rootStyle.getPropertyValue('--app-background-size'), 'cover')
  assert.equal(shell.querySelector('.pink-sugar-home-artwork'), null)
  const pinkSubtitle = shell.querySelector('.home-projected-card').previousElementSibling
  assert.equal(pinkSubtitle.textContent.trim(), 'Your financial snapshot')
  assert.equal(pinkSubtitle.style.margin, buzzSubtitleMargin)
  const css = readFileSync(new URL('./index.css', import.meta.url), 'utf8')
  assert.match(css, /body::before\s*\{[^}]*position:\s*fixed/s)
  assert.doesNotMatch(css, /body:has\(\.app-shell\.theme-pink-sugar[^}]*::before\s*\{/s)
  assert.doesNotMatch(css, /\.theme-pink-sugar main:has\(> \.home-projected-card\)/)
  for (const page of ['Accounts', 'Bills', 'Debt', 'More']) {
    await click(findNavigationItem(container, page))
    assert.match(rootStyle.getPropertyValue('--app-background-image'), /pink-sugar\/shared-background\.png/)
    assert.equal(rootStyle.getPropertyValue('--app-background-size'), 'cover')
    assert.equal(shell.querySelector('.pink-sugar-home-artwork'), null)
  }

  await click(findButton(container, 'Settings'))
  await click(findButton(container, 'Themes & Fonts'))
  await click(findButton(container, 'After Hours'))
  assert.match(rootStyle.getPropertyValue('--app-background-image'), /midnight\/shared-background\.png/)
  assert.equal(shell.style.getPropertyValue('--theme-transaction-cleared-bg'), '#1D3850')
  assert.equal(shell.style.getPropertyValue('--theme-transaction-uncleared-bg'), '#14263D')
  assert.equal(shell.style.getPropertyValue('--theme-income-text'), '#8DEBC7')
  await click(findNavigationItem(container, 'Home'))
  assert.match(rootStyle.getPropertyValue('--app-background-image'), /midnight\/home-background\.png/)
  assert.equal(rootStyle.getPropertyValue('--app-background-size'), 'cover')
  assert.equal(shell.querySelector('.home-projected-card').previousElementSibling.style.margin, buzzSubtitleMargin)
  assert.doesNotMatch(css, /body:has\(\.app-shell\.theme-midnight[^}]*::before\s*\{/s)
  assert.doesNotMatch(css, /\.theme-midnight main:has\(> \.home-projected-card\)/)
  for (const page of ['Accounts', 'Bills', 'Debt', 'More']) {
    await click(findNavigationItem(container, page))
    assert.match(rootStyle.getPropertyValue('--app-background-image'), /midnight\/shared-background\.png/)
    assert.equal(rootStyle.getPropertyValue('--app-background-size'), 'cover')
  }

  await click(findButton(container, 'Settings'))
  await click(findButton(container, 'Themes & Fonts'))
  await click(findButton(container, 'Unplugged'))
  assert.match(rootStyle.getPropertyValue('--app-background-image'), /forest-cabin\/shared-background\.png/)
  assert.equal(shell.style.getPropertyValue('--theme-income-text'), '#35782C')
  assert.notEqual(shell.style.getPropertyValue('--theme-transaction-cleared-bg'), shell.style.getPropertyValue('--theme-transaction-uncleared-bg'))
  await click(findNavigationItem(container, 'Home'))
  assert.match(rootStyle.getPropertyValue('--app-background-image'), /forest-cabin\/home-background\.png/)
  assert.equal(rootStyle.getPropertyValue('--app-background-size'), 'cover')
  assert.equal(shell.querySelector('.home-projected-card').previousElementSibling.style.margin, buzzSubtitleMargin)
  for (const page of ['Accounts', 'Bills', 'Debt', 'More']) {
    await click(findNavigationItem(container, page))
    assert.match(rootStyle.getPropertyValue('--app-background-image'), /forest-cabin\/shared-background\.png/)
  }
})

test('Buzz Buzz Home decorates only the three requested cards without blocking Debt navigation', async () => {
  const container = await renderApp()
  const shell = container.querySelector('.app-shell')
  const projected = shell.querySelector('.home-projected-card')
  const bills = shell.querySelector('.home-bills-card')
  const debt = shell.querySelector('.home-debt-card')
  assert.ok(shell.classList.contains('theme-honey-classic'))
  assert.match(projected.textContent, /PROJECTED BEFORE NEXT PAYDAY/)
  assert.match(bills.textContent, /Bills Before Payday/)
  assert.match(debt.textContent, /Debt Journey/)
  assert.ok(debt.querySelector('progress'))
  assert.equal(findButton(container, 'Daily Spending').classList.contains('home-debt-card'), false)
  assert.equal([...shell.querySelectorAll('main > section')].find(section => section.textContent.includes('Budget Snapshot')).classList.contains('home-bills-card'), false)

  const css = readFileSync(new URL('./index.css', import.meta.url), 'utf8')
  assert.match(css, /\.theme-honey-classic :is\(\.home-projected-card, \.home-bills-card, \.home-debt-card\)\s*\{[^}]*overflow:\s*hidden/s)
  assert.match(css, /\.theme-honey-classic :is\(\.home-projected-card, \.home-bills-card, \.home-debt-card\)::before\s*\{[^}]*pointer-events:\s*none/s)
  assert.match(css, /\.theme-honey-classic :is\(\.home-projected-card, \.home-debt-card\)::before\s*\{[^}]*honeycomb\.png/s)
  assert.match(css, /\.theme-honey-classic \.home-bills-card::before\s*\{[^}]*bee-heart\.png/s)

  await click(debt)
  assert.equal(container.querySelector('.home-debt-card'), null)
  assert.ok(container.querySelector('nav > .theme-nav-item-active').textContent.includes('Debt'))
})

test('Buzz Buzz settings use theme colors and theme previews show available Home artwork', async () => {
  const container = await renderApp({ onStartStorageUpgrade: () => {} })
  await click(findNavigationItem(container, 'More'))
  await click(findButton(container, 'Settings'))

  const settings = container.querySelector('.settings-page')
  assert.ok(settings.querySelector('.settings-menu-list > button .settings-menu-icon'))
  assert.ok(settings.querySelector('.settings-appearance-icon'))
  assert.ok(settings.querySelector(".settings-appearance-options button[aria-pressed='true']"))
  assert.ok(settings.querySelector('.settings-secure-storage button'))

  await click(findButton(container, 'Themes & Fonts'))
  assert.ok(container.querySelector('.theme-manual-card .theme-manual-icon'))
  const preview = name => [...container.querySelectorAll('.theme-preview')]
    .find(button => button.querySelector('strong').textContent === name)
  assert.match(preview('Buzz Buzz').style.getPropertyValue('--preview-pattern'), /buzz-buzz\/home-background\.png/)
  assert.equal(preview('Buzz Buzz').style.getPropertyValue('--preview-pattern'), 'url("/themes/buzz-buzz/home-background.png")')
  assert.equal(preview('Moody Plum').style.getPropertyValue('--preview-pattern'), 'url("/themes/moody-plum/home-floral.webp")')
  assert.equal(preview('Miami Vice').style.getPropertyValue('--preview-pattern'), 'url("/themes/funky-pop/home-background.png")')
  assert.equal(preview('After Hours').style.getPropertyValue('--preview-pattern'), 'url("/themes/midnight/home-background.png")')
  assert.equal(preview('Pink Sugar').style.getPropertyValue('--preview-pattern'), 'url("/themes/pink-sugar/home-background.png")')
  assert.equal(preview('Unplugged').style.getPropertyValue('--preview-pattern'), 'url("/themes/forest-cabin/home-background.png")')
  assert.equal(preview('Buzz Buzz').style.getPropertyValue('--preview-pattern-size'), 'cover')
  const desertDarling = preview('Desert Darling')
  assert.equal(desertDarling.style.getPropertyValue('--preview-pattern'), 'url("/themes/desert-cactus/home-background.png")')
  assert.equal(desertDarling.style.getPropertyValue('--preview-pattern-size'), 'cover')
  assert.equal(desertDarling.style.getPropertyValue('--preview-background'), '#F4C2B9')
  assert.equal(desertDarling.style.getPropertyValue('--preview-text'), '#241b14')
  const oneMoreChapter = preview('One More Chapter')
  assert.equal(oneMoreChapter.style.getPropertyValue('--preview-pattern'), 'url("/themes/bookstore/home-background.png")')
  assert.equal(oneMoreChapter.style.getPropertyValue('--preview-pattern-size'), 'cover')
  assert.equal(oneMoreChapter.style.getPropertyValue('--preview-background'), '#F9E7D2')
  assert.equal(oneMoreChapter.style.getPropertyValue('--preview-heading-font'), "'Playfair Display', 'Palatino Linotype', Palatino, Georgia, serif")
  assert.match(oneMoreChapter.textContent, /A cozy literary escape with vintage botanical books, delicate wildflowers, warm linen and rich, timeless colors\./)
  assert.deepEqual([...oneMoreChapter.querySelectorAll('.theme-preview-swatch')].map(swatch => swatch.style.background), [
    '#C4868E',
    '#F9E7D2',
    '#493329'
  ])
  const grounded = preview('Grounded')
  assert.equal(grounded.style.getPropertyValue('--preview-pattern'), 'url("/themes/sage-stone/preview-background.png")')
  assert.equal(grounded.style.getPropertyValue('--preview-pattern-size'), 'cover')
  assert.equal(grounded.style.getPropertyValue('--preview-text'), '#fffaf2')
  assert.equal(grounded.lastElementChild.style.opacity, '')
  assert.match(grounded.textContent, /Grounded.*·/)
  assert.equal(grounded.style.getPropertyValue('--preview-heading-font'), "'Playfair Display', 'Palatino Linotype', Palatino, Georgia, serif")
  const afterHoursCss = readFileSync(new URL('./index.css', import.meta.url), 'utf8')
  assert.match(afterHoursCss, /\.app-shell\.theme-midnight \.settings-menu-list > button\s*\{[^}]*color:\s*var\(--theme-text\)/s)
  assert.match(afterHoursCss, /\.app-shell\.theme-midnight :is\(\.bill-list-month-heading, \.theme-month-separator\)\s*\{[^}]*linear-gradient\(110deg, #2C435E 0%, #505D98 100%\)/s)
  assert.match(afterHoursCss, /\.app-shell\.theme-midnight \.bill-list-month-heading :is\(h2, strong\)\s*\{[^}]*color:\s*var\(--theme-text\)/s)
  const presetNames = [...container.querySelectorAll('.theme-preview strong')].map(item => item.textContent)
  assert.ok(presetNames.includes('Grounded'))
  assert.ok(presetNames.includes('Pink Sugar'))
  assert.ok(!presetNames.includes('Pink'))
  assert.ok(!presetNames.includes('Sage'))
  for (const name of ['Buzz Buzz', 'Moody Plum', 'Miami Vice', 'Pink Sugar']) {
    const card = preview(name)
    assert.match(card.style.getPropertyValue('--preview-pattern'), /^url\(/)
    assert.equal(card.querySelectorAll('.theme-preview-swatch').length, 3)
    assert.ok(card.style.getPropertyValue('--preview-text'))
    assert.ok(card.style.getPropertyValue('--preview-heading-font'))
  }

  const css = readFileSync(new URL('./index.css', import.meta.url), 'utf8')
  assert.match(css, /\.theme-honey-classic \.settings-menu-list > button,[^{]+\.theme-manual-card\s*\{\s*background: var\(--theme-card-surface\)/)
  assert.match(css, /\.theme-honey-classic \.settings-appearance-icon,[^{]+\.theme-manual-icon\s*\{\s*background: var\(--theme-accent\)/)
  assert.match(css, /\.theme-honey-classic \.settings-page \.settings-appearance-options button\[aria-pressed='true'\]\s*\{\s*background: var\(--theme-accent\)/)
  assert.match(css, /\.theme-honey-classic \.settings-secure-storage button\s*\{\s*background: var\(--theme-accent\)/)
  assert.match(css, /\.app-shell\.theme-desert-cactus\.theme-customized :is\([\s\S]*?bills-segmented-option\[aria-pressed='true'\][\s\S]*?\) \{\s*border-color: #A64D38 !important;\s*background: #A64D38 !important;\s*color: #FFFFFF !important;/)
  assert.match(css, /\.app-shell\.theme-desert-cactus\.theme-customized :is\([\s\S]*?bills-segmented-option\[aria-pressed='true'\][\s\S]*?\) :is\(span, strong\) \{\s*color: #FFFFFF !important;/)
  assert.match(css, /\.app-shell\.theme-desert-cactus\.theme-customized :is\([\s\S]*?bills-segmented-option\[aria-pressed='false'\][\s\S]*?\) \{\s*border-color: #F6DDCA !important;\s*background: #FFF1E2 !important;\s*color: #392D26 !important;/)
  assert.match(css, /\.app-shell\.theme-desert-cactus\.theme-customized :is\([\s\S]*?bills-segmented-option\[aria-pressed='false'\][\s\S]*?\) :is\(span, strong\) \{\s*color: #392D26 !important;/)
})

test('Material Girl renders its wallpaper, transaction states and moving control highlights', async () => {
  saveAccountData([
    { id: 1, name: 'Checking', type: 'Checking', openingBalance: 1000, isMain: true }
  ], [
    { id: 1, accountId: 1, name: 'Cleared purchase', amount: -25, date: '2026-12-11', cleared: true },
    { id: 2, accountId: 1, name: 'Pending purchase', amount: -15, date: '2026-12-10', cleared: false },
    { id: 3, accountId: 1, name: 'Income', amount: 50, date: '2026-12-09', cleared: false }
  ], browser.localStorage)
  const container = await renderApp()
  container.id = 'root'
  await click(findNavigationItem(container, 'More'))
  await click(findButton(container, 'Settings'))
  await click(findButton(container, 'Themes & Fonts'))
  const preview = findButton(container, 'Material Girl')
  assert.equal(preview.style.getPropertyValue('--preview-pattern'), 'url("/themes/glam/shared-background.png")')
  assert.equal(preview.style.getPropertyValue('--preview-text'), '#2C201C')
  await click(preview)

  const shell = container.querySelector('.app-shell')
  const style = browser.document.createElement('style')
  style.textContent = readFileSync(new URL('./index.css', import.meta.url), 'utf8').replace(/^@import.*$/gm, '')
  browser.document.head.append(style)
  assert.equal(JSON.parse(browser.localStorage.getItem('money-honey-theme-settings')).themeId, 'glam')
  await click(findNavigationItem(container, 'Home'))
  assert.equal(browser.document.documentElement.style.getPropertyValue('--app-background-image'), 'url("/themes/glam/home-background.png")')
  const projected = shell.querySelector('.home-projected-card')
  assert.match(browser.getComputedStyle(projected).backgroundImage.toLowerCase(), /#39241b/)
  assert.equal(browser.getComputedStyle(projected.querySelector('h2')).color.toLowerCase(), '#f8e8d8')
  assert.equal(
    browser.getComputedStyle(projected.querySelector('h2')).fontFamily.replaceAll('"', "'"),
    shell.style.getPropertyValue('--theme-body-font').replaceAll('"', "'")
  )
  assert.equal(browser.getComputedStyle(shell.querySelector('nav > .theme-nav-item-active')).backgroundColor.toLowerCase(), '#c69a4b')

  await click(findNavigationItem(container, 'Accounts'))
  assert.equal(browser.document.documentElement.style.getPropertyValue('--app-background-image'), 'url("/themes/glam/shared-background.png")')
  await click(shell.querySelector('[data-account-id="1"]'))
  const cleared = shell.querySelector('[data-transaction-id="1"]')
  const uncleared = shell.querySelector('[data-transaction-id="2"]')
  assert.equal(browser.getComputedStyle(cleared).backgroundColor.toLowerCase(), '#d4ddc2')
  assert.equal(browser.getComputedStyle(uncleared).backgroundColor.toLowerCase(), '#f8e8d8')
  assert.equal(browser.getComputedStyle(cleared.querySelector('button')).backgroundColor.toLowerCase(), '#47713d')
  assert.equal(browser.getComputedStyle(uncleared.querySelector('button')).backgroundColor, 'transparent')
  assert.equal(browser.getComputedStyle(uncleared.querySelector('.account-transaction-amount')).color.toLowerCase(), '#a52d38')
  assert.equal(browser.getComputedStyle(shell.querySelector('[data-transaction-id="3"] .account-transaction-income')).color.toLowerCase(), '#28623b')

  await click(findNavigationItem(container, 'Bills'))
  for (const label of ['Money flow', 'Bills view']) {
    const buttons = [...shell.querySelector(`[aria-label="${label}"]`).querySelectorAll('button')]
    for (const selected of buttons) {
      await click(selected)
      for (const button of buttons) {
        const active = button === selected
        assert.equal(button.getAttribute('aria-pressed'), String(active))
        assert.equal(browser.getComputedStyle(button).backgroundColor.toLowerCase(), active ? '#795047' : '#e8ceb6')
        assert.equal(browser.getComputedStyle(button.querySelector('span')).color.toLowerCase(), active ? '#f8e8d8' : '#2c201c')
      }
    }
  }
  await click(findNavigationItem(container, 'More'))
  await click(findButton(container, 'Settings'))
  const sizes = [...shell.querySelectorAll('.settings-appearance-options button')]
  for (const selected of sizes) {
    await click(selected)
    for (const button of sizes) {
      const active = button === selected
      assert.equal(button.getAttribute('aria-pressed'), String(active))
      assert.equal(browser.getComputedStyle(button).backgroundColor.toLowerCase(), active ? '#d99aae' : '#e8ceb6')
      assert.equal(browser.getComputedStyle(button).color.toLowerCase(), '#2c201c')
    }
  }
})

test('One More Chapter renders its approved wallpaper and warm theme colors', async () => {
  saveAccountData([
    { id: 1, name: 'Checking', type: 'Checking', openingBalance: 1000, isMain: true }
  ], [
    { id: 1, accountId: 1, name: 'Cleared purchase', amount: -25, date: '2026-12-11', cleared: true },
    { id: 2, accountId: 1, name: 'Pending purchase', amount: -15, date: '2026-12-10', cleared: false }
  ], browser.localStorage)
  const container = await renderApp()
  container.id = 'root'
  await click(findNavigationItem(container, 'More'))
  await click(findButton(container, 'Settings'))
  await click(findButton(container, 'Themes & Fonts'))
  await click(findButton(container, 'One More Chapter'))

  const shell = container.querySelector('.app-shell')
  assert.ok(shell.classList.contains('theme-bookstore'))
  assert.equal(JSON.parse(browser.localStorage.getItem('money-honey-theme-settings')).themeId, 'bookstore')
  assert.equal(shell.style.getPropertyValue('--theme-accent'), '#C4868E')
  assert.equal(shell.style.getPropertyValue('--theme-text'), '#493329')
  assert.equal(shell.style.getPropertyValue('--theme-card-surface'), 'linear-gradient(145deg, #F9E7D2 0%, #EED7C3 100%)')
  assert.equal(browser.document.documentElement.style.getPropertyValue('--app-background-image'), 'url("/themes/bookstore/shared-background.png")')

  const style = browser.document.createElement('style')
  style.textContent = readFileSync(new URL('./index.css', import.meta.url), 'utf8').replace(/^@import.*$/gm, '')
  browser.document.head.append(style)

  await click(findNavigationItem(container, 'Home'))
  assert.equal(browser.document.documentElement.style.getPropertyValue('--app-background-image'), 'url("/themes/bookstore/home-background.png")')
  const projected = shell.querySelector('.home-projected-card')
  const projectedCss = browser.getComputedStyle(projected)
  assert.match(projectedCss.backgroundImage.toLowerCase(), /#702d3b/)
  assert.equal(browser.getComputedStyle(projected.querySelector('h2')).color.toLowerCase(), '#f9e7d2')
  assert.equal(browser.getComputedStyle(projected.querySelector('p')).color.toLowerCase(), '#f9e7d2')
  const homeCard = shell.querySelector('.home-bills-card')
  assert.match(browser.getComputedStyle(homeCard).backgroundImage.toLowerCase(), /#f9e7d2/)
  assert.equal(browser.getComputedStyle(homeCard).borderTopColor.toLowerCase(), '#cfb59d')

  const plus = shell.querySelector('.home-fab .theme-floating-add')
  assert.equal(browser.getComputedStyle(plus).backgroundColor.toLowerCase(), '#c4868e')
  assert.equal(browser.getComputedStyle(plus).color.toLowerCase(), '#493329')
  const nav = shell.querySelector('nav')
  assert.equal(browser.getComputedStyle(nav).backgroundColor.toLowerCase(), '#702d3b')
  const activeNav = nav.querySelector('.theme-nav-item-active')
  assert.equal(browser.getComputedStyle(activeNav).backgroundColor.toLowerCase(), '#626b45')
  assert.equal(browser.getComputedStyle(activeNav).color.toLowerCase(), '#f9e7d2')

  for (const page of ['Accounts', 'Bills', 'Budgets', 'Debt', 'More']) {
    await click(findNavigationItem(container, page))
    assert.equal(browser.document.documentElement.style.getPropertyValue('--app-background-image'), 'url("/themes/bookstore/shared-background.png")')
    if (page === 'Accounts') {
      await click(shell.querySelector('[data-account-id="1"]'))
      const clearedRow = shell.querySelector('[data-transaction-id="1"]')
      const unclearedRow = shell.querySelector('[data-transaction-id="2"]')
      const clearedIndicator = clearedRow.querySelector('button[aria-pressed="true"]')
      const unclearedIndicator = unclearedRow.querySelector('button[aria-pressed="false"]')
      assert.equal(browser.getComputedStyle(clearedRow).backgroundColor.toLowerCase(), '#d4ddc2')
      assert.equal(browser.getComputedStyle(unclearedRow).backgroundColor.toLowerCase(), '#f9e7d2')
      assert.equal(clearedIndicator.textContent.trim(), '✓')
      assert.equal(browser.getComputedStyle(clearedIndicator).backgroundColor.toLowerCase(), '#47713d')
      assert.equal(browser.getComputedStyle(clearedIndicator).color.toLowerCase(), '#ffffff')
      assert.equal(browser.getComputedStyle(clearedIndicator).borderRadius, '50%')
      assert.equal(unclearedIndicator.textContent.trim(), '○')
      assert.equal(browser.getComputedStyle(unclearedIndicator).backgroundColor, 'transparent')
      assert.equal(browser.getComputedStyle(unclearedIndicator).color.toLowerCase(), '#9b948b')
      assert.equal(browser.getComputedStyle(unclearedIndicator).borderRadius, '50%')
    }
    if (page === 'Bills') {
      const [selected, unselected] = shell.querySelector('.bills-segmented-control').querySelectorAll('button')
      assert.equal(browser.getComputedStyle(selected).backgroundColor.toLowerCase(), '#702d3b')
      assert.equal(browser.getComputedStyle(selected).color.toLowerCase(), '#f9e7d2')
      assert.equal(browser.getComputedStyle(selected.querySelector('span')).color.toLowerCase(), '#f9e7d2')
      assert.equal(browser.getComputedStyle(unselected).backgroundColor.toLowerCase(), '#eed7c3')
      assert.equal(browser.getComputedStyle(unselected).color.toLowerCase(), '#79543b')
      assert.equal(browser.getComputedStyle(unselected.querySelector('span')).color.toLowerCase(), '#79543b')
    }
  }
  await click(findButton(container, 'Settings'))
  const settingsCard = shell.querySelector('.settings-menu-list > button')
  assert.match(browser.getComputedStyle(settingsCard).backgroundImage.toLowerCase(), /#f9e7d2/)
  assert.equal(browser.getComputedStyle(settingsCard).borderColor.toLowerCase(), '#cfb59d')
  assert.equal(browser.getComputedStyle(settingsCard.querySelector('.settings-menu-icon')).backgroundColor.toLowerCase(), '#c4868e')
  assert.equal(browser.getComputedStyle(settingsCard.querySelector('.settings-menu-chevron')).backgroundColor, 'transparent')

  const sizeButtons = [...shell.querySelectorAll('.settings-appearance-options button')]
  for (const size of ['small', 'medium', 'large']) {
    const selected = sizeButtons.find(button => button.textContent.trim().toLowerCase() === size)
    await click(selected)
    assert.equal(selected.getAttribute('aria-pressed'), 'true')
    assert.deepEqual(sizeButtons.filter(button => button !== selected).map(button => button.getAttribute('aria-pressed')), ['false', 'false'])
    assert.equal(browser.getComputedStyle(selected).backgroundColor.toLowerCase(), '#c4868e')
    assert.equal(browser.getComputedStyle(selected).color.toLowerCase(), '#493329')
    for (const unselected of sizeButtons.filter(button => button !== selected)) {
      assert.equal(browser.getComputedStyle(unselected).backgroundColor.toLowerCase(), '#eed7c3')
      assert.equal(browser.getComputedStyle(unselected).color.toLowerCase(), '#79543b')
    }
  }
})

test('One More Chapter renders Appearance Size and cleared transaction state colors', async () => {
  saveAccountData([
    { id: 1, name: 'Checking', type: 'Checking', openingBalance: 1000, isMain: true }
  ], [
    { id: 1, accountId: 1, name: 'Cleared purchase', amount: -25, date: '2026-12-11', cleared: true },
    { id: 2, accountId: 1, name: 'Pending purchase', amount: -15, date: '2026-12-10', cleared: false }
  ], browser.localStorage)
  const container = await renderApp()
  container.id = 'root'
  await click(findNavigationItem(container, 'More'))
  await click(findButton(container, 'Settings'))
  await click(findButton(container, 'Themes & Fonts'))
  await click(findButton(container, 'One More Chapter'))

  const shell = container.querySelector('.app-shell')
  const style = browser.document.createElement('style')
  style.textContent = readFileSync(new URL('./index.css', import.meta.url), 'utf8').replace(/^@import.*$/gm, '')
  browser.document.head.append(style)

  await click(findNavigationItem(container, 'Accounts'))
  await click(shell.querySelector('[data-account-id="1"]'))
  const clearedRow = shell.querySelector('[data-transaction-id="1"]')
  const unclearedRow = shell.querySelector('[data-transaction-id="2"]')
  const clearedIndicator = clearedRow.querySelector('button[aria-pressed="true"]')
  const unclearedIndicator = unclearedRow.querySelector('button[aria-pressed="false"]')
  assert.equal(browser.getComputedStyle(clearedRow).backgroundColor.toLowerCase(), '#d4ddc2')
  assert.equal(browser.getComputedStyle(unclearedRow).backgroundColor.toLowerCase(), '#f9e7d2')
  assert.equal(browser.getComputedStyle(clearedIndicator).backgroundColor.toLowerCase(), '#47713d')
  assert.equal(browser.getComputedStyle(clearedIndicator).color.toLowerCase(), '#ffffff')
  assert.equal(browser.getComputedStyle(clearedIndicator).borderRadius, '50%')
  assert.equal(browser.getComputedStyle(unclearedIndicator).backgroundColor, 'transparent')
  assert.equal(browser.getComputedStyle(unclearedIndicator).borderRadius, '50%')

  await click(findNavigationItem(container, 'More'))
  await click(findButton(container, 'Settings'))
  const settingsCard = shell.querySelector('.settings-menu-list > button')
  assert.equal(browser.getComputedStyle(settingsCard).borderColor.toLowerCase(), '#cfb59d')
  const sizeButtons = [...shell.querySelectorAll('.settings-appearance-options button')]
  for (const size of ['small', 'medium', 'large']) {
    const selected = sizeButtons.find(button => button.textContent.trim().toLowerCase() === size)
    await click(selected)
    assert.equal(selected.getAttribute('aria-pressed'), 'true')
    assert.deepEqual(sizeButtons.filter(button => button !== selected).map(button => button.getAttribute('aria-pressed')), ['false', 'false'])
    assert.equal(browser.getComputedStyle(selected).backgroundColor.toLowerCase(), '#c4868e')
    assert.equal(browser.getComputedStyle(selected).color.toLowerCase(), '#493329')
    for (const unselected of sizeButtons.filter(button => button !== selected)) {
      assert.equal(browser.getComputedStyle(unselected).backgroundColor.toLowerCase(), '#eed7c3')
      assert.equal(browser.getComputedStyle(unselected).color.toLowerCase(), '#79543b')
    }
  }
})

test('navigation stays outside the shared page scroller and changing pages resets its scroll position', async () => {
  const container = await renderApp()
  container.id = 'root'
  const shell = container.querySelector('.app-shell')
  const scroll = shell.querySelector('.app-scroll')
  const nav = shell.querySelector('nav')
  assert.ok(scroll.contains(shell.querySelector('main')))
  assert.ok(!scroll.contains(nav))
  assert.equal(nav.parentElement.className, 'app-navigation-dock')
  scroll.scrollTop = 500
  await click(findNavigationItem(container, 'Bills'))
  assert.equal(scroll.scrollTop, 0)
  assert.ok(scroll.contains(shell.querySelector('main')))
  assert.equal(shell.querySelector('nav'), nav)
})

test('Settings no longer offers the Debt Integrity Audit or changes existing financial records', async () => {
  const schedule = createPaymentPlan([
    { dueDate: '2099-01-01', amount: 25, paid: true },
    { dueDate: '2099-02-01', amount: 25, paid: false }
  ])
  saveDebts([
    { id: 1, name: 'Loan', type: 'Other', startingBalance: 50, currentBalance: 40, paymentHistory: [
      { id: 'p1', transactionId: 10, date: '2026-01-01', total: 25, principal: 25, installmentNumber: 1 }
    ], paymentSchedule: schedule, statementDetails: { totalRepayment: 60 }, billId: 7 },
    { id: 2, name: 'Other loan', type: 'Other', startingBalance: 100, currentBalance: 100, paymentHistory: [] }
  ], browser.localStorage)
  saveBillData({ bills: [{ id: 7, name: 'Loan', debtId: 1, amount: 25, dueDate: '2099-01-01', frequency: 'debt-installments', paymentHistory: [] }] }, browser.localStorage)
  saveAccountData([{ id: 1, name: 'Checking', type: 'Checking', openingBalance: 100, isMain: true }], [
    { id: 10, accountId: 1, name: 'Loan', date: '2026-01-01', amount: -25, linkedDebtId: 2, linkedDebtPaymentId: 'p1', category: 'Debt Payments' }
  ], browser.localStorage)
  const keys = ['money-honey-debts', 'money-honey-bills', 'money-honey-account-data']
  const before = keys.map(key => browser.localStorage.getItem(key))
  const container = await renderApp()
  await click(findNavigationItem(container, 'More'))
  await click(findButton(container, 'Settings'))
  assert.equal(findButton(container, 'Debt Integrity Audit'), undefined)
  assert.match(container.textContent, /Themes & Fonts/)
  assert.match(container.textContent, /Backup & Transfer/)
  assert.deepEqual(keys.map(key => browser.localStorage.getItem(key)), before)
})

test('invalid saved debt is flagged with its original record and no storage changes', async () => {
  const invalid = JSON.stringify({ version: 1, debts: [{
    id: 8, name: 'Needs review', startingBalance: 50, currentBalance: 25, paymentHistory: [],
    paymentSchedule: { kind: 'payment-plan', frequency: 'explicit', totalInstallments: 2,
      completedInstallments: 0, remainingTotal: 25, installments: [
        { dueDate: '2027-01-01', scheduledDate: '2027-01-01', amount: 25, paid: false, installmentNumber: 1 }
      ] }
  }] })
  browser.localStorage.setItem('money-honey-debts', invalid)
  const before = [...Array(browser.localStorage.length)].map((_, i) => {
    const key = browser.localStorage.key(i)
    return [key, browser.localStorage.getItem(key)]
  })

  const container = await renderApp()
  assert.match(container.textContent, /Debt data needs review/)
  assert.match(container.textContent, /Needs review/)
  assert.match(container.textContent, /Payment plan totals must match/)
  assert.match(container.textContent, /2027-01-01/)
  await click(findButton(container, 'Check again'))
  assert.equal(browser.localStorage.getItem('money-honey-debts'), invalid)
  assert.deepEqual([...Array(browser.localStorage.length)].map((_, i) => {
    const key = browser.localStorage.key(i)
    return [key, browser.localStorage.getItem(key)]
  }), before)
})

test('duplicate debt IDs are flagged rather than allowing debts to share payment links', async () => {
  const raw = JSON.stringify({ version: 1, debts: [
    { id: 8, name: 'First', startingBalance: 50, currentBalance: 50, paymentHistory: [] },
    { id: 8, name: 'Second', startingBalance: 70, currentBalance: 70, paymentHistory: [] }
  ] })
  browser.localStorage.setItem('money-honey-debts', raw)
  const container = await renderApp()
  assert.match(container.textContent, /duplicate IDs/)
  assert.match(container.textContent, /First/)
  assert.match(container.textContent, /Second/)
  assert.equal(browser.localStorage.getItem('money-honey-debts'), raw)
})

for (const [key, raw, label] of [
  ['money-honey-account-data', JSON.stringify({ version: 1, accounts: [{ id: 1 }, { id: 1 }], transactions: [] }), 'Account'],
  ['money-honey-bills', JSON.stringify({ version: 1, bills: [], incomes: { invalid: true } }), 'Bill and income'],
  ['money-honey-pay-schedule', JSON.stringify({ version: 1, schedule: { frequency: 'weekly', nextPayday: '2026-02-30' } }), 'Pay schedule']
]) {
  test(`invalid ${label.toLowerCase()} data is shown for review without changing storage`, async () => {
    browser.localStorage.setItem(key, raw)
    const container = await renderApp()
    assert.match(container.textContent, new RegExp(`${label} data needs review`))
    assert.match(container.textContent, /No records were changed or discarded/)
    await click(findButton(container, 'Check again'))
    assert.equal(browser.localStorage.getItem(key), raw)
    assert.equal(browser.localStorage.length, 1)
  })
}

test('opening and reopening Debt does not synchronize or claim a matching bill', async () => {
  saveDebts([{ id: 1, name: 'Provider', type: 'Other', startingBalance: 100, currentBalance: 100,
    minimumPayment: 25, nextPaymentDue: '2027-01-01', paymentHistory: [] }], browser.localStorage)
  saveBillData({ bills: [{ id: 7, name: 'Provider', amount: 25, dueDate: '2027-01-01',
    frequency: 'monthly', paymentHistory: [] }] }, browser.localStorage)
  const keys = ['money-honey-debts', 'money-honey-bills']
  const before = keys.map(key => browser.localStorage.getItem(key))
  const container = await renderApp()
  await click(findNavigationItem(container, 'Debt'))
  await click(findNavigationItem(container, 'Home'))
  await click(findNavigationItem(container, 'Debt'))
  assert.deepEqual(keys.map(key => browser.localStorage.getItem(key)), before)
})
