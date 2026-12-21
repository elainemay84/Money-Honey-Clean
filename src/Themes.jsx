import { useEffect, useRef, useState } from 'react'
import {
  FONT_STYLES,
  getDefaultThemeSettings,
  getThemeStyle,
  loadCustomThemes,
  previewTextColor,
  saveCustomThemes,
  saveThemeSettings,
  CUSTOM_THEME_STORAGE_KEY,
  THEME_STORAGE_KEY,
  THEME_PRESETS
} from './themeData.js'
import PageHeader from './PageHeader'

const field = {
  padding: 9,
  borderRadius: 9,
  border: '1px solid #E9D6B7',
  minWidth: 0,
  background: '#FFFFFF'
}

const colorNames = [
  ['background', 'Background'],
  ['accent', 'Accent'],
  ['tabs', 'Tabs'],
  ['card', 'Cards'],
  ['text', 'Text']
]

const backgroundDirections = [
  ['left-to-right', 'Left to Right'],
  ['top-to-bottom', 'Top to Bottom'],
  ['diagonal', 'Diagonal']
]

function FontPicker({ label, value, onChange }) {
  const [isOpen, setIsOpen] = useState(false)
  const [query, setQuery] = useState('')
  const pickerRef = useRef(null)
  const selectedFont = FONT_STYLES[value] ?? FONT_STYLES.modernSans
  const fonts = Object.entries(FONT_STYLES).filter(([, font]) =>
    font.label.toLowerCase().includes(query.trim().toLowerCase())
  )

  useEffect(() => {
    function closePicker(event) {
      if (!pickerRef.current?.contains(event.target)) setIsOpen(false)
    }

    function closeOnEscape(event) {
      if (event.key === 'Escape') setIsOpen(false)
    }

    document.addEventListener('mousedown', closePicker)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('mousedown', closePicker)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [])

  function chooseFont(fontValue) {
    onChange(fontValue)
    setIsOpen(false)
    setQuery('')
  }

  return (
    <label className="font-picker-field">
      {label}
      <span ref={pickerRef} className="font-picker">
        <button
          type="button"
          className="font-picker-trigger"
          aria-haspopup="listbox"
          aria-expanded={isOpen}
          onClick={() => setIsOpen(open => !open)}
          style={{ fontFamily: selectedFont.family }}
        >
          <span>{selectedFont.label}</span>
          <span aria-hidden="true">⌄</span>
        </button>
        {isOpen && (
          <span className="font-picker-menu" role="listbox" aria-label={`${label} options`}>
            <input
              type="search"
              aria-label={`Search ${label.toLowerCase()}s`}
              placeholder="Search fonts"
              value={query}
              onChange={event => setQuery(event.target.value)}
              className="font-picker-search"
              autoFocus
            />
            <span className="font-picker-options">
              {fonts.length ? fonts.map(([fontValue, font]) => (
                <button
                  key={fontValue}
                  type="button"
                  role="option"
                  aria-selected={value === fontValue}
                  className="font-picker-option"
                  onClick={() => chooseFont(fontValue)}
                  style={{ fontFamily: font.family }}
                >
                  <span>{font.label}</span>
                  {value === fontValue && <span aria-label="Selected">✓</span>}
                </button>
              )) : (
                <span className="font-picker-empty">No fonts found</span>
              )}
            </span>
          </span>
        )}
      </span>
    </label>
  )
}

function colorsFor(settings) {
  return {
    background: settings.colors.background,
    glow: settings.colors.glow ?? settings.colors.background,
    accent: settings.colors.accent,
    tabs: settings.colors.tabs ?? settings.colors.accent,
    card: settings.colors.card,
    text: settings.colors.text
  }
}

function backgroundStyleFor(settings) {
  const saved = settings.backgroundStyle
  if (saved?.type === 'image') {
    return {
      type: 'image',
      color1: settings.colors.background,
      color2: settings.colors.background,
      direction: 'diagonal',
      homeImage: saved.homeImage ?? '',
      interiorImage: saved.interiorImage ?? '',
      useSameImage: saved.useSameImage ?? false,
      homeOpacity: imageOpacity(saved.homeOpacity),
      interiorOpacity: imageOpacity(saved.interiorOpacity)
    }
  }
  if (saved?.type === 'gradient') {
    return {
      type: 'gradient',
      color1: saved.color1 ?? settings.colors.background,
      color2: saved.color2 ?? settings.colors.background,
      direction: saved.direction ?? 'diagonal'
    }
  }
  return {
    type: 'solid',
    color1: settings.colors.background,
    color2: settings.colors.background,
    direction: 'diagonal'
  }
}

function imageOpacity(value) {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0, Math.min(100, value))
    : 100
}

// Keep photos small enough for the existing theme storage and backups.
async function resizeWallpaper(file) {
  if (!file || (file.type && !file.type.startsWith('image/'))) {
    throw new Error('Please select an image file.')
  }
  const objectUrl = URL.createObjectURL(file)
  try {
    const image = new Image()
    await new Promise((resolve, reject) => {
      image.onload = resolve
      image.onerror = () => reject(new Error('This photo could not be opened. Try a JPG, PNG or WebP.'))
      image.src = objectUrl
    })
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')
    if (!ctx || !image.naturalWidth || !image.naturalHeight) {
      throw new Error('This photo could not be processed.')
    }
    for (const limit of [1600, 1200, 900, 600]) {
      const scale = Math.min(1, limit / Math.max(image.naturalWidth, image.naturalHeight))
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
      ctx.fillStyle = '#FFFFFF'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
      for (const quality of [0.85, 0.7, 0.55, 0.4]) {
        const result = canvas.toDataURL('image/jpeg', quality)
        if (result.startsWith('data:image/jpeg;') && result.length <= 220000) return result
      }
    }
    throw new Error('This photo is too large. Please try a smaller image.')
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}

function WallpaperUpload({ label, image, onChoose, onRemove, busy }) {
  return (
    <div className="manual-wallpaper-upload" style={{ minWidth: 0, display: 'grid', gap: 5 }}>
      <label style={{
        position: 'relative', display: 'grid', gap: 4, placeItems: 'center',
        padding: 8, minHeight: 105, border: '1px dashed currentColor', borderRadius: 12,
        textAlign: 'center', overflow: 'hidden', cursor: busy ? 'wait' : 'pointer'
      }}>
        {image
          ? <img src={image} alt="" style={{ width: '100%', height: 70, objectFit: 'cover', borderRadius: 7 }} />
          : <span aria-hidden="true" style={{ fontSize: 24, lineHeight: 1 }}>＋</span>}
        <strong style={{ fontSize: 12 }}>{label}</strong>
        <span style={{ fontSize: 10 }}>{image ? 'Replace photo' : 'Choose photo'}</span>
        <input
          type="file"
          accept="image/*"
          aria-label={label}
          disabled={busy}
          onChange={event => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) onChoose(file)
          }}
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', opacity: 0, cursor: 'pointer' }}
        />
      </label>
      {image && <button type="button" disabled={busy} onClick={onRemove} style={{ ...field, fontSize: 11, color: 'inherit' }}>Remove photo</button>}
    </div>
  )
}

function WallpaperOpacity({ label, value, onChange }) {
  return (
    <label className="manual-wallpaper-opacity" style={{ display: 'grid', gap: 4, textAlign: 'left', fontSize: 12 }}>
      <span style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
        <strong>{label}</strong><span>{value}%</span>
      </span>
      <input type="range" min="0" max="100" step="5" value={value}
        aria-label={label} onChange={event => onChange(Number(event.target.value))}
        style={{ width: '100%', accentColor: 'var(--theme-accent)' }} />
      <span style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10 }}>
        <span>Transparent</span><span>Fully visible</span>
      </span>
    </label>
  )
}

function ManualThemePreview({ settings, background, colors }) {
  const [page, setPage] = useState('Home')
  const isHome = page === 'Home'
  const photo = isHome || background.useSameImage ? background.homeImage : background.interiorImage
  const opacity = isHome ? background.homeOpacity : background.interiorOpacity
  const gradientDirection = { 'left-to-right': 'to right', 'top-to-bottom': 'to bottom', diagonal: '135deg' }
  const surface = background.type === 'gradient'
    ? `linear-gradient(${gradientDirection[background.direction] ?? '135deg'}, ${background.color1}, ${background.color2})`
    : colors.background
  const textColor = colors.text
  const heading = FONT_STYLES[settings.headingFont]?.family ?? FONT_STYLES.classicSerif.family
  const body = FONT_STYLES[settings.bodyFont]?.family ?? FONT_STYLES.modernSans.family
  return (
    <div className="manual-theme-live-preview" style={{ display: 'grid', gap: 7, textAlign: 'left' }}>
      <style>{`
        #root .app-shell.theme-customized .manual-theme-editor [data-manual-preview-color][data-manual-preview-color],
        #root .app-shell.theme-customized .manual-theme-editor [data-manual-preview-color][data-manual-preview-color] :is(span, strong) {
          color: var(--manual-preview-color) !important;
        }
        #root .app-shell.theme-customized .manual-theme-editor [data-manual-preview-font][data-manual-preview-font] {
          font-family: var(--manual-preview-font) !important;
        }
      `}</style>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <strong style={{ fontSize: 12 }}>Live Preview</strong>
        <div style={{ display: 'flex', gap: 4 }}>
          {['Home', 'Interior'].map(name => (
            <button key={name} type="button" aria-pressed={page === name} onClick={() => setPage(name)} data-manual-preview-color
              style={{ ...field, padding: '5px 8px', fontSize: 11, background: page === name ? colors.accent : colors.card, '--manual-preview-color': previewTextColor(page === name ? colors.accent : colors.card) }}>
              {name}
            </button>
          ))}
        </div>
      </div>
      <div style={{ position: 'relative', isolation: 'isolate', overflow: 'hidden', borderRadius: 12, background: surface, padding: 12, display: 'grid', gap: 8, fontFamily: body }}>
        {background.type === 'image' && photo && (
          <img src={photo} alt="" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', opacity: imageOpacity(opacity) / 100, zIndex: -1, pointerEvents: 'none' }} />
        )}
        <strong data-manual-preview-color data-manual-preview-font style={{ '--manual-preview-font': heading, '--manual-preview-color': textColor, fontSize: 19, textAlign: 'center', textShadow: '0 1px 4px rgba(0,0,0,.25)' }}>
          {isHome ? 'Money, Honey' : 'Accounts'}
        </strong>
        <div data-manual-preview-color data-manual-preview-font style={{ background: colors.card, '--manual-preview-color': textColor, '--manual-preview-font': body, padding: 11, borderRadius: 9, fontSize: 12, fontWeight: 'bold' }}>
          {isHome ? 'Account Balance' : 'Account Details'}
        </div>
        <div data-manual-preview-color data-manual-preview-font style={{ background: isHome ? `color-mix(in srgb, ${colors.card} 65%, transparent)` : colors.card, '--manual-preview-color': textColor, '--manual-preview-font': body, padding: 11, borderRadius: 9, fontSize: 12, fontWeight: 'bold' }}>
          {isHome ? 'Debt Journey' : 'Recent Transactions'}
        </div>
        <div data-manual-preview-color style={{ display: 'flex', justifyContent: 'space-around', gap: 3, padding: 7, borderRadius: 8, background: colors.tabs, '--manual-preview-color': previewTextColor(colors.tabs), fontSize: 10 }}>
          <span>Home</span><span>Accounts</span><span>Bills</span><span>Debt</span>
        </div>
      </div>
    </div>
  )
}

function CollectionIcon({ name, filled = false, size = 19 }) {
  const common = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' }
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" style={{ flexShrink: 0 }} {...common}>
      {name === 'heart' && <path fill={filled ? 'currentColor' : 'none'} d="M20.8 8.6c0 4.1-8.8 9.6-8.8 9.6S3.2 12.7 3.2 8.6a4.7 4.7 0 0 1 8.8-2.3 4.7 4.7 0 0 1 8.8 2.3Z" />}
      {name === 'palette' && <><path d="M12 3a9 9 0 1 0 0 18h1.3a2.2 2.2 0 0 0 1.5-3.8 1.4 1.4 0 0 1 1-2.4H18A3 3 0 0 0 21 12a9 9 0 0 0-9-9Z" /><circle cx="7.5" cy="10" r=".8" /><circle cx="10.5" cy="6.8" r=".8" /><circle cx="15" cy="7.5" r=".8" /><circle cx="6.9" cy="14.8" r=".8" /></>}
      {name === 'gift' && <><rect x="3" y="8" width="18" height="5" rx="1" /><path d="M5 13v8h14v-8M12 8v13M12 8H8a3 3 0 1 1 3-3l1 3Zm0 0h4a3 3 0 1 0-3-3l-1 3Z" /></>}
      {name === 'brush' && <><path d="m13 11 6-8a1.5 1.5 0 0 1 2 2l-6 8M10 10l5 5M11 13c-4-2-6 0-6 3 0 2-1 3-2 4 4 1 8 0 9-3 0-1 0-3-1-4Z" /></>}
      {name === 'chevron-down' && <path d="m6 9 6 6 6-6" />}
      {name === 'chevron-up' && <path d="m6 15 6-6 6 6" />}
    </svg>
  )
}

const FAVORITE_THEME_KEY = 'money-honey-favorite-theme-ids'

function loadFavoriteThemeIds() {
  try {
    const value = JSON.parse(localStorage.getItem(FAVORITE_THEME_KEY) ?? '[]')
    return Array.isArray(value) ? [...new Set(value.filter(id => typeof id === 'string'))] : []
  } catch {
    return []
  }
}

function TransparencySlider({ id, label, value, fallback, onCommit }) {
  const [draft, setDraft] = useState(value ?? fallback)
  const pending = useRef(null)
  const timer = useRef(null)
  const commitRef = useRef(onCommit)
  commitRef.current = onCommit

  useEffect(() => {
    if (pending.current === null) setDraft(value ?? fallback)
  }, [value, fallback])

  function commit() {
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = null
    if (pending.current === null) return
    const next = pending.current
    pending.current = null
    commitRef.current(next)
  }

  useEffect(() => () => {
    if (timer.current !== null) window.clearTimeout(timer.current)
  }, [])

  return (
    <div className="appearance-transparency-control">
      <div className="appearance-transparency-label">
        <label htmlFor={id}>{label}</label>
        <output htmlFor={id}>{value === null && pending.current === null ? 'Theme default' : `${draft}%`}</output>
      </div>
      <input
        id={id}
        type="range"
        min={0}
        max={60}
        step={5}
        value={draft}
        aria-valuetext={value === null && pending.current === null ? 'Theme default' : `${draft}% transparent`}
        onChange={event => {
          const next = Number(event.target.value)
          pending.current = next
          setDraft(next)
          if (timer.current !== null) window.clearTimeout(timer.current)
          // Also supports keyboard and assistive technology changes without pointer events.
          timer.current = window.setTimeout(commit, 200)
        }}
        onPointerUp={commit}
        onPointerCancel={commit}
        onKeyUp={commit}
        onBlur={commit}
      />
      <div className="appearance-transparency-endpoints" aria-hidden="true">
        <span>Solid</span><span>More transparent</span>
      </div>
    </div>
  )
}

export default function Themes({
  settings,
  onPreview,
  onSave,
  onBack,
  onManualTheme,
  manualMode = false,
  indexedSession = null,
  onIndexedSave,
  appearanceSize = 'medium',
  onAppearanceSizeChange = () => {},
  cardTransparency = { home: null, other: null },
  onCardTransparencyChange = () => {},
  appearanceError = ''
}) {
  const storage = indexedSession?.storage ?? localStorage
  const [customThemes, setCustomThemes] = useState(() => loadCustomThemes(storage))
  const [favoriteIds, setFavoriteIds] = useState(loadFavoriteThemeIds)
  const [openCollections, setOpenCollections] = useState({})
  function toggleFavorite(id) {
    const next = favoriteIds.includes(id)
      ? favoriteIds.filter(value => value !== id)
      : [...favoriteIds, id]
    setFavoriteIds(next)
    try {
      localStorage.setItem(FAVORITE_THEME_KEY, JSON.stringify(next))
    } catch {
      // Keep favorites available for this session even if browser storage is unavailable.
    }
  }
  function toggleCollection(id) {
    setOpenCollections(previous => ({ ...previous, [id]: !previous[id] }))
  }

  const initialSnapshot = useRef(indexedSession
    ? [storage.getItem(THEME_STORAGE_KEY), storage.getItem(CUSTOM_THEME_STORAGE_KEY)]
    : null)
  const saving = useRef(false)
  const [customName, setCustomName] = useState('')
  const [editingCustomId, setEditingCustomId] = useState(null)
  // A blank editor is independent of the theme that is saved and applied.
  const createDraft = (paletteSource = settings) => ({
    ...getDefaultThemeSettings(),
    colors: colorsFor(paletteSource),
    backgroundStyle: undefined
  })
  const [freshDraft, setFreshDraft] = useState(() =>
    settings.themeId.startsWith('custom-') ? createDraft() : null
  )
  const [previewRevision, setPreviewRevision] = useState(0)
  const editorSettings = manualMode && freshDraft ? freshDraft : settings
  const [statusMessage, setStatusMessage] = useState('')
  const [saveError, setSaveError] = useState('')
  const [isSaving, setIsSaving] = useState(false)
  const [gradientExpanded, setGradientExpanded] = useState(false)
  const [isUploading, setIsUploading] = useState(false)
  const uploading = useRef(false)
  const editorColors = colorsFor(editorSettings)
  const editorBackground = backgroundStyleFor(editorSettings)

  function resetEditor(paletteSource = settings) {
    setCustomName('')
    setEditingCustomId(null)
    setFreshDraft(createDraft(paletteSource))
    setGradientExpanded(false)
    setPreviewRevision(previous => previous + 1)
  }

  function previewDraft(nextSettings) {
    setFreshDraft(null)
    onPreview(nextSettings)
  }

  useEffect(() => {
    if (!statusMessage) return undefined
    const timer = window.setTimeout(() => setStatusMessage(''), 6500)
    return () => window.clearTimeout(timer)
  }, [statusMessage])

  function commitTheme(settingsToSave, nextThemes, onSuccess = () => {}, preview = settings) {
    if (!indexedSession) {
      let savedList = false
      try {
        setSaveError('')
        if (nextThemes) {
          saveCustomThemes(nextThemes, storage)
          setCustomThemes(nextThemes)
          savedList = true
        }
        if (settingsToSave) onSave(settingsToSave)
        onSuccess()
        if (settingsToSave) setStatusMessage('Theme saved!')
      } catch (error) {
        const message = error.name === 'QuotaExceededError'
          ? 'Theme storage is full. Try smaller photos or remove an unused custom theme.'
          : error.message || 'This theme could not be saved.'
        setSaveError(savedList && settingsToSave
          ? 'Saved in My Saved Themes, but could not apply it. ' + message
          : message)
      }
      return
    }
    return commitIndexedTheme(settingsToSave, nextThemes, onSuccess, preview)
  }

  async function commitIndexedTheme(settingsToSave, nextThemes, onSuccess, preview) {
    if (saving.current) return
    saving.current = true
    setIsSaving(true)
    setSaveError('')
    try {
      const saved = await indexedSession.transaction(draft => {
        const current = [draft.getItem(THEME_STORAGE_KEY), draft.getItem(CUSTOM_THEME_STORAGE_KEY)]
        if (JSON.stringify(current) !== JSON.stringify(initialSnapshot.current)) {
          throw new Error('Theme settings changed. Reopen this screen before saving.')
        }
        if (nextThemes) saveCustomThemes(nextThemes, draft)
        const result = settingsToSave ? saveThemeSettings(settingsToSave, draft) : null
        return { result, snapshot: [draft.getItem(THEME_STORAGE_KEY), draft.getItem(CUSTOM_THEME_STORAGE_KEY)] }
      })
      initialSnapshot.current = saved.snapshot
      if (nextThemes) setCustomThemes(nextThemes)
      if (saved.result) onIndexedSave(saved.result, preview)
      onSuccess()
      if (settingsToSave) setStatusMessage('Theme saved!')
    } catch (error) {
      setSaveError(error.name === 'QuotaExceededError'
        ? 'Theme storage is full. Try smaller photos or remove an unused custom theme.'
        : error.message || 'This theme could not be saved.')
    } finally {
      saving.current = false
      setIsSaving(false)
    }
  }

  function chooseTheme(theme) {
    const nextSettings = {
      ...settings,
      themeId: theme.id,
      headingFont: theme.headingFont,
      bodyFont: theme.bodyFont,
      appFont: theme.bodyFont,
      lineSpacing: theme.lineSpacing ?? 'normal',
      backgroundStyle: undefined,
      colors: colorsFor({ colors: theme.colors })
    }
    setFreshDraft(null)
    onPreview(nextSettings)
    commitTheme(nextSettings, null, () => {
      setEditingCustomId(theme.id.startsWith('custom-') ? theme.id : null)
      setCustomName(theme.id.startsWith('custom-') ? theme.name : '')
    }, nextSettings)
  }

  function updateColor(key, value) {
    previewDraft({ ...editorSettings, colors: { ...editorColors, [key]: value } })
  }

  async function uploadWallpaper(key, file) {
    if (uploading.current) return
    uploading.current = true
    setIsUploading(true)
    setSaveError('')
    try {
      const photo = await resizeWallpaper(file)
      updateBackground({ ...editorBackground, [key]: photo })
    } catch (error) {
      setSaveError(error.message || 'This photo could not be uploaded.')
    } finally {
      uploading.current = false
      setIsUploading(false)
    }
  }

  function updateBackground(nextBackground) {
    previewDraft({
      ...editorSettings,
      backgroundStyle: nextBackground,
      colors: { ...editorColors, background: nextBackground.color1 }
    })
  }

  function saveAsNew() {
    setStatusMessage('')
    setSaveError('')
    const name = customName.trim()
    if (uploading.current) return
    if (!name) {
      setSaveError('Enter a custom theme name at the top before saving.')
      return
    }
    const customTheme = {
      id: `custom-${Date.now()}`,
      name,
      description: 'Custom theme',
      headingFont: editorSettings.headingFont ?? editorSettings.appFont ?? editorSettings.bodyFont,
      bodyFont: editorSettings.bodyFont ?? editorSettings.appFont,
      appFont: editorSettings.appFont ?? editorSettings.bodyFont,
      lineSpacing: 'normal',
      backgroundStyle: editorBackground,
      colors: editorColors
    }
    const nextThemes = [...customThemes, customTheme]
    commitTheme({ ...customTheme, themeId: customTheme.id }, nextThemes, () => resetEditor(customTheme))
  }

  function updateSelected() {
    setStatusMessage('')
    setSaveError('')
    if (!editingCustomId || uploading.current) return
    const existing = customThemes.find(theme => theme.id === editingCustomId)
    if (!existing) return
    const updated = {
      ...existing,
      name: customName.trim() || existing.name,
      headingFont: editorSettings.headingFont ?? editorSettings.appFont ?? editorSettings.bodyFont,
      bodyFont: editorSettings.bodyFont ?? editorSettings.appFont,
      appFont: editorSettings.appFont ?? editorSettings.bodyFont,
      lineSpacing: 'normal',
      backgroundStyle: editorBackground,
      colors: editorColors
    }
    const nextThemes = customThemes.map(theme => theme.id === editingCustomId ? updated : theme)
    commitTheme({ ...updated, themeId: updated.id }, nextThemes, () => resetEditor(updated))
  }

  function editCustomTheme(theme) {
    setEditingCustomId(theme.id)
    setCustomName(theme.name)
    setStatusMessage('')
    setSaveError('')
    setPreviewRevision(previous => previous + 1)
    previewDraft({
      ...settings,
      ...theme,
      themeId: theme.id,
      headingFont: theme.headingFont ?? settings.headingFont,
      bodyFont: theme.bodyFont ?? theme.appFont ?? settings.bodyFont,
      lineSpacing: 'normal',
      backgroundStyle: backgroundStyleFor(theme),
      colors: colorsFor(theme)
    })
  }

  function applyCustomTheme(theme) {
    const appliedTheme = {
      ...settings,
      ...theme,
      themeId: theme.id,
      headingFont: theme.headingFont ?? settings.headingFont,
      bodyFont: theme.bodyFont ?? theme.appFont ?? settings.bodyFont,
      appFont: theme.appFont ?? theme.bodyFont,
      lineSpacing: 'normal',
      backgroundStyle: backgroundStyleFor(theme),
      colors: colorsFor(theme)
    }
    onPreview(appliedTheme)
    commitTheme(appliedTheme, null, () => resetEditor(appliedTheme), appliedTheme)
  }

  function deleteCustomTheme(theme) {
    if (!window.confirm(`Delete ${theme.name}?`)) return
    const nextThemes = customThemes.filter(item => item.id !== theme.id)
    if (settings.themeId === theme.id) {
      const fallback = {
        ...THEME_PRESETS[0],
        appFont: THEME_PRESETS[0].bodyFont,
        lineSpacing: 'normal',
        backgroundStyle: undefined,
        colors: colorsFor(THEME_PRESETS[0])
      }
      commitTheme(fallback, nextThemes, () => resetEditor(fallback))
    } else if (editingCustomId === theme.id) {
      commitTheme(null, nextThemes, resetEditor)
    } else commitTheme(null, nextThemes)
  }

  return (
    <main className={manualMode ? undefined : 'appearance-page'} inert={isSaving || isUploading || undefined} aria-busy={isSaving || isUploading || undefined} style={{ maxWidth: 460, margin: 'auto', paddingBottom: 30 }}>
      {!manualMode && saveError && <p role="alert">{saveError}</p>}
      <PageHeader
        className={manualMode ? 'manual-theme-header' : 'themes-page-header'}
        backLabel={manualMode ? 'Appearance' : 'Settings'}
        onBack={onBack}
      >
        {manualMode ? 'Manual Theme' : 'Appearance'}
      </PageHeader>

      {!manualMode && (
        <>
          {appearanceError && <p role="alert">{appearanceError}</p>}
      <section className="appearance-size-panel" aria-labelledby="appearance-size-heading" style={{
        marginBottom: 12,
        padding: 14,
        border: '1px solid #E9D6B7',
        borderRadius: 14,
        background: '#FFFFFF',
        color: '#493320'
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span className="settings-appearance-icon" aria-hidden="true" style={{
            display: 'grid',
            placeItems: 'center',
            width: 34,
            height: 34,
            borderRadius: 10,
            background: '#EEF1DF',
            color: '#493320',
            fontSize: 20,
            fontWeight: 'bold'
          }}>T</span>
          <div>
            <h2 id="appearance-size-heading" style={{ margin: 0, fontSize: 17 }}>Appearance Size</h2>
            <p style={{ margin: '2px 0 0', color: '#79502A', fontSize: 12 }}>
              Make everything smaller or larger.
            </p>
          </div>
        </div>
        <div className="settings-appearance-options" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, marginTop: 12 }}>
          {[
            ['small', 'Small'],
            ['medium', 'Medium'],
            ['large', 'Large']
          ].map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={appearanceSize === value}
              onClick={() => onAppearanceSizeChange(value)}
              style={{
                minHeight: 44,
                padding: '9px 8px',
                border: `1px solid ${appearanceSize === value ? '#8FA06C' : '#E9D6B7'}`,
                borderRadius: 9,
                background: appearanceSize === value ? '#8FA06C' : '#FFFFFF',
                color: appearanceSize === value ? '#1F291A' : '#79502A',
                fontSize: 12,
                fontWeight: 'bold',
                cursor: 'pointer'
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </section>

          <section className="card-transparency-panel" aria-labelledby="card-transparency-heading" style={{ padding: 14, borderRadius: 14, marginBottom: 12 }}>
            <h2 id="card-transparency-heading" style={{ margin: '0 0 12px', fontSize: 17 }}>Card Transparency</h2>
            <TransparencySlider
              id="home-card-transparency"
              label="Translucent Home Cards"
              value={cardTransparency.home}
              fallback={settings.themeId === 'plain-jane' ? 0 : settings.themeId === 'sweater-weather' ? 20 : settings.themeId === 'witching-hour' ? 30 : settings.themeId === 'cherry-cola' ? 45 : 35}
              onCommit={home => onCardTransparencyChange({ home })}
            />
            <TransparencySlider
              id="other-card-transparency"
              label="Remaining Cards"
              value={cardTransparency.other}
              fallback={0}
              onCommit={other => onCardTransparencyChange({ other })}
            />
            <button
              type="button"
              className="appearance-reset-transparency"
              onClick={() => onCardTransparencyChange({ home: null, other: null })}
              style={{ width: '100%', minHeight: 40, marginTop: 10 }}
            >
              Reset to Theme Defaults
            </button>
          </section>
        </>
      )}

      {!manualMode && (
      <section className="theme-picker-page" style={{ background: '#FFFFFF', padding: 14, borderRadius: 16, marginBottom: 12 }}>
        <style>{`
          #root .app-shell .theme-picker-page .theme-collection {
            border-bottom: 1px solid var(--theme-divider, #E9D6B7);
          }
          #root .app-shell .theme-picker-page .theme-collection-toggle {
            width: 100%;
            display: flex;
            align-items: center;
            gap: 10px;
            text-align: left;
            padding: 16px 4px;
            background: transparent !important;
            border: 0 !important;
            box-shadow: none !important;
            color: var(--theme-text, #493320) !important;
            font-weight: 600;
            font-size: 15px;
            cursor: pointer;
          }
          #root .app-shell .theme-picker-page .theme-collection-toggle > span {
            flex: 1;
            color: inherit !important;
          }
          #root .app-shell .theme-picker-page .theme-collection-card {
            min-width: 0;
            position: relative;
          }
          #root .app-shell .theme-picker-page .theme-favorite-toggle.theme-favorite-toggle {
            position: absolute;
            top: 6px;
            right: 6px;
            z-index: 2;
            display: grid;
            place-items: center;
            width: 28px;
            height: 28px;
            padding: 0 !important;
            border: 1px solid var(--theme-card-border, #E9D6B7) !important;
            border-radius: 50% !important;
            background: var(--theme-card, #FFFFFF) !important;
            color: var(--theme-text, #493320) !important;
            cursor: pointer;
          }
          #root .app-shell .theme-picker-page .theme-collection-toggle:focus-visible,
          #root .app-shell .theme-picker-page .theme-favorite-toggle:focus-visible {
            outline: 2px solid var(--theme-accent, #B99A5D);
            outline-offset: 2px;
          }
        `}</style>
        <h2 style={{ margin: '0 0 4px', fontSize: 20, textAlign: 'left' }}>Themes</h2>
        {[
          { id: 'favorites', label: 'Favorites', icon: 'heart', themes: [...THEME_PRESETS, ...customThemes].filter(theme => favoriteIds.includes(theme.id)) },
          { id: 'everyday', label: 'Everyday Themes', icon: 'palette', themes: THEME_PRESETS.filter(theme => theme.category !== 'holiday') },
          { id: 'holiday', label: 'Holiday & Seasonal', icon: 'gift', themes: THEME_PRESETS.filter(theme => theme.category === 'holiday') },
          { id: 'custom', label: 'Custom Themes', icon: 'brush', themes: customThemes }
        ].map(({ id, label, icon, themes }) => (
          <div className="theme-collection" key={id}>
            <button type="button" className="theme-collection-toggle"
              aria-expanded={Boolean(openCollections[id])}
              aria-controls={'theme-collection-' + id}
              onClick={() => toggleCollection(id)}>
              <CollectionIcon name={icon} />
              <span>{label}</span>
              <CollectionIcon name={openCollections[id] ? 'chevron-up' : 'chevron-down'} size={17} />
            </button>
            <div id={'theme-collection-' + id} hidden={!openCollections[id]}>
              {openCollections[id] && <>
                {id === 'custom' && (
                  <button
          type="button"
          className="theme-manual-card"
          onClick={onManualTheme}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            width: '100%',
            marginBottom: 12,
            padding: 13,
            border: '1px solid #E9D6B7',
            borderRadius: 14,
            background: '#FFFFFF',
            color: '#493320',
            textAlign: 'left',
            cursor: 'pointer'
          }}
        >
          <span className="theme-manual-icon" aria-hidden="true" style={{ display: 'grid', placeItems: 'center', width: 36, height: 36, borderRadius: 10, background: '#8FA06C', color: '#FFFFFF', fontSize: 20 }}>☷</span>
          <span style={{ display: 'grid', gap: 2, flex: 1 }}>
            <strong style={{ fontSize: 15 }}>Manual Theme</strong>
            <span style={{ color: '#79502A', fontSize: 12 }}>Create a custom theme</span>
          </span>
          <span aria-hidden="true" style={{ fontSize: 22, color: '#9B7955' }}>›</span>
        </button>
                )}
                {id === 'favorites' && !themes.length && <p style={{ margin: '0 0 12px', fontSize: 12, color: 'var(--theme-text)' }}>Tap the heart on a theme to add it to Favorites.</p>}
                {themes.length > 0 && (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8, paddingBottom: 12 }}>
      {[...themes].sort((a, b) => a.name.localeCompare(b.name)).map(theme => {
            const isCustom = theme.id.startsWith('custom-')
            const style = isCustom ? {} : getThemeStyle(theme.id)
            const customBackground = isCustom ? backgroundStyleFor(theme) : null
            const homeArtwork = style.previewHomePattern ?? style.homePattern
            const fallbackPattern = theme.id !== 'funky-pop' && theme.id !== 'pink-sugar'
              ? style.pattern
              : 'none'
            const customPattern = customBackground?.type === 'image' && customBackground.homeImage
              ? 'url(' + JSON.stringify(customBackground.homeImage) + ')'
              : customBackground?.type === 'gradient'
                ? 'linear-gradient(' + ({ 'left-to-right': 'to right', 'top-to-bottom': 'to bottom', diagonal: '135deg' }[customBackground.direction] ?? '135deg') + ', ' + customBackground.color1 + ', ' + customBackground.color2 + ')'
                : 'none'
            const previewPattern = isCustom ? customPattern : homeArtwork ?? fallbackPattern
            const previewPatternSize = isCustom ? 'cover' : homeArtwork
              ? theme.id === 'desert-cactus' || theme.id === 'bookstore' ? style.patternSize : 'cover'
              : theme.id !== 'funky-pop' && theme.id !== 'pink-sugar' ? style.patternSize : 'auto'
const previewText = isCustom ? previewTextColor(theme.colors.background) : theme.id === 'sage-stone' ? '#fffaf2' : theme.id === 'glam' ? '#2C201C' : theme.id === 'monstera' ? '#38382C' : theme.id === 'retro-groovy' ? '#582B18' : theme.id === 'preppy-navy' ? '#F7F4EC' : previewTextColor(theme.colors.background)
            return (
            <div key={theme.id} className="theme-collection-card"> 
            <button
              type="button"
              aria-pressed={settings.themeId === theme.id}
              onClick={() => isCustom ? applyCustomTheme(theme) : chooseTheme(theme)}
              className="theme-preview"
              style={{
                width: '100%',
                height: '100%',
                padding: 10,
                border: `2px solid ${settings.themeId === theme.id ? theme.colors.accent : '#E9D6B7'}`,
                borderRadius: 12,
                background: theme.colors.background,
                ...(homeArtwork || (theme.id !== 'funky-pop' && theme.id !== 'pink-sugar')
                  ? { backgroundImage: previewPattern, backgroundSize: previewPatternSize }
                  : {}),
                ...(theme.id === 'pink-sugar'
                  ? { backgroundPosition: 'center, center 35%' }
                  : theme.id === 'bookstore' ? { backgroundPosition: 'center top' } : {}),
                color: previewText,
                '--preview-background': theme.colors.background,
                '--preview-text': previewText,
                '--preview-pattern': previewPattern,
                '--preview-pattern-size': previewPatternSize,
                '--preview-heading-font': FONT_STYLES[theme.headingFont]?.family ?? FONT_STYLES.classicSerif.family,
                textAlign: 'left',
                cursor: 'pointer'
              }}
            >
              <span style={{ display: 'flex', gap: 4, marginBottom: 7, paddingRight: 25 }}>
                {[theme.colors.accent, theme.colors.card, theme.colors.text].map(color => (
                  <span key={color} className="theme-preview-swatch" aria-hidden="true" style={{ width: 14, height: 14, borderRadius: '50%', background: color, border: '1px solid #FFFFFF66' }} />
                ))}
              </span>
              <strong style={{ display: 'block', fontSize: 12, fontFamily: FONT_STYLES[theme.headingFont]?.family ?? FONT_STYLES.classicSerif.family }}>
                {theme.name}
              </strong>
              <span style={{ display: 'block', marginTop: 2, fontSize: 10 }}>{theme.description}</span>
              <span style={{ display: 'block', marginTop: 3, fontSize: 9, fontFamily: FONT_STYLES[theme.bodyFont]?.family ?? FONT_STYLES.modernSans.family }}>
                {FONT_STYLES[theme.headingFont]?.label ?? theme.headingFont} · {FONT_STYLES[theme.bodyFont]?.label ?? theme.bodyFont}
              </span>
            </button>
            <button
              type="button"
              className="theme-favorite-toggle"
              aria-label={favoriteIds.includes(theme.id) ? 'Remove ' + theme.name + ' from favorites' : 'Add ' + theme.name + ' to favorites'}
              aria-pressed={favoriteIds.includes(theme.id)}
              onClick={() => toggleFavorite(theme.id)}
            >
              <CollectionIcon name="heart" size={15} filled={favoriteIds.includes(theme.id)} />
            </button>
            </div>
          )})}
                  </div>
                )}
              </>}
            </div>
          </div>
        ))}
      </section>
      )}
      {manualMode && (
      <>
      <section className="manual-theme-editor" style={{ background: '#FFFFFF', padding: 14, borderRadius: 16, marginBottom: 12 }}>
        <input
          aria-label="Custom theme name"
          placeholder="Custom theme name"
          value={customName}
          onChange={event => setCustomName(event.target.value)}
          style={{ ...field, width: '100%', boxSizing: 'border-box', marginBottom: 8 }}
        />
        <div className="manual-theme-controls" style={{ display: 'grid', gap: 8 }}>
          <div className="manual-theme-font-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <FontPicker
              label="Heading Font"
              value={editorSettings.headingFont}
              onChange={value => previewDraft({ ...editorSettings, headingFont: value })}
            />
            <FontPicker
              label="Body Font"
              value={editorSettings.bodyFont}
              onChange={value => previewDraft({ ...editorSettings, bodyFont: value, appFont: value })}
            />
          </div>
          <div style={{ display: 'grid', gap: 5, textAlign: 'center' }}>
            <span style={{ fontSize: 12 }}>Background Style</span>
            <div role="group" aria-label="Background Style" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 5 }}>
              {[
                ['solid', 'Solid'],
                ['gradient', 'Gradient'],
                ['image', 'Custom Image']
              ].map(([type, label]) => (
                <button key={type} type="button" data-manual-preview-color aria-pressed={editorBackground.type === type}
                  onClick={() => {
                    if (type === editorBackground.type) return
                    updateBackground({
                      ...editorBackground,
                      type,
                      color1: editorBackground.color1,
                      color2: type === 'gradient' ? editorBackground.color2 : editorBackground.color1,
                      ...(type === 'image' ? {
                        homeImage: editorBackground.homeImage ?? '',
                        interiorImage: editorBackground.interiorImage ?? '',
                        useSameImage: editorBackground.useSameImage ?? false,
                        homeOpacity: imageOpacity(editorBackground.homeOpacity),
                        interiorOpacity: imageOpacity(editorBackground.interiorOpacity)
                      } : {})
                    })
                  }}
                  style={{ ...field, fontSize: 11, padding: '8px 4px',
                    background: editorBackground.type === type ? editorColors.accent : editorColors.card,
                    '--manual-preview-color': previewTextColor(editorBackground.type === type ? editorColors.accent : editorColors.card),
                    fontWeight: editorBackground.type === type ? 'bold' : 'normal'
                  }}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          {editorBackground.type === 'image' && (
            <div className="manual-wallpaper-options" style={{ display: 'grid', gap: 10 }}>
              <div style={{ display: 'grid', gridTemplateColumns: editorBackground.useSameImage ? '1fr' : 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
                <WallpaperUpload label="Home wallpaper" image={editorBackground.homeImage} busy={isUploading}
                  onChoose={file => uploadWallpaper('homeImage', file)}
                  onRemove={() => updateBackground({ ...editorBackground, homeImage: '' })} />
                {!editorBackground.useSameImage && (
                  <WallpaperUpload label="Interior wallpaper" image={editorBackground.interiorImage} busy={isUploading}
                    onChoose={file => uploadWallpaper('interiorImage', file)}
                    onRemove={() => updateBackground({ ...editorBackground, interiorImage: '' })} />
                )}
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, textAlign: 'left', fontSize: 12 }}>
                <input type="checkbox" checked={editorBackground.useSameImage}
                  onChange={event => updateBackground({ ...editorBackground, useSameImage: event.target.checked })} />
                Use the Home wallpaper throughout the app
              </label>
              <WallpaperOpacity label="Home image opacity" value={editorBackground.homeOpacity}
                onChange={value => updateBackground({ ...editorBackground, homeOpacity: value })} />
              <WallpaperOpacity label="Interior image opacity" value={editorBackground.interiorOpacity}
                onChange={value => updateBackground({ ...editorBackground, interiorOpacity: value })} />
              {isUploading && <span role="status" style={{ fontSize: 12 }}>Preparing your photo…</span>}
            </div>
          )}
          {editorBackground.type === 'gradient' && (
            <div className="gradient-options">
              <button
                type="button"
                className="gradient-options-toggle"
                aria-expanded={gradientExpanded}
                onClick={() => setGradientExpanded(expanded => !expanded)}
              >
                <span>Gradient Options</span>
                <span aria-hidden="true">{gradientExpanded ? '⌃' : '⌄'}</span>
              </button>
              {gradientExpanded && (
                <div className="gradient-options-panel">
                  {[
                    ['color1', 'Gradient Color 1'],
                    ['color2', 'Gradient Color 2']
                  ].map(([key, label]) => (
                    <label key={key} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, color: '#79502A', fontSize: 11 }}>
                      <span>{label}</span>
                      <input
                        type="color"
                        aria-label={label}
                        value={editorBackground[key]}
                        onChange={event => updateBackground({ ...editorBackground, [key]: event.target.value })}
                        style={{ width: 36, height: 27, padding: 2, border: '1px solid #E9D6B7', borderRadius: 7 }}
                      />
                    </label>
                  ))}
                  <label style={{ display: 'grid', gap: 4, color: '#79502A', fontSize: 11 }}>
                    Gradient Direction
                    <select
                      aria-label="Gradient Direction"
                      value={editorBackground.direction}
                      onChange={event => updateBackground({ ...editorBackground, direction: event.target.value })}
                      style={field}
                    >
                      {backgroundDirections.map(([value, label]) => (
                        <option key={value} value={value}>{label}</option>
                      ))}
                    </select>
                  </label>
                </div>
              )}
            </div>
          )}
        </div>
        <div style={{ marginTop: 12 }}>
          <ManualThemePreview key={previewRevision} settings={editorSettings} background={editorBackground} colors={editorColors} />
        </div>
        <div className="manual-theme-swatches" style={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gap: 5, marginTop: 10 }}>
          {colorNames
            .map(([key, label]) => (
            <label key={key} style={{ display: 'grid', justifyItems: 'center', gap: 3, minWidth: 0, color: '#79502A', fontSize: 10, textAlign: 'center' }}>
              <input
                type="color"
                aria-label={label}
                value={key === 'background' && editorBackground.type === 'gradient' ? editorBackground.color1 : editorColors[key]}
                onChange={event => {
                  if (key === 'background') {
                    updateBackground({ ...editorBackground, color1: event.target.value })
                  } else {
                    updateColor(key, event.target.value)
                  }
                }}
                style={{ width: 42, height: 30, padding: 2, border: '1px solid #E9D6B7', borderRadius: 7 }}
              />
              <span>{label}</span>
            </label>
          ))}
        </div>
        <div className="manual-theme-actions" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 10 }}>
          <button type="button" className="theme-primary-action" data-manual-preview-color onClick={saveAsNew} disabled={isUploading || isSaving} style={{ ...field, background: 'var(--theme-accent)', '--manual-preview-color': previewTextColor(settings.colors.accent), fontWeight: 'bold', cursor: 'pointer' }}>
            Save as New
          </button>
          <button
            type="button"
            onClick={updateSelected}
            disabled={!editingCustomId || isUploading}
            style={{ ...field, background: 'var(--theme-card)', color: 'var(--theme-text)', fontWeight: 'bold', cursor: editingCustomId ? 'pointer' : 'not-allowed', opacity: editingCustomId ? 1 : 0.6 }}
          >
            Update Selected
          </button>
        </div>
        {saveError && (
          <p role="alert" style={{ margin: '9px 0 0', color: 'var(--theme-danger-text)', fontSize: 12, fontWeight: 'bold' }}>
            {saveError}
          </p>
        )}
        {statusMessage && (
          <p role="status" style={{ margin: '9px 0 0', color: '#3E7857', fontSize: 12, fontWeight: 'bold' }}>
            {statusMessage}
          </p>
        )}
      </section>

      {customThemes.length > 0 && (
        <section className="manual-theme-saved" style={{ background: '#FFFFFF', padding: 14, borderRadius: 16, marginBottom: 12 }}>
          <h2 style={{ margin: '0 0 8px', fontSize: 18 }}>My Saved Themes</h2>
          <div style={{ display: 'grid', gap: 7 }}>
            {customThemes.map(theme => (
              <div key={theme.id} className="saved-theme-card" style={{ display: 'grid', gap: 7, padding: 9, border: '1px solid #E9D6B7', borderRadius: 11, background: theme.colors.card }}>
                <div className="saved-theme-info">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                    <div style={{ display: 'flex', gap: 3 }}>
                      {[
                        theme.backgroundStyle?.type === 'gradient' ? theme.backgroundStyle.color1 : theme.colors.background,
                        theme.backgroundStyle?.type === 'gradient' ? theme.backgroundStyle.color2 : theme.colors.background,
                        theme.colors.accent,
                        theme.colors.card
                      ].map((color, index) => (
                        <span key={`${color}-${index}`} aria-hidden="true" style={{ width: 16, height: 16, borderRadius: '50%', background: color, border: '1px solid #E9D6B7' }} />
                      ))}
                    </div>
                    <strong style={{
                      minWidth: 0,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                      color: theme.colors.text,
                      fontFamily: FONT_STYLES[theme.headingFont]?.family ?? FONT_STYLES.classicSerif.family,
                      fontSize: 14
                    }}>
                      {theme.name}
                    </strong>
                  </div>
                  <span style={{
                    color: theme.colors.text,
                    fontFamily: FONT_STYLES[theme.bodyFont]?.family ?? FONT_STYLES.modernSans.family,
                    fontSize: 10
                  }}>
                    {FONT_STYLES[theme.headingFont]?.label ?? theme.headingFont} · {FONT_STYLES[theme.bodyFont]?.label ?? theme.bodyFont}
                  </span>
                </div>
                <div className="saved-theme-actions" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, auto)', gap: 5 }}>
                  <button type="button" onClick={() => applyCustomTheme(theme)} style={{ ...field, padding: '6px 8px', fontSize: 11, cursor: 'pointer' }}>Apply</button>
                  <button type="button" onClick={() => editCustomTheme(theme)} style={{ ...field, padding: '6px 8px', fontSize: 11, cursor: 'pointer' }}>Edit</button>
                  <button type="button" onClick={() => deleteCustomTheme(theme)} style={{ ...field, padding: '6px 8px', color: '#9B463E', fontSize: 11, cursor: 'pointer' }}>Delete</button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      </>
      )}
    </main>
  )
}
