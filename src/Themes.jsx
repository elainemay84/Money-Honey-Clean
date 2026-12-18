import { useEffect, useRef, useState } from 'react'
import {
  FONT_STYLES,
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
