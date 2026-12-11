export const VIEWPORT_HEIGHT_PROPERTY = '--app-viewport-height'

export function isStandaloneDisplay(win) {
  return win.navigator?.standalone === true || Boolean(win.matchMedia?.('(display-mode: standalone)').matches)
}

// iOS standalone web apps can launch with a stale, too-short dynamic viewport
// (100dvh, innerHeight and the fixed containing block) that only corrects after
// the root is scrolled (WebKit bugs 281063, 218983). A full-screen standalone
// window always covers the physical screen, so the static screen dimensions
// give the correct height immediately and are unaffected by the keyboard.
export function measureAppViewportHeight(win) {
  if (!isStandaloneDisplay(win)) return null
  const width = win.document.documentElement.clientWidth
  const screenShort = Math.min(win.screen?.width ?? 0, win.screen?.height ?? 0)
  const screenLong = Math.max(win.screen?.width ?? 0, win.screen?.height ?? 0)
  const layoutHeight = Math.max(win.innerHeight || 0, win.document.documentElement.clientHeight || 0)
  if (screenShort > 0 && Math.abs(width - screenShort) <= 1) return screenLong
  if (screenLong > 0 && Math.abs(width - screenLong) <= 1) return screenShort
  return layoutHeight || null
}

export function installViewportHeightSync(win = window) {
  const root = win.document.documentElement
  const sync = () => {
    const height = measureAppViewportHeight(win)
    const next = height ? `${height}px` : ''
    if (root.style.getPropertyValue(VIEWPORT_HEIGHT_PROPERTY) === next) return
    if (next) root.style.setProperty(VIEWPORT_HEIGHT_PROPERTY, next)
    else root.style.removeProperty(VIEWPORT_HEIGHT_PROPERTY)
  }
  const syncAfterLayout = () => win.requestAnimationFrame ? win.requestAnimationFrame(sync) : sync()
  const syncWhenVisible = () => {
    if (win.document.visibilityState === 'visible') syncAfterLayout()
  }

  sync()
  win.addEventListener('resize', sync)
  win.addEventListener('orientationchange', syncAfterLayout)
  win.addEventListener('pageshow', syncAfterLayout)
  win.document.addEventListener('visibilitychange', syncWhenVisible)
  return () => {
    win.removeEventListener('resize', sync)
    win.removeEventListener('orientationchange', syncAfterLayout)
    win.removeEventListener('pageshow', syncAfterLayout)
    win.document.removeEventListener('visibilitychange', syncWhenVisible)
  }
}
