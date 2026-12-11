import test from 'node:test'
import assert from 'node:assert/strict'
import { installViewportHeightSync, measureAppViewportHeight } from './viewportHeight.js'

function fakeWindow({ standalone = true, clientWidth = 393, innerHeight = 793, screen = { width: 393, height: 852 } } = {}) {
  const listeners = {}
  const properties = {}
  const documentElement = {
    clientWidth,
    clientHeight: innerHeight,
    style: {
      getPropertyValue: name => properties[name] ?? '',
      setProperty: (name, value) => { properties[name] = value },
      removeProperty: name => { delete properties[name] }
    }
  }
  return {
    properties,
    listeners,
    innerHeight,
    screen,
    navigator: { standalone },
    matchMedia: () => ({ matches: false }),
    requestAnimationFrame: callback => callback(),
    document: { documentElement, visibilityState: 'visible', addEventListener() {}, removeEventListener() {} },
    addEventListener: (type, callback) => { listeners[type] = callback },
    removeEventListener: type => { delete listeners[type] }
  }
}

test('standalone launch uses the full screen height instead of a stale short viewport', () => {
  assert.equal(measureAppViewportHeight(fakeWindow()), 852)
  assert.equal(measureAppViewportHeight(fakeWindow({ clientWidth: 852, innerHeight: 360 })), 393)
})

test('browser tabs and non-full-screen windows keep the CSS dynamic viewport fallback or layout height', () => {
  assert.equal(measureAppViewportHeight(fakeWindow({ standalone: false })), null)
  assert.equal(measureAppViewportHeight(fakeWindow({ clientWidth: 500, innerHeight: 700, screen: { width: 1024, height: 1366 } })), 700)
})

test('viewport sync sets the shared height on launch and re-syncs on resize', () => {
  const win = fakeWindow()
  installViewportHeightSync(win)
  assert.equal(win.properties['--app-viewport-height'], '852px')
  win.document.documentElement.clientWidth = 852
  win.listeners.resize()
  assert.equal(win.properties['--app-viewport-height'], '393px')
})
