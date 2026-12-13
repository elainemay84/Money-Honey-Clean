import assert from 'node:assert/strict'
import test from 'node:test'
import {
  CUSTOM_THEME_STORAGE_KEY,
  THEME_STORAGE_KEY,
  THEME_PRESETS,
  getDefaultThemeSettings,
  getIncomeTextColor,
  getNavigationColors,
  getThemeBackground,
  getThemeBackgroundPattern,
  getThemeStyle,
  loadCustomThemes,
  loadThemeSettings,
  previewTextColor,
  saveCustomThemes,
  saveThemeSettings
} from './themeData.js'
import { MASTER_LAYOUT } from './layoutData.js'

test('Plain Jane follows Buzz Buzz with a neutral, artwork-free palette', () => {
  const theme = THEME_PRESETS[1]
  const style = getThemeStyle(theme.id)
  assert.equal(theme.id, 'plain-jane')
  assert.equal(theme.name, 'Plain Jane')
  assert.equal(theme.description, 'Simple, clean and distraction-free. Just your finances, without the extras.')
  assert.deepEqual(theme.colors, { background: '#F3F4F6', card: '#FFFFFF', accent: '#42464D', text: '#24272C' })
  assert.equal(theme.headingFont, 'modernSans')
  assert.equal(theme.bodyFont, 'modernSans')
  assert.equal(style.cardBackground, '#FFFFFF')
  assert.equal(style.border, '#D2D5DA')
  assert.equal(style.dividerColor, '#D2D5DA')
  assert.equal(style.secondaryText, '#646970')
  assert.equal(style.buttonForeground, '#FFFFFF')
  assert.equal(style.clearedTransactionBackground, '#E5E7EB')
  assert.equal(style.unclearedTransactionBackground, '#FFFFFF')
  assert.equal(style.transactionIncomeText, '#1D6339')
  assert.equal(style.nav, '#FFFFFF')
  for (const page of ['Home', 'Bills', 'Settings']) {
    assert.equal(getThemeBackgroundPattern(style, page), 'none')
  }
})

test('focused themes use their coordinated navigation colors', () => {
  const coastal = getThemeStyle('coastal-clean')
  assert.equal(coastal.nav, '#D6F0F0')
  assert.equal(coastal.navActive, '#144F5D')
  assert.equal(coastal.navInactive, '#436F79')
  assert.equal(getThemeStyle('forest-cabin').nav, '#79502E')
  assert.equal(getThemeStyle('forest-cabin').navActive, '#DDA34F')
  assert.equal(getThemeStyle('forest-cabin').navInactive, '#F2E4C8')
  assert.equal(getThemeStyle('pink-sugar').nav, '#FCE9ED')
  assert.equal(getThemeStyle('pink-sugar').navActive, '#851C3C')
  assert.equal(getThemeStyle('pink-sugar').navInactive, '#851C3C')
  assert.equal(getThemeStyle('funky-pop').nav, 'linear-gradient(145deg, #160D29 0%, #080B20 100%)')
  assert.equal(getThemeStyle('funky-pop').navActive, '#FF1493')
  assert.equal(getThemeStyle('funky-pop').navInactive, '#D7BFD9')
})

test('Pink Sugar uses the approved palette and page-specific artwork', () => {
  const pinkSugar = THEME_PRESETS.find(theme => theme.id === 'pink-sugar')
  const style = getThemeStyle('pink-sugar')
  assert.deepEqual(pinkSugar.colors, {
    background: '#FCE9ED',
    card: '#F8CDD5',
    accent: '#C77586',
    text: '#851C3C'
  })
  assert.equal(pinkSugar.headingFont, 'pacifico')
  assert.equal(pinkSugar.bodyFont, 'poppins')
  assert.match(style.cardBackground, /#FCE9ED.*#F8CDD5/)
  assert.equal(style.clearedTransactionBackground, '#F3B9C5')
  assert.equal(style.unclearedTransactionBackground, '#FCE9ED')
  assert.equal(style.transactionIncomeText, '#1D6339')
  assert.match(getThemeBackgroundPattern(style, 'Home'), /pink-sugar\/home-background\.png/)
  for (const page of ['Accounts', 'Transactions', 'Bills', 'Budgets', 'Debt', 'Payoff Planner', 'Reports', 'More', 'Settings', 'Themes & Fonts']) {
    assert.match(getThemeBackgroundPattern(style, page), /pink-sugar\/shared-background\.png/)
  }
  assert.equal(style.patternSize, 'cover')
  assert.equal(getThemeStyle('funky-pop').navActive, '#FF1493')
})

test('Miami Vice uses the neon palette and separate full-screen tropical backgrounds', () => {
  const miamiVice = THEME_PRESETS.find(theme => theme.id === 'funky-pop')
  const funkyPop = getThemeStyle('funky-pop')
  assert.equal(miamiVice.name, 'Miami Vice')
  assert.equal(miamiVice.description, '80s neon glamour, electric turquoise, and tropical sunsets.')
  assert.deepEqual(miamiVice.colors, {
    background: '#080B20',
    card: '#21112E',
    accent: '#FF1493',
    text: '#FFF5FF'
  })
  assert.equal(miamiVice.headingFont, 'pacifico')
  assert.equal(miamiVice.bodyFont, 'outfit')
  assert.match(funkyPop.homePattern, /funky-pop\/home-background\.png/)
  assert.match(funkyPop.interiorPattern, /funky-pop\/shared-background\.png/)
  assert.equal(getThemeBackgroundPattern(funkyPop, 'Home'), funkyPop.homePattern)
  for (const page of ['Accounts', 'Transactions', 'Bills', 'Budgets', 'Debt', 'Payoff Planner', 'Reports', 'More', 'Settings', 'Themes & Fonts']) {
    assert.equal(getThemeBackgroundPattern(funkyPop, page), funkyPop.interiorPattern)
  }
  assert.equal(funkyPop.pattern, funkyPop.interiorPattern)
  assert.equal(funkyPop.patternSize, 'cover')
})

test('After Hours uses the approved palette and page-specific wallpaper', () => {
  const theme = THEME_PRESETS.find(item => item.id === 'midnight')
  const style = getThemeStyle('midnight')
  assert.equal(theme.name, 'After Hours')
  assert.equal(theme.description, 'Dreamy midnight skies, golden fairy lights and cozy blue evenings.')
  assert.deepEqual(theme.colors, { background: '#060E1C', card: '#14263D', accent: '#A5B5F5', text: '#F2F5FC' })
  assert.equal(theme.headingFont, 'dancingScript')
  assert.equal(theme.bodyFont, 'dmSans')
  assert.match(style.cardBackground, /#2C435E.*#14263D.*#060E1C/)
  assert.match(getThemeBackgroundPattern(style, 'Home'), /midnight\/home-background\.png/)
  for (const page of ['Accounts', 'Transactions', 'Bills', 'Budgets', 'Debt', 'Payoff Planner', 'Reports', 'More', 'Settings', 'Themes & Fonts']) {
    assert.match(getThemeBackgroundPattern(style, page), /midnight\/shared-background\.png/)
  }
  assert.equal(style.patternSize, 'cover')
  assert.notEqual(style.clearedTransactionBackground, style.unclearedTransactionBackground)
})

test('Unplugged uses the woodland palette and page-specific wallpapers', () => {
  const theme = THEME_PRESETS.find(item => item.id === 'forest-cabin')
  const style = getThemeStyle(theme.id)
  assert.equal(theme.name, 'Unplugged')
  assert.equal(theme.description, 'Escape to the woods with glowing cabin lights, towering evergreens, rustic walnut and warm parchment tones.')
  assert.deepEqual(theme.colors, { background: '#182619', card: '#F2E4C8', accent: '#DDA34F', text: '#292319' })
  assert.match(style.cardBackground, /#F2E4C8.*#D9C5A0/)
  assert.match(getThemeBackgroundPattern(style, 'Home'), /forest-cabin\/home-background\.png/)
  for (const page of ['Accounts', 'Transactions', 'Bills', 'Calendar', 'Budgets', 'Debt', 'Reports', 'Settings', 'Themes & Fonts']) {
    assert.match(getThemeBackgroundPattern(style, page), /forest-cabin\/shared-background\.png/)
  }
  assert.equal(style.patternSize, 'cover')
  assert.notEqual(style.clearedTransactionBackground, style.unclearedTransactionBackground)
})

test('Unplugged income and warning text remain readable on their surfaces', () => {
  const luminance = hex => hex.slice(1).match(/../g).map(channel => {
    const value = Number.parseInt(channel, 16) / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  }).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0)
  const style = getThemeStyle('forest-cabin')
  for (const [foreground, background] of [
    [style.transactionIncomeText, style.clearedTransactionBackground],
    [style.transactionIncomeText, style.unclearedTransactionBackground],
    [style.warningText, '#D9C5A0']
  ]) {
    const values = [luminance(foreground), luminance(background)]
    const ratio = (Math.max(...values) + 0.05) / (Math.min(...values) + 0.05)
    assert.ok(ratio >= 4.5, `${foreground} on ${background}: ${ratio.toFixed(2)}:1`)
  }
})

test('only the original Pink and Sage presets are removed', () => {
  const presetIds = THEME_PRESETS.map(theme => theme.id)
  assert.equal(presetIds.includes('pink'), false)
  assert.equal(presetIds.includes('sage'), false)
  assert.equal(presetIds.includes('pink-sugar'), true)
  assert.equal(presetIds.includes('sage-stone'), true)
})

test('navigation colors maintain contrast against light and dark theme nav backgrounds', () => {
  const light = getNavigationColors('#FFF3DF', '#B87522')
  const dark = getNavigationColors('#3E2140', '#D84F8B')
  assert.equal(light.inactive, '#241b14')
  assert.equal(dark.inactive, '#fffaf2')
  assert.equal(light.active, '#241b14')
  assert.equal(dark.active, '#fffaf2')
})

test('black or white action text meets 4.5:1 contrast on every theme accent and custom mid-gray', () => {
  const luminance = hex => hex.slice(1).match(/../g).map(channel => {
    const value = Number.parseInt(channel, 16) / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  }).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0)
  for (const background of [...THEME_PRESETS.map(theme => theme.colors.accent), '#777777', '#000000', '#FFFFFF']) {
    const foreground = previewTextColor(background, '#000000', '#FFFFFF')
    const values = [luminance(background), luminance(foreground)]
    const contrast = (Math.max(...values) + 0.05) / (Math.min(...values) + 0.05)
    assert.ok(contrast >= 4.5, `${foreground} on ${background}: ${contrast.toFixed(2)}:1`)
  }
})

test('income green meets 4.5:1 contrast on theme cards and their uncleared tint, including custom colors', () => {
  const channels = hex => hex.slice(1).match(/../g).map(channel => Number.parseInt(channel, 16) / 255)
  const luminance = values => values.map(value =>
    value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  ).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0)
  const colors = [
    ...THEME_PRESETS.map(theme => theme.colors),
    ...['#000000', '#FFFFFF', '#777777', '#B24B99', '#448844'].map(card => ({ card, accent: '#825BA5' }))
  ]
  for (const { card, accent } of colors) {
    for (const pending of [false, true]) {
      const foreground = getIncomeTextColor(card, pending ? accent : card)
      const rgb = channels(foreground)
      assert.ok(rgb[1] > rgb[0] && rgb[1] > rgb[2], `${foreground} must remain green`)
      const background = channels(card).map((value, index) =>
        pending ? value * 0.92 + channels(accent)[index] * 0.08 : value)
      const values = [luminance(background), luminance(rgb)]
      const contrast = (Math.max(...values) + 0.05) / (Math.min(...values) + 0.05)
      assert.ok(contrast >= 4.5, `${foreground} on ${card}, pending=${pending}: ${contrast.toFixed(2)}:1`)
    }
  }
})

test('legacy shorthand custom theme colors still produce a green income color', () => {
  assert.equal(getIncomeTextColor('#fff'), getIncomeTextColor('#ffffff'))
  assert.equal(getIncomeTextColor('#111', '#b75'), getIncomeTextColor('#111111', '#bb7755'))
})

function withStorage(values = {}) {
  const original = globalThis.localStorage
  const data = new Map(Object.entries(values))
  globalThis.localStorage = {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, String(value))
  }
  return () => { globalThis.localStorage = original }
}

test('theme settings default to Buzz Buzz and preserve its established theme ID', () => {
  const restore = withStorage()
  const defaults = getDefaultThemeSettings()
  assert.equal(loadThemeSettings().themeId, 'honey-classic')
  assert.equal(THEME_PRESETS[0].id, 'honey-classic')
  assert.equal(THEME_PRESETS[0].name, 'Buzz Buzz')
  const saved = saveThemeSettings({
    ...defaults,
    themeId: 'midnight',
    headingFont: 'retro',
    bodyFont: 'elegant',
    colors: { ...defaults.colors, accent: '#123456' }
  })
  assert.equal(saved.themeId, 'midnight')
  assert.equal(loadThemeSettings().headingFont, 'retro')
  assert.equal(loadThemeSettings().colors.accent, '#123456')
  assert.equal(JSON.parse(globalThis.localStorage.getItem(THEME_STORAGE_KEY)).bodyFont, 'elegant')
  restore()
})

test('Buzz Buzz uses its approved palette and optional page backgrounds', () => {
  const buzzBuzz = THEME_PRESETS.find(theme => theme.id === 'honey-classic')
  const style = getThemeStyle('honey-classic')
  assert.deepEqual(buzzBuzz.colors, {
    background: '#FFF1D6',
    card: '#F6DDAE',
    accent: '#D99516',
    text: '#482609'
  })
  assert.equal(buzzBuzz.headingFont, 'breeSerif')
  assert.equal(buzzBuzz.bodyFont, 'nunito')
  assert.equal(style.cardBackground, 'linear-gradient(145deg, #FFF5E3 0%, #F9E1B7 100%)')
  assert.equal(style.cardBorder, '#C99448')
  assert.equal(style.border, '#C99448')
  assert.equal(style.dividerColor, '#D8B77E')
  assert.equal(style.clearedTransactionBackground, '#F3D9A5')
  assert.equal(style.unclearedTransactionBackground, '#FFF0D6')
  assert.equal(style.transactionIncomeText, '#467044')
  assert.equal(style.warningText, '#A33D2E')
  assert.equal(style.transactionPendingText, '#946014')
  assert.equal(style.buttonForeground, '#482609')
  assert.equal(style.statusText, '#482609')
  assert.equal(style.statusBar, '#FFF1D6')
  assert.equal(style.nav, '#593009')
  assert.equal(style.navInactive, '#FFF0CD')
  assert.equal(style.navActive, '#C88A20')
  assert.equal(style.separatorText, '#B87312')
  assert.equal(getThemeBackgroundPattern(style, 'Home'), style.homePattern)
  assert.equal(getThemeBackgroundPattern(style, 'Bills'), style.interiorPattern)
  assert.equal(getThemeBackgroundPattern(getThemeStyle('moody-plum'), 'Home'), getThemeStyle('moody-plum').pattern)
  assert.equal(getThemeBackgroundPattern(getThemeStyle('moody-plum'), 'Bills'), getThemeStyle('moody-plum').pattern)
})

test('invalid saved themes and fonts fall back safely', () => {
  const restore = withStorage({
    [THEME_STORAGE_KEY]: JSON.stringify({ themeId: 'unknown', headingFont: 'unknown', bodyFont: 'unknown' })
  })
  const settings = loadThemeSettings()
  assert.equal(settings.themeId, 'honey-classic')
  assert.equal(settings.headingFont, 'breeSerif')
  assert.equal(settings.bodyFont, 'nunito')
  restore()
})

test('legacy app font migrates to body font without replacing an explicit body font', () => {
  const restore = withStorage({
    [THEME_STORAGE_KEY]: JSON.stringify({
      themeId: 'honey-classic',
      headingFont: 'greatVibes',
      appFont: 'pacifico'
    })
  })
  assert.equal(loadThemeSettings().bodyFont, 'pacifico')
  restore()

  const restoreExplicit = withStorage({
    [THEME_STORAGE_KEY]: JSON.stringify({
      themeId: 'honey-classic',
      headingFont: 'greatVibes',
      appFont: 'pacifico',
      bodyFont: 'nunito'
    })
  })
  assert.equal(loadThemeSettings().bodyFont, 'nunito')
  restoreExplicit()
})

test('theme preview text chooses readable colors for light, dark, and invalid backgrounds', () => {
  assert.equal(previewTextColor('#FFF8ED'), '#241b14')
  assert.equal(previewTextColor('#211B2B'), '#fffaf2')
  assert.equal(previewTextColor('not-a-color'), '#241b14')
})

test('Moody Plum uses the dark plum palette while After Hours keeps its distinct styling', () => {
  const moodyPlum = THEME_PRESETS.find(theme => theme.id === 'moody-plum')
  const midnight = THEME_PRESETS.find(theme => theme.id === 'midnight')
  assert.deepEqual(moodyPlum.colors, {
    background: '#200D19',
    card: '#381424',
    accent: '#813653',
    text: '#F5E9E5'
  })
  assert.equal(moodyPlum.headingFont, 'cormorantGaramond')
  assert.equal(moodyPlum.bodyFont, 'workSans')
  assert.equal(getThemeStyle('moody-plum').statusBar, '#200D19')
  assert.equal(getThemeStyle('moody-plum').navActive, '#D3AD76')
  assert.match(getThemeStyle('moody-plum').pattern, /damask-texture\.webp/)
  assert.equal(getThemeStyle('moody-plum').clearedTransactionBackground, '#301522')
  assert.equal(getThemeStyle('moody-plum').unclearedTransactionBackground, '#57213E')
  assert.equal(getThemeStyle('moody-plum').transactionIncomeText, '#A7D5AA')
  assert.equal(getThemeStyle('moody-plum').transactionPendingText, '#F2CF7D')
  assert.equal(getThemeStyle('moody-plum').secondaryText, '#CBB2C0')
  assert.equal(getThemeStyle('moody-plum').warningText, '#FF9B92')
  assert.equal(getThemeStyle('moody-plum').cardBackground, 'linear-gradient(145deg, #57213E 0%, #381424 55%, #28101F 100%)')
  assert.equal(getThemeStyle('moody-plum').dividerColor, 'rgba(211, 173, 118, 0.25)')
  assert.equal(getThemeStyle('moody-plum').cardBorder, 'rgba(211, 173, 118, 0.65)')
  assert.equal(getThemeStyle('honey-classic').clearedTransactionBackground, '#F3D9A5')
  assert.equal(getThemeStyle('honey-classic').unclearedTransactionBackground, '#FFF0D6')
  assert.equal(midnight.headingFont, 'dancingScript')
  assert.equal(midnight.colors.background, '#060E1C')
  assert.notEqual(moodyPlum.colors.background, midnight.colors.background)
})

test('Moody Plum transaction income text meets contrast on cleared and uncleared rows', () => {
  const luminance = hex => hex.slice(1).match(/../g).map(channel => {
    const value = Number.parseInt(channel, 16) / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  }).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0)
  const style = getThemeStyle('moody-plum')
  for (const background of [style.clearedTransactionBackground, style.unclearedTransactionBackground]) {
    const values = [luminance(background), luminance(style.transactionIncomeText)]
    const contrast = (Math.max(...values) + 0.05) / (Math.min(...values) + 0.05)
    assert.ok(contrast >= 4.5, `${style.transactionIncomeText} on ${background}: ${contrast.toFixed(2)}:1`)
  }
})

test('Moody Plum semantic text colors meet contrast on transaction and card surfaces', () => {
  const luminance = hex => hex.slice(1).match(/../g).map(channel => {
    const value = Number.parseInt(channel, 16) / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  }).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0)
  const ratio = (foreground, background) => {
    const values = [luminance(foreground), luminance(background)]
    return (Math.max(...values) + 0.05) / (Math.min(...values) + 0.05)
  }
  const style = getThemeStyle('moody-plum')
  const cardSurfaces = ['#57213E', '#381424', '#28101F']

  for (const background of [
    style.clearedTransactionBackground,
    style.unclearedTransactionBackground,
    ...cardSurfaces
  ]) {
    for (const foreground of [
      style.transactionIncomeText,
      style.transactionPendingText,
      style.secondaryText,
      style.warningText,
      '#F5E9E5'
    ]) {
      assert.ok(ratio(foreground, background) >= 4.5, `${foreground} on ${background}`)
    }
  }
})

test('Desert Darling keeps the saved theme ID with its new palette, wallpaper, and readable fonts', () => {
  const theme = THEME_PRESETS.find(item => item.id === 'desert-cactus')
  const style = getThemeStyle('desert-cactus')
  assert.equal(theme.name, 'Desert Darling')
  assert.equal(theme.description, 'A sun-kissed desert escape with blush adobe walls, flowering cacti, vintage Southwestern charm and soft earthy colors.')
  assert.deepEqual(theme.colors, {
    background: '#F4C2B9',
    card: '#FFF1E2',
    accent: '#A64D38',
    text: '#392D26'
  })
  assert.equal(theme.headingFont, 'playfairDisplay')
  assert.equal(theme.bodyFont, 'workSans')
  assert.equal(style.cardBackground, 'linear-gradient(145deg, #FFF1E2 0%, #F6DDCA 100%)')
  assert.equal(style.cardBorder, '#F6DDCA')
  assert.equal(style.dividerColor, '#C7696C')
  assert.equal(style.clearedTransactionBackground, 'rgba(141, 166, 142, 0.2)')
  assert.equal(style.unclearedTransactionBackground, '#FFF1E2')
  assert.equal(style.transactionIncomeText, '#1D6339')
  assert.equal(style.warningText, '#9B2C2C')
  assert.equal(style.nav, '#3F5B4B')
  assert.equal(style.navActive, '#3F5B4B')
  assert.equal(style.navInactive, '#FFF1E2')
  assert.equal(style.buttonForeground, '#FFFFFF')
  assert.equal(style.homePattern, 'url("/themes/desert-cactus/home-background.png")')
  assert.equal(style.interiorPattern, 'url("/themes/desert-cactus/shared-background.png")')
  assert.equal(style.pattern, style.interiorPattern)
  assert.equal(style.patternSize, 'cover')
  assert.equal(getThemeBackgroundPattern(style, 'Home'), style.homePattern)
  for (const page of ['Accounts', 'Transactions', 'Bills', 'Budgets', 'Debt', 'Payoff Planner', 'Reports', 'More', 'Settings', 'Themes & Fonts']) {
    assert.equal(getThemeBackgroundPattern(style, page), style.interiorPattern)
  }
})

test('legacy Desert Cactus selections keep their ID and custom values while migrating preset defaults', () => {
  const restore = withStorage({
    [THEME_STORAGE_KEY]: JSON.stringify({
      presetVersion: 2,
      themeId: 'desert-cactus',
      headingFont: 'rye',
      bodyFont: 'nunito',
      appFont: 'nunito',
      colors: {
        background: '#F4E3CF',
        card: '#FFF9F1',
        accent: '#123456',
        text: '#493326'
      }
    })
  })
  const settings = loadThemeSettings()
  assert.equal(settings.themeId, 'desert-cactus')
  assert.equal(settings.headingFont, 'playfairDisplay')
  assert.equal(settings.bodyFont, 'workSans')
  assert.equal(settings.appFont, 'workSans')
  assert.deepEqual(settings.colors, {
    background: '#F4C2B9',
    card: '#FFF1E2',
    accent: '#123456',
    text: '#392D26'
  })
  const saved = saveThemeSettings(settings)
  assert.equal(saved.presetVersion, 6)
  assert.equal(loadThemeSettings().themeId, 'desert-cactus')
  restore()

  const restoreLegacyFont = withStorage({
    [THEME_STORAGE_KEY]: JSON.stringify({
      themeId: 'desert-cactus',
      headingFont: 'rye',
      appFont: 'nunito'
    })
  })
  assert.equal(loadThemeSettings().headingFont, 'playfairDisplay')
  assert.equal(loadThemeSettings().bodyFont, 'workSans')
  restoreLegacyFont()
})

test('named presets use their requested heading and body font pairings', () => {
  const pairings = {
    'forest-cabin': ['fraunces', 'outfit'],
    bookstore: ['playfairDisplay', 'workSans'],
    'moody-plum': ['cormorantGaramond', 'workSans'],
    'desert-cactus': ['playfairDisplay', 'workSans'],
    midnight: ['dancingScript', 'dmSans'],
    'sage-stone': ['playfairDisplay', 'workSans'],
    'retro-groovy': ['shrikhand', 'poppins'],
    'sunflower-farmhouse': ['amaticSc', 'nunito'],
    glam: ['playfairDisplay', 'workSans'],
    'coastal-clean': ['josefinSans', 'workSans']
  }
  for (const [themeId, [headingFont, bodyFont]] of Object.entries(pairings)) {
    const theme = THEME_PRESETS.find(item => item.id === themeId)
    assert.equal(theme.headingFont, headingFont)
    assert.equal(theme.bodyFont, bodyFont)
  }
})

test('Material Girl preserves Glam selections while migrating old defaults', () => {
  const theme = THEME_PRESETS.find(item => item.id === 'glam')
  const style = getThemeStyle('glam')
  assert.equal(theme.name, 'Material Girl')
  assert.equal(theme.description, 'A little luxury, a little leopard and a whole lot of attitude. Rich mocha, champagne gold, pink orchids and timeless glamour.')
  assert.deepEqual(theme.colors, { background: '#F8E8D8', card: '#F8E8D8', accent: '#C69A4B', text: '#2C201C' })
  assert.equal(style.cardBackground, 'linear-gradient(145deg, #F8E8D8 0%, #E8CEB6 100%)')
  assert.equal(style.previewHomePattern, style.interiorPattern)
  assert.equal(getThemeBackgroundPattern(style, 'Home'), 'url("/themes/glam/home-background.png")')
  for (const page of ['Accounts', 'Transactions', 'Bills', 'Budgets', 'Debt', 'Reports', 'More', 'Settings']) {
    assert.equal(getThemeBackgroundPattern(style, page), 'url("/themes/glam/shared-background.png")')
  }
  const restore = withStorage({
    [THEME_STORAGE_KEY]: JSON.stringify({
      presetVersion: 2, themeId: 'glam', headingFont: 'parisienne', bodyFont: 'poppins', appFont: 'poppins',
      colors: { background: '#F6EDF3', card: '#FFFFFF', accent: '#123456', text: '#402638' }
    })
  })
  const settings = loadThemeSettings()
  assert.equal(settings.themeId, 'glam')
  assert.equal(settings.headingFont, 'playfairDisplay')
  assert.equal(settings.bodyFont, 'workSans')
  assert.deepEqual(settings.colors, { ...theme.colors, accent: '#123456' })
  assert.equal(saveThemeSettings(settings).presetVersion, 9)
  restore()
})

test('One More Chapter keeps its saved identity while updating its approved aesthetic', () => {
  const theme = THEME_PRESETS.find(item => item.id === 'bookstore')
  const style = getThemeStyle('bookstore')
  assert.equal(theme.name, 'One More Chapter')
  assert.equal(theme.description, 'A cozy literary escape with vintage botanical books, delicate wildflowers, warm linen and rich, timeless colors.')
  assert.deepEqual(theme.colors, {
    background: '#F9E7D2',
    card: '#F9E7D2',
    accent: '#C4868E',
    text: '#493329'
  })
  assert.equal(style.cardBackground, 'linear-gradient(145deg, #F9E7D2 0%, #EED7C3 100%)')
  assert.equal(style.border, '#CFB59D')
  assert.equal(style.cardBorder, '#CFB59D')
  assert.equal(style.dividerColor, '#702D3B')
  assert.equal(style.clearedTransactionBackground, '#D4DDC2')
  assert.equal(style.unclearedTransactionBackground, '#F9E7D2')
  assert.equal(style.secondaryText, '#705747')
  assert.equal(style.nav, '#702D3B')
  assert.equal(style.navActive, '#626B45')
  assert.equal(style.navInactive, '#F9E7D2')
  assert.equal(style.pattern, 'url("/themes/bookstore/shared-background.png")')
  assert.equal(style.homePattern, 'url("/themes/bookstore/home-background.png")')
  assert.equal(style.interiorPattern, style.pattern)
  assert.equal(style.patternSize, 'cover')
  assert.equal(getThemeBackgroundPattern(style, 'Home'), style.homePattern)
  for (const page of ['Accounts', 'Transactions', 'Bills', 'Budgets', 'Debt', 'Reports', 'More', 'Settings']) {
    assert.equal(getThemeBackgroundPattern(style, page), style.interiorPattern)
  }
})

test('Grounded keeps its saved ID and uses the approved palette and page wallpapers', () => {
  const theme = THEME_PRESETS.find(item => item.id === 'sage-stone')
  const style = getThemeStyle(theme.id)
  assert.equal(theme.name, 'Grounded')
  assert.equal(theme.description, 'Find your balance with natural jade stones, soft sage linen, eucalyptus, woodland ferns and earthy neutrals.')
  assert.deepEqual(theme.colors, { background: '#B4BDA5', card: '#F3ECDD', accent: '#526747', text: '#303C34' })
  assert.equal(style.cardBackground, 'linear-gradient(145deg, #F3ECDD 0%, #E3DCCB 100%)')
  assert.equal(style.clearedTransactionBackground, '#D2DDC4')
  assert.equal(style.unclearedTransactionBackground, '#F3ECDD')
  assert.equal(style.transactionIncomeText, '#28623B')
  assert.equal(style.homePattern, 'url("/themes/sage-stone/home-background.png")')
  assert.equal(style.previewHomePattern, 'url("/themes/sage-stone/preview-background.png")')
  assert.equal(style.interiorPattern, 'url("/themes/sage-stone/shared-background.png")')
  assert.equal(style.patternSize, 'cover')
  assert.equal(getThemeBackgroundPattern(style, 'Home'), style.homePattern)
  for (const page of ['Accounts', 'Transactions', 'Bills', 'Budgets', 'Debt', 'Reports', 'More', 'Settings']) {
    assert.equal(getThemeBackgroundPattern(style, page), style.interiorPattern)
  }
})

test('legacy Sage & Stone defaults migrate without replacing user customizations', () => {
  const restore = withStorage({
    [THEME_STORAGE_KEY]: JSON.stringify({
      presetVersion: 2,
      themeId: 'sage-stone',
      headingFont: 'marcellus',
      bodyFont: 'workSans',
      colors: { background: '#E7E8DE', card: '#FFFDF5', accent: '#123456', text: '#354033' }
    })
  })
  const settings = loadThemeSettings()
  assert.equal(settings.themeId, 'sage-stone')
  assert.equal(settings.headingFont, 'playfairDisplay')
  assert.deepEqual(settings.colors, { background: '#B4BDA5', card: '#F3ECDD', accent: '#123456', text: '#303C34' })
  assert.equal(saveThemeSettings(settings).presetVersion, 8)
  assert.equal(loadThemeSettings().colors.accent, '#123456')
  restore()
})

test('legacy Bookstore colors and serif body migrate without changing user overrides or financial data', () => {
  const accountData = JSON.stringify({ accounts: [{ id: 'preserved' }] })
  const restore = withStorage({
    [THEME_STORAGE_KEY]: JSON.stringify({
      presetVersion: 2,
      themeId: 'bookstore',
      headingFont: 'imFellEnglish',
      bodyFont: 'libreBaskerville',
      appFont: 'libreBaskerville',
      lineSpacing: 'relaxed',
      colors: { background: '#F2E8D5', card: '#FFF9EC', accent: '#123456', text: '#38271D' }
    }),
    'money-honey-account-data': accountData
  })
  const settings = loadThemeSettings()
  assert.equal(settings.themeId, 'bookstore')
  assert.deepEqual(settings.colors, {
    background: '#F9E7D2',
    card: '#F9E7D2',
    accent: '#123456',
    text: '#493329'
  })
  assert.equal(settings.headingFont, 'playfairDisplay')
  assert.equal(settings.bodyFont, 'workSans')
  assert.equal(settings.appFont, 'workSans')
  assert.equal(settings.lineSpacing, 'relaxed')
  assert.equal(globalThis.localStorage.getItem('money-honey-account-data'), accountData)
  const saved = saveThemeSettings(settings)
  assert.equal(saved.themeId, 'bookstore')
  assert.equal(saved.presetVersion, 7)
  assert.equal(loadThemeSettings().colors.accent, '#123456')
  restore()
})

test('all themes use the Moody Plum master layout while aesthetic tokens stay independent', () => {
  assert.deepEqual(MASTER_LAYOUT, {
    cardPadding: '14px',
    cardGap: '10px',
    cardRadius: '14px'
  })

  for (const theme of THEME_PRESETS) {
    const style = getThemeStyle(theme.id)
    assert.equal(Object.hasOwn(style, 'radius'), false)
    assert.equal(Object.hasOwn(style, 'cardPadding'), false)
    assert.equal(Object.hasOwn(style, 'cardGap'), false)
  }

  const moodyPlum = THEME_PRESETS.find(theme => theme.id === 'moody-plum')
  const funkyPop = THEME_PRESETS.find(theme => theme.id === 'funky-pop')
  const bookstore = THEME_PRESETS.find(theme => theme.id === 'bookstore')
  assert.notDeepEqual(funkyPop.colors, bookstore.colors)
  assert.notEqual(getThemeStyle('funky-pop').pattern, getThemeStyle('bookstore').pattern)
  assert.notEqual(funkyPop.headingFont, bookstore.headingFont)
  assert.match(getThemeStyle('moody-plum').pattern, /damask-texture\.webp/)
  assert.equal(moodyPlum.colors.background, '#200D19')
  assert.notEqual(getThemeStyle('midnight').nav, getThemeStyle('moody-plum').nav)
  assert.match(getThemeStyle('forest-cabin').pattern, /forest-cabin\/shared-background\.png/)
  assert.equal(getThemeStyle('unknown').nav, getThemeStyle('honey-classic').nav)
})

test('protected presets retain their established visual treatments while named themes stay distinctive', () => {
  assert.equal(getThemeStyle('funky-pop').patternSize, 'cover')
  assert.equal(getThemeStyle('pink-sugar').patternSize, 'cover')
  assert.match(getThemeStyle('bookstore').pattern, /bookstore\/shared-background\.png/)
  assert.match(getThemeStyle('bookstore').homePattern, /bookstore\/home-background\.png/)
  assert.match(getThemeStyle('desert-cactus').homePattern, /desert-cactus\/home-background\.png/)
  assert.match(getThemeStyle('midnight').pattern, /midnight\/shared-background\.png/)
  assert.notEqual(getThemeStyle('sage-stone').pattern, getThemeStyle('forest-cabin').pattern)
})

test('legacy Funky Pop selections migrate to Pink Sugar without blocking the new preset', () => {
  const restore = withStorage({
    [THEME_STORAGE_KEY]: JSON.stringify({ themeId: 'funky-pop' })
  })
  assert.equal(loadThemeSettings().themeId, 'pink-sugar')
  const saved = saveThemeSettings({
    ...getDefaultThemeSettings(),
    themeId: 'funky-pop'
  })
  assert.equal(saved.themeId, 'funky-pop')
  assert.equal(loadThemeSettings().themeId, 'funky-pop')
  restore()
})

test('original Funky Pop colors migrate selectively while preserving overrides and saved preferences', () => {
  const savedTheme = {
    presetVersion: 2,
    themeId: 'funky-pop',
    headingFont: 'dancingScript',
    bodyFont: 'outfit',
    appFont: 'outfit',
    lineSpacing: 'relaxed',
    backgroundStyle: { type: 'gradient', color1: '#101020', color2: '#303040', direction: 'diagonal' },
    colors: {
      background: '#FFF09A',
      card: '#FFF9ED',
      accent: '#00AABB',
      text: '#3E2140'
    }
  }
  const accountData = JSON.stringify({ accounts: [{ id: 'preserved' }] })
  const restore = withStorage({
    [THEME_STORAGE_KEY]: JSON.stringify(savedTheme),
    'money-honey-account-data': accountData
  })

  const loaded = loadThemeSettings()
  assert.equal(loaded.themeId, 'funky-pop')
  assert.deepEqual(loaded.colors, {
    background: '#080B20',
    card: '#21112E',
    accent: '#00AABB',
    text: '#FFF5FF'
  })
  assert.equal(loaded.headingFont, 'dancingScript')
  assert.equal(loaded.bodyFont, 'outfit')
  assert.equal(loaded.lineSpacing, 'relaxed')
  assert.deepEqual(loaded.backgroundStyle, savedTheme.backgroundStyle)
  assert.deepEqual(JSON.parse(globalThis.localStorage.getItem(THEME_STORAGE_KEY)), savedTheme)
  assert.equal(globalThis.localStorage.getItem('money-honey-account-data'), accountData)

  restore()
})

test('Pink Sugar legacy preset colors migrate without changing overrides or other preferences', () => {
  const savedTheme = {
    presetVersion: 2,
    themeId: 'pink-sugar',
    headingFont: 'dancingScript',
    bodyFont: 'poppins',
    appFont: 'poppins',
    lineSpacing: 'relaxed',
    backgroundStyle: { type: 'gradient', color1: '#101020', color2: '#303040', direction: 'diagonal' },
    colors: { background: '#F4A6CA', card: '#FBE2EF', accent: '#123456', text: '#4A1830' }
  }
  const customThemes = JSON.stringify([{ id: 'custom-test', name: 'Test', colors: { background: '#111111', card: '#222222', accent: '#333333', text: '#FFFFFF' } }])
  const accountData = JSON.stringify({ accounts: [{ id: 'preserved' }] })
  const restore = withStorage({
    [THEME_STORAGE_KEY]: JSON.stringify(savedTheme),
    [CUSTOM_THEME_STORAGE_KEY]: customThemes,
    'money-honey-account-data': accountData
  })
  const loaded = loadThemeSettings()
  assert.deepEqual(loaded.colors, { background: '#FCE9ED', card: '#F8CDD5', accent: '#123456', text: '#851C3C' })
  assert.equal(loaded.themeId, 'pink-sugar')
  assert.equal(loaded.headingFont, savedTheme.headingFont)
  assert.equal(loaded.bodyFont, savedTheme.bodyFont)
  assert.equal(loaded.lineSpacing, savedTheme.lineSpacing)
  assert.deepEqual(loaded.backgroundStyle, savedTheme.backgroundStyle)
  assert.equal(globalThis.localStorage.getItem(THEME_STORAGE_KEY), JSON.stringify(savedTheme))
  assert.equal(globalThis.localStorage.getItem(CUSTOM_THEME_STORAGE_KEY), customThemes)
  assert.equal(globalThis.localStorage.getItem('money-honey-account-data'), accountData)
  saveThemeSettings(loaded)
  assert.deepEqual(loadThemeSettings().colors, loaded.colors)
  saveThemeSettings({ ...loaded, colors: { ...loaded.colors, accent: '#D9367D' } })
  assert.equal(loadThemeSettings().colors.accent, '#D9367D')
  restore()
})

test('legacy Midnight colors migrate without changing overrides, preferences or other data', () => {
  const savedTheme = {
    presetVersion: 2,
    themeId: 'midnight',
    headingFont: 'poiretOne',
    bodyFont: 'outfit',
    appFont: 'outfit',
    lineSpacing: 'relaxed',
    backgroundStyle: { type: 'gradient', color1: '#101020', color2: '#303040', direction: 'diagonal' },
    colors: { background: '#171C24', card: '#2B333F', accent: '#123456', text: '#EEF2F4' }
  }
  const customThemes = JSON.stringify([{ id: 'custom-test', name: 'Test', colors: { background: '#171C24', card: '#2B333F', accent: '#8798B5', text: '#EEF2F4' } }])
  const accounts = JSON.stringify({ accounts: [{ id: 'preserved' }] })
  const restore = withStorage({
    [THEME_STORAGE_KEY]: JSON.stringify(savedTheme),
    [CUSTOM_THEME_STORAGE_KEY]: customThemes,
    'money-honey-account-data': accounts
  })

  const loaded = loadThemeSettings()
  assert.deepEqual(loaded.colors, { background: '#060E1C', card: '#14263D', accent: '#123456', text: '#F2F5FC' })
  assert.equal(loaded.headingFont, savedTheme.headingFont)
  assert.equal(loaded.bodyFont, savedTheme.bodyFont)
  assert.equal(loaded.appFont, savedTheme.appFont)
  assert.equal(loaded.lineSpacing, savedTheme.lineSpacing)
  assert.deepEqual(loaded.backgroundStyle, savedTheme.backgroundStyle)
  assert.equal(globalThis.localStorage.getItem(THEME_STORAGE_KEY), JSON.stringify(savedTheme))
  assert.equal(globalThis.localStorage.getItem(CUSTOM_THEME_STORAGE_KEY), customThemes)
  assert.equal(globalThis.localStorage.getItem('money-honey-account-data'), accounts)
  assert.deepEqual(loadCustomThemes()[0].colors, JSON.parse(customThemes)[0].colors)
  saveThemeSettings(loaded)
  assert.deepEqual(loadThemeSettings().colors, loaded.colors)
  saveThemeSettings({ ...loaded, colors: { ...loaded.colors, accent: '#8798B5' } })
  assert.equal(loadThemeSettings().colors.accent, '#8798B5')
  restore()
})

test('legacy Cabin colors migrate selectively without changing preferences or other data', () => {
  const savedTheme = {
    presetVersion: 2,
    themeId: 'forest-cabin',
    headingFont: 'berkshireSwash',
    bodyFont: 'outfit',
    appFont: 'outfit',
    lineSpacing: 'relaxed',
    backgroundStyle: { type: 'gradient', color1: '#101020', color2: '#303040', direction: 'diagonal' },
    colors: { background: '#E8EEE7', card: '#FCFDFC', accent: '#123456', text: '#24352A' }
  }
  const customThemes = JSON.stringify([{ id: 'custom-test', name: 'Test', colors: { background: '#E8EEE7', card: '#FCFDFC', accent: '#52745B', text: '#24352A' } }])
  const accounts = JSON.stringify({ accounts: [{ id: 'preserved' }] })
  const restore = withStorage({
    [THEME_STORAGE_KEY]: JSON.stringify(savedTheme),
    [CUSTOM_THEME_STORAGE_KEY]: customThemes,
    'money-honey-account-data': accounts
  })
  const loaded = loadThemeSettings()
  assert.deepEqual(loaded.colors, { background: '#182619', card: '#F2E4C8', accent: '#123456', text: '#292319' })
  for (const key of ['headingFont', 'bodyFont', 'appFont', 'lineSpacing', 'backgroundStyle']) {
    assert.deepEqual(loaded[key], savedTheme[key])
  }
  assert.equal(globalThis.localStorage.getItem(THEME_STORAGE_KEY), JSON.stringify(savedTheme))
  assert.equal(globalThis.localStorage.getItem(CUSTOM_THEME_STORAGE_KEY), customThemes)
  assert.equal(globalThis.localStorage.getItem('money-honey-account-data'), accounts)
  saveThemeSettings(loaded)
  assert.deepEqual(loadThemeSettings().colors, loaded.colors)
  saveThemeSettings({ ...loaded, colors: { ...loaded.colors, accent: '#52745B' } })
  assert.equal(loadThemeSettings().colors.accent, '#52745B')
  restore()
})

test('removed Pink and Sage selections fall back to Buzz Buzz without resetting other preferences or data', () => {
  for (const removedThemeId of ['pink', 'sage']) {
    const accountData = JSON.stringify({ accounts: [{ id: 'preserved' }] })
    const restore = withStorage({
      [THEME_STORAGE_KEY]: JSON.stringify({
        presetVersion: 2,
        themeId: removedThemeId,
        headingFont: 'pacifico',
        bodyFont: 'outfit',
        appFont: 'outfit',
        lineSpacing: 'relaxed',
        colors: { background: '#E8EEE7', card: '#FFFFFF', accent: '#718B6B', text: '#304035' }
      }),
      'money-honey-account-data': accountData
    })
    const saved = loadThemeSettings()
    assert.equal(saved.themeId, 'honey-classic')
    assert.equal(saved.headingFont, 'pacifico')
    assert.equal(saved.bodyFont, 'outfit')
    assert.equal(saved.lineSpacing, 'relaxed')
    assert.deepEqual(saved.colors, THEME_PRESETS[0].colors)
    assert.equal(globalThis.localStorage.getItem('money-honey-account-data'), accountData)
    restore()
  }
})

test('named custom themes persist independently and can be edited or removed', () => {
  const restore = withStorage()
  const customTheme = {
    id: 'custom-test',
    name: 'Test Theme',
    colors: { background: '#111111', card: '#222222', accent: '#333333', text: '#FFFFFF' },
    headingFont: 'sora',
    bodyFont: 'dmSans',
    appFont: 'dmSans',
    lineSpacing: 'relaxed'
  }
  saveCustomThemes([customTheme])
  assert.equal(loadCustomThemes()[0].name, 'Test Theme')
  const renamed = { ...customTheme, name: 'Edited Theme' }
  saveCustomThemes([renamed])
  assert.equal(loadCustomThemes()[0].name, 'Edited Theme')
  saveCustomThemes([])
  assert.deepEqual(loadCustomThemes(), [])
  assert.ok(globalThis.localStorage.getItem(CUSTOM_THEME_STORAGE_KEY))
  restore()
})

test('custom theme saves persist the custom theme as active', () => {
  const restore = withStorage()
  const customTheme = {
    id: 'custom-active',
    name: 'Active Theme',
    colors: { background: '#111111', card: '#222222', accent: '#DDAA44', text: '#FFFFFF' },
    headingFont: 'sora',
    bodyFont: 'dmSans',
    appFont: 'dmSans',
    lineSpacing: 'normal'
  }
  saveCustomThemes([customTheme])
  const saved = saveThemeSettings({ ...customTheme, themeId: customTheme.id })
  assert.equal(saved.themeId, customTheme.id)
  assert.equal(loadThemeSettings().themeId, customTheme.id)
  restore()
})

test('background styles preserve legacy solids and render explicit gradients', () => {
  assert.equal(getThemeBackground({
    colors: { background: '#FDF744' }
  }), '#FDF744')
  assert.equal(getThemeBackground({
    colors: { background: '#111111' },
    backgroundStyle: {
      type: 'gradient',
      color1: '#FF55B5',
      color2: '#FFF08A',
      direction: 'left-to-right'
    }
  }), 'linear-gradient(to right, #FF55B5, #FFF08A)')
  assert.equal(getThemeBackground({
    colors: { background: '#111111' },
    backgroundStyle: {
      type: 'gradient',
      color1: '#FF55B5',
      color2: '#FFF08A',
      direction: 'top-to-bottom'
    }
  }), 'linear-gradient(to bottom, #FF55B5, #FFF08A)')
  assert.equal(getThemeBackground({
    colors: { background: '#111111' },
    backgroundStyle: {
      type: 'gradient',
      color1: '#FF55B5',
      color2: '#FFF08A',
      direction: 'diagonal'
    }
  }), 'linear-gradient(135deg, #FF55B5, #FFF08A)')
})
