import { useEffect, useRef, useState } from 'react'
import Accounts from './Accounts'
import HomeAddMenu from './HomeAddMenu'
import Debt from './Debt'
import DebtIntegrityAudit from './DebtIntegrityAudit'
import DebtStorageReview from './DebtStorageReview'
import { startingAccounts, startingTransactions } from './accountDefaults.js'
import Bills from './Bills'
import Settings from './Settings'
import Budgets from './Budgets'
import Themes from './Themes'
import Backup from './Backup'
import DeleteConfirmation from './DeleteConfirmation'
import PendingOperationNotice from './PendingOperationNotice'
import Reports from './Reports'
import { clearProfileActionNotice, getProfileActionNotice } from './profileActionNotice.js'
import { clearRestoreNotice, hasRestoreNotice } from './backupRestoreNotice.js'
import PageHeader from './PageHeader'
import ResponsiveText from './ResponsiveText'
import {
  BILL_STORAGE_KEY,
  PAY_SCHEDULE_STORAGE_KEY,
  createDemoBills,
  getTodayDate,
  loadBillData,
  loadPaySchedule
} from './billData.js'
import { ACCOUNT_STORAGE_KEY, getMainAccountId, loadAccountData, loadSavedAccountData, saveAccountData } from './accountStorage.js'
import { calculateOverallDebtSummary, getDebtForecastBills, inspectDebtStorage, loadDebts } from './debtData.js'
import { calculatePaycheckForecast, calculatePayPeriodForecast } from './paycheckForecast.js'
import { calculateBudgetSnapshot, loadBudgetSettings, loadBudgets } from './budgetData.js'
import { getHistoricalCategories, getReportingTransactions, loadCategoryConfig } from './categoryData.js'
import { calculateDailySpending } from './dailySpending.js'
import { loadAppearanceSize, saveAppearanceSize } from './appearanceData.js'
import { MASTER_LAYOUT } from './layoutData.js'
import { downloadBackup } from './backupData.js'
import { isUserEditing } from './appUpdate.js'
import UpdateNotice from './UpdateNotice.jsx'
import {
  FONT_STYLES,
  getIncomeTextColor,
  getNavigationColors,
  getThemeBackground,
  getThemeBackgroundPattern,
  getThemeStyle,
  LINE_SPACING,
  loadThemeSettings,
  previewTextColor,
  saveThemeSettings
} from './themeData.js'

const money = amount => amount.toLocaleString('en-US', { style: 'currency', currency: 'USD' })
const formatForecastDate = date => new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC'
})

function readBillSchedules(storage, indexedSession) {
  return indexedSession && storage.getItem(BILL_STORAGE_KEY) === null
    ? { bills: [], incomes: [] }
    : loadBillData(createDemoBills(), storage)
}

// Only image artwork is faded; the page and all foreground cards remain opaque.
function manualWallpaper(theme, page) {
  const style = theme.backgroundStyle
  if (style?.type !== 'image') return 'none'
  const home = page === 'Home'
  const photo = home || style.useSameImage ? style.homeImage : style.interiorImage
  if (typeof photo !== 'string' || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(photo)) return 'none'
  const rawOpacity = home ? style.homeOpacity : style.interiorOpacity
  const opacity = typeof rawOpacity === 'number' && Number.isFinite(rawOpacity)
    ? Math.min(100, Math.max(0, rawOpacity)) / 100
    : 1
  if (opacity === 0) return 'none'
  if (opacity === 1) return `url("${photo}")`
  const base = theme.colors.background
  const hex = /^#[0-9a-f]{6}$/i.test(base) ? base : '#F3F4F6'
  const red = parseInt(hex.slice(1, 3), 16)
  const green = parseInt(hex.slice(3, 5), 16)
  const blue = parseInt(hex.slice(5, 7), 16)
  const overlay = `rgba(${red}, ${green}, ${blue}, ${1 - opacity})`
  return `linear-gradient(${overlay}, ${overlay}), url("${photo}")`
}

const CARD_TRANSPARENCY_STORAGE_KEY = 'money-honey-card-transparency'
const DEFAULT_CARD_TRANSPARENCY = { home: null, other: null }

function normalizeTransparency(value) {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.round(Math.min(60, Math.max(0, value)) / 5) * 5
    : null
}

function loadCardTransparency() {
  try {
    const saved = JSON.parse(localStorage.getItem(CARD_TRANSPARENCY_STORAGE_KEY) ?? 'null')
    return { home: normalizeTransparency(saved?.home), other: normalizeTransparency(saved?.other) }
  } catch {
    return { ...DEFAULT_CARD_TRANSPARENCY }
  }
}

function MainApp({ indexedSession = null, onStartStorageUpgrade = null }) {
  const shellRef = useRef(null)
  const navRef = useRef(null)
  const readStorage = indexedSession?.storage ?? localStorage
  const [today, setToday] = useState(getTodayDate)
  const [bills, setBills] = useState(() => readBillSchedules(readStorage, indexedSession).bills)
  const [incomeSchedules, setIncomeSchedules] = useState(() => readBillSchedules(readStorage, indexedSession).incomes)
  const [accountData, setAccountData] = useState(() =>
    indexedSession
      ? loadSavedAccountData(readStorage) ?? { accounts: [], transactions: [] }
      : loadAccountData(startingAccounts, startingTransactions, readStorage)
  )
  const [debts, setDebts] = useState(() => loadDebts(readStorage))
  const [isDailyAllowanceOpen, setIsDailyAllowanceOpen] = useState(false)
  const [activePage, setActivePage] = useState(() => hasRestoreNotice() || getProfileActionNotice() ? 'Settings' : 'Home')
  const [editRequest, setEditRequest] = useState(null)
  const [editReturnPage, setEditReturnPage] = useState('Reports')
  const [debtReviewId, setDebtReviewId] = useState(null)
  const [accountRequest, setAccountRequest] = useState(null)
  const [budgetSettings, setBudgetSettings] = useState(() => loadBudgetSettings(readStorage))
  const [, setBudgetRevision] = useState(0)
  const [settingsView, setSettingsView] = useState(() => hasRestoreNotice() ? 'backup' : getProfileActionNotice() ?? 'menu')
  const [appearanceSize, setAppearanceSize] = useState(() => loadAppearanceSize(readStorage))
  const [cardTransparency, setCardTransparency] = useState(loadCardTransparency)
  const cardTransparencyRef = useRef(cardTransparency)
  const [appearanceError, setAppearanceError] = useState('')
  const [themeSettings, setThemeSettings] = useState(() => loadThemeSettings(readStorage))
  const [themePreview, setThemePreview] = useState(null)
  const [integrationNotice, setIntegrationNotice] = useState('')
  const [syncError, setSyncError] = useState('')
  const activeTheme = themePreview ?? themeSettings
  const isCustomTheme = activeTheme.themeId.startsWith('custom-')
  const isManualPreview = activePage === 'Settings' && settingsView === 'manual-theme' && themePreview !== null
  const usesManualStyle = isCustomTheme || isManualPreview
  // Never inherit preset-specific Honey Classic colors for a custom theme.
  const themeStyle = usesManualStyle
    ? {
        shadow: '0 8px 20px rgba(0, 0, 0, 0.14)',
        clearedTransactionBackground: activeTheme.colors.card,
        unclearedTransactionBackground: `color-mix(in srgb, ${activeTheme.colors.card} 88%, ${activeTheme.colors.accent})`
      }
    : getThemeStyle(activeTheme.themeId)
  const themeBackground = getThemeBackground(activeTheme)
  const isGradientBackground = activeTheme.backgroundStyle?.type === 'gradient'
  const isImageBackground = usesManualStyle && activeTheme.backgroundStyle?.type === 'image'
  const themeBackgroundImage = isImageBackground
    ? manualWallpaper(activeTheme, activePage)
    : isGradientBackground
    ? themeBackground
    : usesManualStyle ? 'none' : getThemeBackgroundPattern(themeStyle, activePage)
  const themeBackgroundSize = isImageBackground ? 'cover'
    : isGradientBackground || usesManualStyle ? 'auto' : themeStyle.patternSize
  const themeNavigation = usesManualStyle
    ? activeTheme.colors.tabs ?? activeTheme.colors.accent
    : themeStyle.nav
  const navigationColors = themeStyle.navActive && themeStyle.navInactive
    ? { active: themeStyle.navActive, inactive: themeStyle.navInactive }
    : getNavigationColors(themeNavigation, activeTheme.colors.accent)
  const themeColor = activeTheme.backgroundStyle?.type === 'gradient'
    ? activeTheme.backgroundStyle.color1 ?? activeTheme.colors.background
    : activeTheme.colors.background

  useEffect(() => {
    if (!indexedSession) return undefined
    let active = true
    let checking = false
    const canApply = () => active && document.visibilityState !== 'hidden'
      && !(activePage === 'Settings' && !['menu', 'debt-audit'].includes(settingsView))
      && !document.querySelector('[data-financial-draft]')
      && !isUserEditing(document)
    async function check() {
      if (!canApply() || checking) return
      checking = true
      try {
        await indexedSession.refresh({ canApply })
        if (active) setSyncError('')
      } catch (error) {
        if (active && error.message !== 'A financial update is in progress. Try refreshing again.') setSyncError(error.message)
      } finally {
        checking = false
      }
    }
    const unsubscribe = indexedSession.subscribe(check)
    window.addEventListener('focus', check)
    document.addEventListener('visibilitychange', check)
    const timer = window.setInterval(check, 2000)
    check()
    return () => {
      active = false
      unsubscribe()
      window.removeEventListener('focus', check)
      document.removeEventListener('visibilitychange', check)
      window.clearInterval(timer)
    }
  }, [indexedSession, activePage, settingsView])
  const themeStatusColor = themeStyle.statusBar ?? themeColor
  const isDarkTheme = previewTextColor(themeColor) === '#fffaf2'
  const transactions = accountData?.transactions ?? []
  const forecastBills = getDebtForecastBills(bills, debts, transactions)
  const paycheckForecast = calculatePayPeriodForecast({
    accounts: accountData?.accounts ?? [],
    transactions,
    incomes: incomeSchedules,
    today
  })
  const hasPaycheckForecast = paycheckForecast.hasPayPeriod
  const activeDebts = debts.filter(debt => !debt.archived)
  const debtSummary = calculateOverallDebtSummary(activeDebts)
  const totalStartingDebt = debtSummary.totalStarting
  const debtProgress = debtSummary.progressPercent
  const categoryConfig = loadCategoryConfig(readStorage)
  const budgetCategories = getHistoricalCategories(categoryConfig)
  const categorizedTransactions = getReportingTransactions(transactions, categoryConfig)
  const budgetSnapshot = calculateBudgetSnapshot({
    transactions: categorizedTransactions,
    today,
    categories: budgetCategories,
    mode: budgetSettings.mode,
    budgets: loadBudgets(budgetSettings.mode, readStorage)
  })
  const rollingForecastEnd = new Date(`${today}T00:00:00Z`)
  rollingForecastEnd.setUTCDate(rollingForecastEnd.getUTCDate() + 29)
  const rollingCashFlowForecast = calculatePaycheckForecast({
    accounts: accountData?.accounts ?? [],
    transactions,
    bills: forecastBills,
    incomes: incomeSchedules,
    today,
    forecastEndDate: rollingForecastEnd.toISOString().slice(0, 10)
  })
  const dailySpending = calculateDailySpending({
    transactions: categorizedTransactions,
    today,
    forecast: rollingCashFlowForecast,
    categories: budgetCategories,
    budgets: loadBudgets(budgetSettings.mode, readStorage)
  })
  const dailyValue = value => value == null ? 'Not enough information' : money(value)
  const remainingDailyValue = dailySpending.remainingToday == null
    ? 'Not enough information'
    : dailySpending.remainingToday < 0
      ? `${money(Math.abs(dailySpending.remainingToday))} over`
      : money(dailySpending.remainingToday)

  useEffect(() => {
    const root = document.documentElement
    root.style.setProperty('--app-background', themeBackground)
    root.style.setProperty('--app-status-background', themeStatusColor)
    root.style.setProperty('--app-status-scrim', isDarkTheme ? 'transparent' : 'rgba(0, 0, 0, 0.65)')
    root.style.setProperty('--app-background-image', themeBackgroundImage)
    root.style.setProperty('--app-background-size', themeBackgroundSize)
    root.style.colorScheme = isDarkTheme ? 'dark' : 'light'

    const themeColorMeta = document.querySelector('meta[name="theme-color"]')
    if (themeColorMeta) themeColorMeta.setAttribute('content', themeStatusColor)
  }, [activeTheme.themeId, isDarkTheme, themeBackground, themeBackgroundImage, themeBackgroundSize, themeStatusColor])

  useEffect(() => {
    const refreshData = () => {
      const data = readBillSchedules(readStorage, indexedSession)
      setBills(data.bills)
      setIncomeSchedules(data.incomes)
    }
    window.addEventListener('money-honey-bills-updated', refreshData)
    window.addEventListener('storage', refreshData)
    return () => {
      window.removeEventListener('money-honey-bills-updated', refreshData)
      window.removeEventListener('storage', refreshData)
    }
  }, [readStorage, indexedSession])

  useEffect(() => {
    const refreshToday = () => setToday(getTodayDate())
    window.addEventListener('focus', refreshToday)
    document.addEventListener('visibilitychange', refreshToday)
    const timer = window.setInterval(refreshToday, 60_000)
    return () => {
      window.removeEventListener('focus', refreshToday)
      document.removeEventListener('visibilitychange', refreshToday)
      window.clearInterval(timer)
    }
  }, [])

  useEffect(() => {
    const refreshDebts = () => setDebts(loadDebts(readStorage))
    window.addEventListener('money-honey-debts-updated', refreshDebts)
    window.addEventListener('storage', refreshDebts)
    return () => {
      window.removeEventListener('money-honey-debts-updated', refreshDebts)
      window.removeEventListener('storage', refreshDebts)
    }
  }, [readStorage])

  useEffect(() => {
    if (!indexedSession) return undefined
    const refreshAppearance = () => setAppearanceSize(loadAppearanceSize(readStorage))
    const refreshTheme = () => setThemeSettings(loadThemeSettings(readStorage))
    window.addEventListener('money-honey-appearance-updated', refreshAppearance)
    window.addEventListener('money-honey-theme-updated', refreshTheme)
    return () => {
      window.removeEventListener('money-honey-appearance-updated', refreshAppearance)
      window.removeEventListener('money-honey-theme-updated', refreshTheme)
    }
  }, [indexedSession, readStorage])

  useEffect(() => {
    const refreshBudgets = () => setBudgetRevision(value => value + 1)
    const refreshBudgetSettings = () => setBudgetSettings(loadBudgetSettings(readStorage))
    window.addEventListener('money-honey-budgets-updated', refreshBudgets)
    window.addEventListener('money-honey-categories-updated', refreshBudgets)
    window.addEventListener('money-honey-budget-settings-updated', refreshBudgetSettings)
    window.addEventListener('storage', refreshBudgetSettings)
    return () => {
      window.removeEventListener('money-honey-budgets-updated', refreshBudgets)
      window.removeEventListener('money-honey-categories-updated', refreshBudgets)
      window.removeEventListener('money-honey-budget-settings-updated', refreshBudgetSettings)
      window.removeEventListener('storage', refreshBudgetSettings)
    }
  }, [readStorage])

  const isBackupOpen = activePage === 'Settings' && settingsView === 'backup'
  useEffect(() => {
    if (!isBackupOpen) clearRestoreNotice()
  }, [isBackupOpen])

  const isProfileActionOpen = activePage === 'Settings' && (settingsView === 'reset' || settingsView === 'delete')
  useEffect(() => {
    if (!isProfileActionOpen) clearProfileActionNotice()
  }, [isProfileActionOpen])

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' })
    document.documentElement.scrollTop = 0
    document.body.scrollTop = 0

    const appRoot = document.getElementById('root')
    if (!appRoot) return
    const scrollableElements = [appRoot, ...appRoot.querySelectorAll('.app-scroll, [role="dialog"]')]
    scrollableElements.forEach(element => {
      element.scrollTop = 0
    })
  }, [activePage, settingsView])

  useEffect(() => {
    const nav = navRef.current
    const shell = shellRef.current
    if (!nav || !shell) return undefined
    const updateHeight = () => shell.style.setProperty('--app-nav-height', `${nav.offsetHeight}px`)
    updateHeight()
    if (!window.ResizeObserver) return undefined
    const observer = new window.ResizeObserver(updateHeight)
    observer.observe(nav)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const refreshAccountData = () => setAccountData(loadSavedAccountData(readStorage))
    window.addEventListener('money-honey-accounts-updated', refreshAccountData)
    window.addEventListener('storage', refreshAccountData)
    return () => {
      window.removeEventListener('money-honey-accounts-updated', refreshAccountData)
      window.removeEventListener('storage', refreshAccountData)
    }
  }, [readStorage])

  function updateSettingsTransactions(nextTransactions) {
    setAccountData(current => ({ ...current, transactions: nextTransactions }))
    saveAccountData(accountData.accounts, nextTransactions)
  }

  useEffect(() => {
    const refreshCardTransparency = event => {
      if (event.key !== CARD_TRANSPARENCY_STORAGE_KEY && event.key !== null) return
      const next = loadCardTransparency()
      cardTransparencyRef.current = next
      setCardTransparency(next)
    }
    window.addEventListener('storage', refreshCardTransparency)
    return () => window.removeEventListener('storage', refreshCardTransparency)
  }, [])

  function changeCardTransparency(patch) {
    const current = cardTransparencyRef.current
    const next = { ...current, ...patch }
    next.home = normalizeTransparency(next.home)
    next.other = normalizeTransparency(next.other)
    if (next.home === current.home && next.other === current.other) return
    try {
      // These are device-local display preferences, not financial data.
      localStorage.setItem(CARD_TRANSPARENCY_STORAGE_KEY, JSON.stringify(next))
      setAppearanceError('')
    } catch {
      setAppearanceError('Transparency was applied for this session, but could not be saved.')
    }
    cardTransparencyRef.current = next
    setCardTransparency(next)
  }

  async function changeAppearanceSize(size) {
    try {
      const saved = indexedSession
        ? await indexedSession.transaction(draft => saveAppearanceSize(size, draft))
        : saveAppearanceSize(size)
      setAppearanceSize(saved)
      setAppearanceError('')
    } catch (error) {
      setAppearanceError(error.message || 'Appearance size could not be saved.')
    }
  }

  async function exportConflictCopy(copy) {
    try {
      if (copy === 'current') {
        downloadBackup(localStorage)
        return
      }
      const copies = await indexedSession.recoveryCopies()
      if (!copies[copy]) throw new Error('No IndexedDB snapshot is available to export.')
      downloadBackup({ getItem: key => copies[copy][key] ?? null })
    } catch (error) {
      setSyncError(`Recovery export failed: ${error.message}`)
    }
  }

  const settingsMenuItems = [
    {
      key: 'themes',
      icon: '◉',
      title: 'Appearance',
      description: 'Themes, fonts, size, and card transparency.'
    },
    {
      key: 'categories',
      icon: '☷',
      title: 'Categories & Payees',
      description: 'Edit categories, stores, and payees.'
    },
    {
      key: 'backup',
      icon: '☁',
      title: 'Backup & Transfer',
      description: 'Export, import, or move your data from another file.'
    },
    {
      key: 'reset',
      icon: '↶',
      title: 'Reset App Data',
      description: 'Clear app data while preserving your account records.'
    },
    {
      key: 'delete',
      icon: '♙',
      title: 'Delete Profile',
      description: 'Permanently delete your profile and associated data.'
    }
  ]

  return (
    <div
      ref={shellRef}
      data-home-transparency={cardTransparency.home === null ? undefined : cardTransparency.home}
      data-other-transparency={cardTransparency.other === null ? undefined : cardTransparency.other}
      className={`app-shell appearance-${appearanceSize} theme-${isManualPreview && !isCustomTheme ? 'manual-preview' : activeTheme.themeId} theme-typography theme-customized${usesManualStyle ? ' theme-manual' : ''}`}
      style={{
      boxSizing: 'border-box',
      color: activeTheme.colors.text,
      fontFamily: 'Arial, sans-serif',
      '--theme-background': themeBackground,
      '--appearance-home-opacity': cardTransparency.home === null ? undefined : `${100 - cardTransparency.home}%`,
      '--appearance-other-opacity': cardTransparency.other === null ? undefined : `${100 - cardTransparency.other}%`,
      '--theme-card': activeTheme.colors.card,
      '--theme-card-surface': themeStyle.cardBackground ?? activeTheme.colors.card,
      '--theme-accent': activeTheme.colors.accent,
      '--theme-text': activeTheme.colors.text,
      '--theme-income-text': themeStyle.transactionIncomeText ?? getIncomeTextColor(activeTheme.colors.card),
      '--theme-income-pending-text': themeStyle.transactionIncomeText ?? getIncomeTextColor(activeTheme.colors.card, activeTheme.colors.accent),
      '--theme-transaction-cleared-bg': themeStyle.clearedTransactionBackground ?? 'transparent',
      '--theme-transaction-uncleared-bg': themeStyle.unclearedTransactionBackground,
      '--theme-transaction-pending-text': themeStyle.transactionPendingText,
      '--theme-secondary-text': themeStyle.secondaryText ?? previewTextColor(activeTheme.colors.card),
      '--theme-muted-text': themeStyle.secondaryText ?? previewTextColor(activeTheme.colors.card),
      '--theme-card-padding': MASTER_LAYOUT.cardPadding,
      '--theme-card-gap': MASTER_LAYOUT.cardGap,
      '--theme-card-border': themeStyle.cardBorder ?? `${activeTheme.colors.accent}66`,
      '--theme-divider': themeStyle.dividerColor ?? `${activeTheme.colors.accent}40`,
      '--theme-border': themeStyle.border ?? `${activeTheme.colors.accent}66`,
      '--theme-heading-font': FONT_STYLES[activeTheme.headingFont].family,
      '--theme-body-font': FONT_STYLES[activeTheme.bodyFont].family,
      '--theme-line-spacing': LINE_SPACING[usesManualStyle ? 'normal' : activeTheme.lineSpacing ?? 'normal'],
      '--theme-radius': MASTER_LAYOUT.cardRadius,
      '--theme-shadow': themeStyle.shadow,
      '--theme-pattern': usesManualStyle ? themeBackgroundImage : isGradientBackground
        ? themeBackground
        : themeStyle.pattern,
      '--theme-pattern-size': usesManualStyle ? themeBackgroundSize : isGradientBackground ? 'auto' : themeStyle.patternSize,
      '--theme-nav': themeNavigation,
      '--theme-nav-text': navigationColors.inactive,
      '--theme-nav-active': navigationColors.active,
      '--theme-button-text': themeStyle.buttonForeground ?? previewTextColor(activeTheme.colors.accent, '#000000', '#FFFFFF'),
      '--theme-modal-text': activeTheme.colors.text,
      '--theme-separator-text': usesManualStyle ? activeTheme.colors.text : themeStyle.separatorText ?? previewTextColor('#F5D6A5'),
      '--theme-status-text': themeStyle.statusText ?? '#304035',
      '--theme-status-success-text': themeStyle.transactionIncomeText ?? '#1D6339',
      '--theme-danger-text': themeStyle.warningText ?? '#8F302D',
      '--theme-page-background-image': themeBackgroundImage,
      '--theme-page-background-size': themeBackgroundSize
    }}
    >
      {usesManualStyle && (
        <style>{`
          body:has(.app-shell.theme-manual)::before {
            background-position: center;
            background-repeat: no-repeat;
          }
          /* Custom cards and controls use the user-selected palette, not legacy defaults. */
          :is(#root, body) .app-shell.theme-manual.theme-customized :is(
            .debt-active-list > button,
            .settings-menu-list > button,
            .theme-picker-page .theme-manual-card,
            .account-overview-card
          ) {
            background: var(--theme-card-surface, var(--theme-card)) !important;
            background-image: none !important;
            border-color: var(--theme-card-border) !important;
            color: var(--theme-text) !important;
          }
          :is(#root, body) .app-shell.theme-manual.theme-customized :is(
            .settings-menu-list > button, .theme-picker-page .theme-manual-card
          ) :is(strong, span):not(.settings-menu-icon, .settings-menu-chevron, .theme-manual-icon) {
            color: var(--theme-text) !important;
          }
          :is(#root, body) .app-shell.theme-manual.theme-customized :is(
            .settings-menu-icon, .settings-appearance-icon, .theme-manual-icon
          ) {
            background: var(--theme-accent) !important;
            color: var(--theme-button-text) !important;
          }
          :is(#root, body) .app-shell.theme-manual.theme-customized .settings-menu-chevron {
            color: var(--theme-accent) !important;
          }
          :is(#root, body) .app-shell.theme-manual.theme-customized :is(
            .settings-appearance-options button[aria-pressed='true'],
            .bills-segmented-control button[aria-pressed='true']
          ) {
            background: var(--theme-accent) !important;
            border-color: var(--theme-accent) !important;
            color: var(--theme-button-text) !important;
          }
          :is(#root, body) .app-shell.theme-manual.theme-customized :is(
            .settings-appearance-options button[aria-pressed='false'],
            .bills-segmented-control button[aria-pressed='false'],
            .manual-wallpaper-upload > button,
            .manual-theme-actions > button:not(.theme-primary-action),
            .saved-theme-actions > button
          ) {
            background: var(--theme-card) !important;
            border-color: var(--theme-card-border) !important;
            color: var(--theme-text) !important;
          }
          :is(#root, body) .app-shell.theme-manual.theme-customized .manual-theme-actions > .theme-primary-action {
            background: var(--theme-accent) !important;
            border-color: var(--theme-accent) !important;
            color: var(--theme-button-text) !important;
          }
          /* Debt detail surfaces and actions use the same custom palette. */
          :is(#root, body) .app-shell.theme-manual.theme-customized [aria-label$=" debt details"] > div:nth-child(2) {
            background: color-mix(in srgb, var(--theme-card) 72%, var(--theme-accent)) !important;
            background-image: none !important;
            color: var(--theme-text) !important;
          }
          :is(#root, body) .app-shell.theme-manual.theme-customized [aria-label$=" debt details"] > div:nth-child(2) * {
            color: var(--theme-text) !important;
          }
          :is(#root, body) .app-shell.theme-manual.theme-customized [aria-label$=" debt details"] div:is(
            [style*="155, 121, 85"], [style*="121, 80, 42"]
          ),
          :is(#root, body) .app-shell.theme-manual.theme-customized .debt-payment-history h3 {
            color: var(--theme-text) !important;
          }
          :is(#root, body) .app-shell.theme-manual.theme-customized button[aria-label="Close debt details"] {
            background: var(--theme-card) !important;
            border-color: var(--theme-card-border) !important;
            color: var(--theme-text) !important;
          }
          :is(#root, body) .app-shell.theme-manual.theme-customized [aria-label$=" debt details"] > button:last-child {
            background: var(--theme-accent) !important;
            border-color: var(--theme-accent) !important;
            color: var(--theme-button-text) !important;
          }
          :is(#root, body) .app-shell.theme-manual.theme-customized [aria-label$=" debt details"] button[style*="110, 154, 114"] {
            background: var(--theme-nav) !important;
            border-color: var(--theme-card-border) !important;
            color: var(--theme-nav-text) !important;
          }
          :is(#root, body) .app-shell.theme-manual main:has(.home-projected-card) > section:not(.debt-active-list):not(.debt-payment-history):not(.page-header):not(.bills-page-header) {
            background: var(--theme-card) !important;
          }
          :is(#root, body) .app-shell.theme-manual main:has(.home-projected-card) > section:is(.home-projected-card, .home-bills-card, .home-debt-card):not(.debt-active-list):not(.debt-payment-history):not(.page-header):not(.bills-page-header),
          :is(#root, body) .app-shell.theme-manual main .home-debt-card {
            background: color-mix(in srgb, var(--theme-card) 65%, transparent) !important;
            background-image: none !important;
            opacity: 1 !important;
            backdrop-filter: none !important;
            -webkit-backdrop-filter: none !important;
          }
        `}</style>
      )}
      <div className="app-scroll">
      {!usesManualStyle && activeTheme.themeId === 'moody-plum' && (
        <span className={`theme-artwork ${activePage === 'Home' ? 'theme-home-floral' : 'theme-interior-floral'}`} aria-hidden="true" />
      )}
      <PendingOperationNotice />
      {indexedSession && syncError && (
        <section role="alert" aria-label="Financial storage recovery">
          <p>Financial data could not be refreshed: {syncError}</p>
          {syncError.includes('Legacy financial data changed') && <>
            <p>Writes are paused because local data differs from the verified IndexedDB snapshot. Export each copy before reviewing; Money Honey will not merge or replace either copy.</p>
            <button type="button" onClick={() => exportConflictCopy('current')}>Export current local data</button>
            <button type="button" onClick={() => exportConflictCopy('original')}>Export original snapshot</button>
            <button type="button" onClick={() => exportConflictCopy('staged')}>Export IndexedDB data</button>
          </>}
        </section>
      )}
{activePage === 'Home' ? (
      <main className={activeTheme.themeId === 'moody-plum' ? 'moody-plum-home' : undefined} style={{ maxWidth: 460, margin: 'auto' }}>
        <ResponsiveText style={{
          margin: '0 0 6px',
          color: '#B87522',
          fontFamily: 'Georgia, serif',
          fontStyle: 'italic',
          textAlign: 'center'
        }}>
          Money, Honey
        </ResponsiveText>

       <img
  src="/money-honey-divider.png"
  alt=""
  className="money-honey-divider"
/>

        <section className="home-projected-card" style={{
          background: '#F5D6A5',
          padding: '16px 18px',
          borderRadius: 16,
          marginBottom: 12
        }}>
          <p style={{ margin: 0, color: '#79502A', fontSize: 11, fontWeight: 'bold', letterSpacing: 0.5 }}>
            PROJECTED BEFORE NEXT PAYDAY
          </p>
          <h2 style={{ fontSize: 32, lineHeight: 1.1, margin: '5px 0 3px', color: '#493320' }}>
            {hasPaycheckForecast
              ? money(paycheckForecast.projectedRemainingFunds)
              : 'Payday unknown'}
          </h2>
          <p style={{ margin: 0, color: '#79502A', fontSize: 12 }}>
            {hasPaycheckForecast
              ? `Current pay period · ${formatForecastDate(paycheckForecast.startDate)} – ${formatForecastDate(paycheckForecast.endDate)}`
              : paycheckForecast.message}
          </p>
        </section>

        <section className="home-bills-card" style={{
          background: '#FFFFFF',
          padding: '14px 16px',
          borderRadius: 16,
          marginBottom: 12
        }}>
          <div style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 8,
            marginBottom: 10
          }}>
            <h2 style={{ margin: 0, fontSize: 18 }}>Bills Before Payday</h2>
          </div>

          {hasPaycheckForecast ? (
            <>
              <p style={{ margin: '0 0 10px', color: '#79502A', fontSize: 11 }}>
                {formatForecastDate(paycheckForecast.startDate)} through {formatForecastDate(paycheckForecast.endDate)}
                {' · '}next paycheck {formatForecastDate(paycheckForecast.nextPayday)}
              </p>
              <div style={{ display: 'grid', gap: 7 }}>
                {[
                  ['Pay-period incoming', paycheckForecast.periodIncoming],
                  ['Pay-period pending (uncleared)', paycheckForecast.pendingOutgoing ? -paycheckForecast.pendingOutgoing : 0],
                  ['Pay-period remaining', paycheckForecast.projectedRemainingFunds]
                ].map(([label, amount]) => (
                  <div key={label} style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    gap: 10,
                    paddingBottom: 5,
                    borderBottom: '1px solid #EEE5D9',
                    color: '#79502A',
                    fontSize: 12
                  }}>
                    <span>{label}</span>
                    <strong style={{
                      color: amount < 0 ? '#9B463E' : '#493320',
                      whiteSpace: 'nowrap',
                      fontVariantNumeric: 'tabular-nums'
                    }}>{money(amount)}</strong>
                  </div>
                ))}
              </div>
              <details style={{ marginTop: 10, color: '#79502A', fontSize: 11 }}>
                <summary style={{ cursor: 'pointer', fontWeight: 'bold' }}>Pay-period activity</summary>
                <div style={{ display: 'grid', gap: 5, marginTop: 8 }}>
                  {paycheckForecast.activity.map(item => (
                    <div key={item.id} style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      gap: 10
                    }}>
                      <span>{formatForecastDate(item.date)} · {item.name} · {item.cleared ? 'Cleared' : 'Uncleared'}</span>
                      <strong style={{
                        color: item.amount < 0 ? '#9B463E' : '#21834B',
                        whiteSpace: 'nowrap'
                      }}>{money(item.amount)}</strong>
                    </div>
                  ))}
                  {!paycheckForecast.activity.length && <span>No activity recorded in this period.</span>}
                </div>
              </details>
            </>
          ) : (
            <p style={{ margin: 0, color: '#79502A', fontSize: 12 }} role="status">
              {paycheckForecast.message}
            </p>
          )}
        </section>

        <button
          type="button"
          className="home-daily-spending-card"
          aria-label="Open daily spending allowance explanation"
          onClick={() => setIsDailyAllowanceOpen(true)}
          style={{
            display: 'block',
            width: '100%',
            border: 'none',
          background: '#FFFFFF',
          padding: '14px 16px',
          borderRadius: 16,
            marginBottom: 12,
            color: '#493320',
            textAlign: 'left',
            cursor: 'pointer',
            transition: 'box-shadow 120ms ease, transform 120ms ease'
          }}
          onMouseDown={event => {
            event.currentTarget.style.transform = 'scale(0.995)'
            event.currentTarget.style.boxShadow = '0 2px 8px rgba(73, 51, 32, 0.12)'
          }}
          onMouseUp={event => {
            event.currentTarget.style.transform = ''
            event.currentTarget.style.boxShadow = ''
          }}
          onMouseLeave={event => {
            event.currentTarget.style.transform = ''
            event.currentTarget.style.boxShadow = ''
          }}
        >
          <h2 style={{ margin: '0 0 10px', fontSize: 18 }}>Daily Spending</h2>
          <div style={{ display: 'grid', gap: 7 }}>
            {[
              ['Average daily spending', dailyValue(dailySpending.averageDailySpending)],
              ['Today’s spending', money(dailySpending.todaySpending)],
              ['Available to spend today', remainingDailyValue]
            ].map(([label, value]) => {
              const row = {
                display: 'flex',
                justifyContent: 'space-between',
                gap: 10,
                color: '#79502A',
                fontSize: 12
              }
              return (
<div key={label} className="home-daily-spending-row" style={row}>
                  <span>{label}</span>
                  <strong style={{
                    color: label === 'Available to spend today' && dailySpending.remainingToday < 0
                      ? '#9B463E'
                      : '#493320',
                    whiteSpace: 'nowrap'
                  }}>{value}</strong>
                </div>
              )
            })}
          </div>
        </button>

        {isDailyAllowanceOpen && (
          <div
            role="presentation"
            onClick={() => setIsDailyAllowanceOpen(false)}
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 20,
              background: 'rgba(73, 51, 32, 0.28)',
              display: 'flex',
              alignItems: 'flex-end'
            }}
          >
            <section
              role="dialog"
              aria-modal="true"
              aria-labelledby="daily-allowance-title"
              onClick={event => event.stopPropagation()}
              style={{
                width: '100%',
                boxSizing: 'border-box',
                padding: '16px 18px 20px',
                borderRadius: '18px 18px 0 0',
                background: '#FFF9EF',
                color: '#493320',
                boxShadow: '0 -6px 24px rgba(73, 51, 32, 0.18)'
              }}
            >
              <h2 id="daily-allowance-title" style={{ margin: '0 0 10px', fontSize: 18 }}>
                Your Daily Allowance
              </h2>
              <div style={{
                marginBottom: 10,
                padding: '13px 15px',
                borderRadius: 12,
                background: '#F6D58A',
                color: '#493320',
                textAlign: 'center'
              }}>
                <div style={{ fontSize: 12, fontWeight: 'bold' }}>Available to spend today</div>
                <strong style={{ display: 'block', marginTop: 4, fontSize: 28 }}>
                  {remainingDailyValue}
                </strong>
              </div>
              <div style={{ display: 'grid', gap: 6, color: '#79502A', fontSize: 12 }}>
                {[
                  ['Available funds', dailySpending.explanation.currentAvailableFunds],
                  ['Expected income over the next 30 days', dailySpending.explanation.expectedIncome],
                  ['Upcoming bills and debt payments', dailySpending.explanation.upcomingBills],
                  ['Protected funds', dailySpending.explanation.protectedFunds]
                ].map(([label, amount]) => amount == null ? null : (
                  <div key={label} style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                    <span>{label}</span>
                    <strong style={{ color: '#493320', whiteSpace: 'nowrap' }}>{money(amount)}</strong>
                  </div>
                ))}
              </div>
              <p style={{ margin: '11px 0', color: '#79502A', fontSize: 12 }}>
                {dailySpending.explanation.limitingConstraint}
              </p>
              <p style={{ margin: '-4px 0 0', color: '#9A7652', fontSize: 11 }}>
                Protected funds are reserved by the forecast, not a separate bank account.
              </p>
              <button
                type="button"
                onClick={() => setIsDailyAllowanceOpen(false)}
                style={{
                  width: '100%',
                  marginTop: 13,
                  padding: '9px 12px',
                  border: 'none',
                  borderRadius: 9,
                  background: '#B87522',
                  color: '#FFFFFF',
                  fontWeight: 'bold',
                  cursor: 'pointer'
                }}
              >
                Close
              </button>
            </section>
          </div>
        )}

        <section className="home-budget-snapshot-card" style={{
          background: '#FFFFFF',
          padding: '14px 16px',
          borderRadius: 16,
          marginBottom: 12
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <h2 style={{ margin: 0, fontSize: 18 }}>Budget Snapshot</h2>
            <button
              type="button"
              onClick={() => setActivePage('Budgets')}
              style={{
                border: 'none',
                background: 'transparent',
                color: '#B87522',
                fontSize: 11,
                cursor: 'pointer',
                padding: 4
              }}
            >
              View Budgets
            </button>
          </div>
          {budgetSettings.mode === 'smart' && !budgetSnapshot.hasBudgets ? (
            <p style={{ margin: '8px 0 0', color: '#79502A', fontSize: 12 }}>
              Smart Budget is learning your spending.
            </p>
          ) : (
            <>
              <div style={{ display: 'grid', gap: 5, marginTop: 8, color: '#79502A', fontSize: 12 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
                  <span>{budgetSettings.mode === 'smart' ? 'Smart Budget' : 'Manual Budget'}</span>
                  <strong style={{ color: '#493320' }}>
                    {budgetSnapshot.hasBudgets ? money(budgetSnapshot.budgetTotal) : 'Not set'}
                  </strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
                  <span>Spent this month</span>
                  <strong style={{ color: '#493320' }}>{money(budgetSnapshot.actualSpending)}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
                  <span>Remaining</span>
                  <strong style={{ color: budgetSnapshot.actualSpending > budgetSnapshot.budgetTotal ? '#9B463E' : '#493320' }}>
                    {budgetSnapshot.hasBudgets
                      ? budgetSnapshot.actualSpending > budgetSnapshot.budgetTotal
                        ? `${money(budgetSnapshot.actualSpending - budgetSnapshot.budgetTotal)} over budget`
                        : money(budgetSnapshot.remaining)
                      : 'Not set'}
                  </strong>
                </div>
              </div>
              {budgetSnapshot.hasBudgets && (
                <div role="progressbar" aria-label="Budget snapshot spending progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={budgetSnapshot.progress} style={{
                  height: 5, marginTop: 8, overflow: 'hidden', borderRadius: 999, background: '#F1EEE9'
                }}>
                  <div style={{ width: `${budgetSnapshot.progress}%`, height: '100%', borderRadius: 999, background: budgetSnapshot.progress >= 100 ? '#9B463E' : '#B87522' }} />
                </div>
              )}
            </>
          )}
        </section>

        <button
          type="button"
          className="home-debt-card"
          onClick={() => setActivePage('Debt')}
          style={{
            display: 'block',
            width: '100%',
            border: 'none',
            background: '#FFFFFF',
            color: '#493320',
            padding: '14px 16px',
            borderRadius: 16,
            textAlign: 'left',
            cursor: 'pointer'
          }}
        >
          <h2 style={{ margin: '0 0 10px', fontSize: 18 }}>Debt Journey</h2>
          <progress value={debtProgress} max="100" style={{ width: '100%' }} />
          <p style={{ margin: '7px 0 0', color: '#79502A', fontSize: 12 }}>
            {activeDebts.length && totalStartingDebt > 0
              ? `${debtProgress}% paid off`
              : 'Set up a debt to track progress'}
          </p>
        </button>

        <p style={{ textAlign: 'center', margin: '18px 0 0', color: '#79502A', fontSize: 12 }}>
          Made with a little buzz and a lot of honey. 🐝
        </p>
        <HomeAddMenu
          onQuickAdd={() => {
            setAccountRequest({ mode: 'quick-add', accountId: getMainAccountId(accountData?.accounts) })
            setActivePage('Accounts')
          }}
          onMainAccount={() => {
            setAccountRequest({ mode: 'register', accountId: getMainAccountId(accountData?.accounts) })
            setActivePage('Accounts')
          }}
        />
      </main>


) : activePage === 'Accounts' ? (
<Accounts
  indexedSession={indexedSession}
  entryRequest={accountRequest}
  onQuickAddFinished={() => {
    setAccountRequest(null)
    setActivePage('Home')
  }}
  editRequest={editRequest}
  onEditConsumed={() => setEditRequest(null)}
  onEditFinished={() => {
    setEditRequest(null)
    setAccountData(indexedSession
      ? loadSavedAccountData(readStorage) ?? { accounts: [], transactions: [] }
      : loadAccountData(startingAccounts, startingTransactions, readStorage))
    setActivePage(editReturnPage)
    setEditReturnPage('Reports')
  }}
/>
) : activePage === 'Bills' ? (
  <Bills indexedSession={indexedSession} />
) : activePage === 'Debt' ? (
  <Debt indexedSession={indexedSession} initialSelectedDebtId={debtReviewId} onReviewConsumed={() => setDebtReviewId(null)} />
) : activePage === 'Settings' ? (
  indexedSession && !['menu', 'backup', 'debt-audit', 'reset', 'delete', 'categories', 'themes', 'manual-theme'].includes(settingsView) ? (
    <main>
      <p role="alert">This settings action is not available in the IndexedDB integration test.</p>
      <button type="button" onClick={() => setSettingsView('menu')}>Back</button>
    </main>
  ) : settingsView === 'categories' ? (
    <Settings
      indexedSession={indexedSession}
      transactions={transactions}
      onTransactionsChange={updateSettingsTransactions}
      onBack={() => {
        setSettingsView('menu')
      }}
    />
  ) : settingsView === 'themes' ? (
    <Themes
      indexedSession={indexedSession}
      onIndexedSave={(saved, preview) => {
        setThemeSettings(saved)
        setThemePreview(current => current === preview ? null : current)
      }}
      settings={themePreview ?? themeSettings}
      onPreview={setThemePreview}
      onManualTheme={() => setSettingsView('manual-theme')}
      appearanceSize={appearanceSize}
      onAppearanceSizeChange={changeAppearanceSize}
      cardTransparency={cardTransparency}
      onCardTransparencyChange={changeCardTransparency}
      appearanceError={appearanceError}
      onSave={settings => {
        const saved = saveThemeSettings(settings)
        setThemeSettings(saved)
        setThemePreview(null)
        return saved
      }}
      onBack={() => {
        setSettingsView('menu')
      }}
    />
  ) : settingsView === 'manual-theme' ? (
    <Themes
      indexedSession={indexedSession}
      onIndexedSave={(saved, preview) => {
        setThemeSettings(saved)
        setThemePreview(current => current === preview ? null : current)
      }}
      settings={themePreview ?? themeSettings}
      onPreview={setThemePreview}
      manualMode
      onSave={settings => {
        const saved = saveThemeSettings(settings)
        setThemeSettings(saved)
        setThemePreview(null)
        return saved
      }}
      onBack={() => {
        setThemePreview(null)
        setSettingsView('themes')
      }}
    />
  ) : settingsView === 'debt-audit' ? (
    <DebtIntegrityAudit
      debts={debts} transactions={transactions} bills={bills} today={today}
      onBack={() => setSettingsView('menu')}
      onReviewDebt={id => { setDebtReviewId(id); setActivePage('Debt') }}
      onReviewTransaction={transaction => {
        setEditReturnPage('Settings')
        setEditRequest({ transactionId: transaction.id, accountId: transaction.accountId })
        setActivePage('Accounts')
      }}
    />
  ) :   settingsView === 'backup' ? (
    <Backup
      indexedSession={indexedSession}
      onBack={() => setSettingsView('menu')}
      onHome={() => {
        setSettingsView('menu')
        setActivePage('Home')
      }}
    />
  ) : settingsView === 'reset' || settingsView === 'delete' ? (
    <DeleteConfirmation
      key={settingsView}
      kind={settingsView}
      indexedSession={indexedSession}
      onBack={() => setSettingsView('menu')}
    />
  ) : settingsView !== 'menu' ? (
    <main style={{ maxWidth: 460, margin: 'auto', paddingBottom: 30 }}>
      <PageHeader backLabel="Settings" onBack={() => setSettingsView('menu')}>
        {settingsMenuItems.find(item => item.key === settingsView)?.title ?? 'Settings'}
      </PageHeader>
      <section style={{
        padding: 16,
        border: '1px solid #E9D6B7',
        borderRadius: 14,
        background: '#FFFFFF',
        color: '#79502A'
      }}>
        <strong style={{ color: '#493320' }}>Coming Soon</strong>
        <p style={{ margin: '7px 0 0', fontSize: 13, lineHeight: 1.5 }}>
          This Settings feature is planned but is not available yet.
        </p>
      </section>
    </main>
  ) : (
    <main className="settings-page" style={{ maxWidth: 460, margin: 'auto', paddingBottom: 30 }}>
      <ResponsiveText style={{ color: '#B87522', fontFamily: 'Georgia, serif', fontStyle: 'italic' }}>Settings</ResponsiveText>
      {indexedSession && integrationNotice && <p role="alert">{integrationNotice}</p>}
      <div className="settings-menu-list" style={{ display: 'grid', gap: 10 }}>
        {settingsMenuItems.map(item => (
          <button
            key={item.key}
            type="button"
            onClick={() => {
              if (indexedSession && !['backup', 'debt-audit', 'reset', 'delete', 'categories', 'themes'].includes(item.key)) {
                setIntegrationNotice('This settings action is not available in the IndexedDB integration test.')
                return
              }
              setIntegrationNotice('')
              if (item.key === 'debt-audit') setAccountData(loadSavedAccountData(readStorage) ?? { accounts: [], transactions: [] })
              setSettingsView(item.key)
            }}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              width: '100%',
              padding: 14,
              border: '1px solid #E9D6B7',
              borderRadius: 14,
              background: '#FFFFFF',
              color: '#493320',
              textAlign: 'left',
              cursor: 'pointer'
            }}
          >
            <span className="settings-menu-icon" aria-hidden="true" style={{
              display: 'grid',
              placeItems: 'center',
              flex: '0 0 34px',
              width: 34,
              height: 34,
              borderRadius: 10,
              background: '#EEF1DF',
              color: '#493320',
              fontSize: 20,
              fontWeight: 'bold'
            }}>
              {item.icon}
            </span>
            <span style={{ flex: 1, minWidth: 0 }}>
              <strong style={{ display: 'block', fontSize: 15 }}>{item.title}</strong>
              <span style={{ display: 'block', marginTop: 3, color: '#79502A', fontSize: 12 }}>
                {item.description}
              </span>
            </span>
            <span className="settings-menu-chevron" aria-hidden="true" style={{ color: '#B87522', fontSize: 20 }}>›</span>
          </button>
        ))}
      </div>
      {!indexedSession && onStartStorageUpgrade && (
        <section className="settings-secure-storage" style={{
          marginTop: 12,
          padding: 14,
          border: '1px solid #E9D6B7',
          borderRadius: 14,
          background: '#FFF8ED',
          color: '#493320'
        }}>
          <strong>Secure storage</strong>
          <p style={{ margin: '5px 0 10px', color: '#79502A', fontSize: 12 }}>
            You can upgrade your existing local data whenever you are ready.
          </p>
          <button type="button" onClick={onStartStorageUpgrade}>Upgrade to secure storage</button>
        </section>
      )}
    </main>
  )
) : activePage === 'Budgets' ? (
  <Budgets
    indexedSession={indexedSession}
    transactions={transactions}
    today={today}
  />
) : activePage === 'Reports' ? (
  <Reports
    storage={readStorage}
    transactions={transactions}
    accounts={accountData?.accounts ?? []}
    today={today}
    cardColor={activeTheme.colors.card}
    onBack={() => setActivePage('More')}
    onEditTransaction={request => {
      setEditRequest(request)
      setActivePage('Accounts')
    }}
  />
) : activePage === 'More' ? (
  <main style={{ maxWidth: 460, margin: 'auto', paddingBottom: 30 }}>
    <ResponsiveText style={{ color: '#B87522', fontFamily: 'Georgia, serif', fontStyle: 'italic' }}>More</ResponsiveText>
    <button
      type="button"
      onClick={() => {
        setSettingsView('menu')
        setActivePage('Settings')
      }}
      style={{
        width: '100%',
        padding: 16,
        border: '1px solid #E9D6B7',
        borderRadius: 14,
        background: '#FFFFFF',
        color: '#493320',
        textAlign: 'left',
        fontSize: 15,
        cursor: 'pointer'
      }}
    >
      Settings
      <span style={{ float: 'right', color: '#B87522' }}>›</span>
    </button>
    <button
      type="button"
      onClick={() => setActivePage('Reports')}
      style={{
        width: '100%',
        marginTop: 10,
        padding: 16,
        border: '1px solid #E9D6B7',
        borderRadius: 14,
        background: '#FFFFFF',
        color: '#493320',
        textAlign: 'left',
        fontSize: 15,
        cursor: 'pointer'
      }}
    >
      Reports
      <span style={{ float: 'right', color: '#B87522' }}>›</span>
    </button>
    <section style={{
      marginTop: 10,
      padding: 14,
      border: '1px solid #E9D6B7',
      borderRadius: 14,
      background: '#FFF8ED',
      color: '#79502A'
    }}>
      <h2 style={{
        display: 'flex',
        alignItems: 'center',
        gap: 7,
        margin: '0 0 8px',
        color: '#493320',
        fontSize: 15
      }}>
        <span aria-hidden="true" style={{ color: '#B87522' }}>ⓘ</span>
        Financial Disclaimer
      </h2>
      <p style={{ margin: 0, fontSize: 11, lineHeight: 1.5 }}>
        Money Honey&apos;s financial forecasts, daily spending allowances, Smart Budgets, and automated suggestions are estimates based on the information you enter.
      </p>
      <p style={{ margin: '8px 0 0', fontSize: 11, lineHeight: 1.5 }}>
        Actual balances, payments, and expenses may differ. Predictions may improve as you use the app and build a more complete financial history, but accuracy is never guaranteed.
      </p>
      <p style={{ margin: '8px 0 0', fontSize: 11, lineHeight: 1.5 }}>
        Always verify important financial decisions against your bank accounts and actual bills.
      </p>
      <p style={{ margin: '10px 0 0', color: '#9A7652', fontSize: 10, lineHeight: 1.45 }}>
        Money Honey does not verify your balances or transactions with your bank.
      </p>
    </section>
  </main>
) : null}
      </div>

<UpdateNotice />
<div className="app-navigation-dock">
<nav ref={navRef} style={{
  zIndex: 15,
  display: 'flex',
  justifyContent: 'space-around',
  alignItems: 'center',
  background: '#FFF3DF',
  borderTop: '1px solid #E9D6B7',
  borderRadius: 18,
  padding: '16px 8px',
  marginTop: 0,
  gap: 4,
  fontFamily: 'Arial, sans-serif'
}}>
  {[
    ['🏠', 'Home'],
    ['💰', 'Accounts'],
    ['📅', 'Bills'],
    ['📊', 'Budgets'],
    ['💳', 'Debt'],
    ['⚙️', 'More']
  ].map(([symbol, label]) => (
<div
  key={label}
  className={activePage === label ? 'theme-nav-item-active' : 'theme-nav-item'}
  onClick={() => {
    setAccountRequest(null)
    setDebtReviewId(null)
    setActivePage(label)
  }}
  style={{
      flex: 1,
      textAlign: 'center',
      fontSize: 12,
      cursor: 'pointer',
      fontWeight: activePage === label ? 'bold' : 'normal'
    }}>
      <div style={{ fontSize: 22, marginBottom: 4 }}>
        {symbol}
      </div>
      {label}
    </div>
  ))}
</nav>
</div>

    </div>
  )
}

function inspectFinancialStorage(storage = localStorage) {
  const debtReport = inspectDebtStorage(storage)
  if (debtReport) return debtReport
  for (const [key, label, load] of [
    [ACCOUNT_STORAGE_KEY, 'Account', () => loadSavedAccountData(storage)],
    [BILL_STORAGE_KEY, 'Bill and income', () => loadBillData([], storage)],
    [PAY_SCHEDULE_STORAGE_KEY, 'Pay schedule', () => loadPaySchedule(storage)]
  ]) {
    const raw = storage.getItem(key)
    if (raw === null) continue
    try {
      load()
    } catch (error) {
      return { label, message: error.message, records: [], raw }
    }
  }
  return null
}

export default function App({ indexedSession = null, onStartStorageUpgrade = null } = {}) {
  const readStorage = indexedSession?.storage ?? localStorage
  const [report, setReport] = useState(() => inspectFinancialStorage(readStorage))
  useEffect(() => {
    const refresh = () => setReport(inspectFinancialStorage(readStorage))
    window.addEventListener('storage', refresh)
    window.addEventListener('money-honey-debts-updated', refresh)
    window.addEventListener('money-honey-accounts-updated', refresh)
    window.addEventListener('money-honey-bills-updated', refresh)
    window.addEventListener('money-honey-pay-schedule-updated', refresh)
    return () => {
      window.removeEventListener('storage', refresh)
      window.removeEventListener('money-honey-debts-updated', refresh)
      window.removeEventListener('money-honey-accounts-updated', refresh)
      window.removeEventListener('money-honey-bills-updated', refresh)
      window.removeEventListener('money-honey-pay-schedule-updated', refresh)
    }
  }, [readStorage])
  return report
    ? <DebtStorageReview report={report} storage={readStorage} onRetry={() => setReport(inspectFinancialStorage(readStorage))} />
    : <MainApp indexedSession={indexedSession} onStartStorageUpgrade={onStartStorageUpgrade} />
}
