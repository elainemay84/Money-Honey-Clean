import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { loadPayees, payeeMatchKey, savePayees } from './payeeData.js'

export default function PayeeAutocomplete({ value, onChange, onSelect, style, storage = localStorage, indexedSession = null }) {
  const [payees, setPayees] = useState(() => loadPayees(storage))
  const [isOpen, setIsOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(-1)
  const [error, setError] = useState('')
  const wrapperRef = useRef(null)
  const inputRef = useRef(null)
  const menuRef = useRef(null)
  const menuPointer = useRef(false)
  const touchStart = useRef(null)
  const key = payeeMatchKey(value)
  const matches = payees.filter(name => payeeMatchKey(name).includes(key))
  const canSave = Boolean(value.trim()) && !payees.some(name => payeeMatchKey(name) === key)
  const showMenu = isOpen && (matches.length > 0 || canSave)

  useLayoutEffect(() => {
    if (!showMenu) return
    const updateHeight = () => {
      const input = inputRef.current
      const menu = menuRef.current
      if (!input || !menu) return
      const dialog = input.closest('[role="dialog"]')?.getBoundingClientRect()
      const viewport = window.visualViewport
      const viewportTop = viewport?.offsetTop ?? 0
      const viewportBottom = viewport ? viewport.offsetTop + viewport.height : window.innerHeight
      const bounds = input.getBoundingClientRect()
      const below = Math.max(0, Math.min(dialog?.bottom ?? viewportBottom, viewportBottom) - bounds.bottom - 6)
      const above = Math.max(0, bounds.top - Math.max(dialog?.top ?? viewportTop, viewportTop) - 6)
      const useAbove = below < 88 && above > below
      const available = useAbove ? above : below
      menu.style.top = useAbove ? 'auto' : 'calc(100% + 4px)'
      menu.style.bottom = useAbove ? 'calc(100% + 4px)' : 'auto'
      menu.style.setProperty('--payee-menu-max-height', `${available}px`)
    }
    updateHeight()
    window.addEventListener('resize', updateHeight)
    window.visualViewport?.addEventListener('resize', updateHeight)
    window.visualViewport?.addEventListener('scroll', updateHeight)
    document.addEventListener('scroll', updateHeight, true)
    return () => {
      window.removeEventListener('resize', updateHeight)
      window.visualViewport?.removeEventListener('resize', updateHeight)
      window.visualViewport?.removeEventListener('scroll', updateHeight)
      document.removeEventListener('scroll', updateHeight, true)
    }
  }, [showMenu])

  useEffect(() => {
    if (showMenu && activeIndex >= 0) {
      wrapperRef.current?.querySelector(`#transaction-payee-option-${activeIndex}`)?.scrollIntoView?.({ block: 'nearest' })
    }
  }, [activeIndex, showMenu])

  useEffect(() => {
    if (!showMenu) return
    const closeOutside = event => {
      if (!wrapperRef.current?.contains(event.target)) {
        menuPointer.current = false
        setIsOpen(false)
        setActiveIndex(-1)
      }
    }
    document.addEventListener('pointerdown', closeOutside)
    return () => document.removeEventListener('pointerdown', closeOutside)
  }, [showMenu])

  function choose(name) {
    inputRef.current?.focus()
    onSelect(name)
    setActiveIndex(-1)
    setIsOpen(false)
    setError('')
  }

  async function save() {
    try {
      const name = value.trim()
      const update = draft => {
        const current = loadPayees(draft)
        if (current.some(item => payeeMatchKey(item) === key)) throw new Error('This payee is already saved.')
        return savePayees([...current, name], draft)
      }
      const saved = indexedSession ? await indexedSession.transaction(update) : update(storage)
      setPayees(saved)
      choose(name)
    } catch (saveError) {
      setError(saveError.message)
    }
  }

  return (
    <div
      className={`payee-autocomplete${showMenu ? ' is-open' : ''}`}
      ref={wrapperRef}
      onBlur={event => {
        if (!menuPointer.current && !wrapperRef.current?.contains(event.relatedTarget)) {
          setIsOpen(false)
          setActiveIndex(-1)
        }
      }}
    >
      <input
        ref={inputRef}
        placeholder="Payee or description"
        aria-label="Payee or description"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={showMenu}
        aria-controls={showMenu && matches.length ? 'transaction-payee-options' : undefined}
        aria-activedescendant={showMenu && activeIndex >= 0 ? `transaction-payee-option-${activeIndex}` : undefined}
        autoComplete="off"
        value={value}
        onFocus={() => { setPayees(loadPayees(storage)); setIsOpen(true) }}
        onChange={event => {
          onChange(event)
          setIsOpen(true)
          setActiveIndex(-1)
          setError('')
        }}
        onKeyDown={event => {
          if (event.key === 'Escape' && showMenu) {
            event.preventDefault()
            event.stopPropagation()
            setIsOpen(false)
            setActiveIndex(-1)
          } else if (event.key === 'ArrowDown' && matches.length) {
            event.preventDefault()
            setIsOpen(true)
            setActiveIndex(index => Math.min(index + 1, matches.length - 1))
          } else if (event.key === 'ArrowUp' && matches.length) {
            event.preventDefault()
            setIsOpen(true)
            setActiveIndex(index => Math.max(index - 1, 0))
          } else if (event.key === 'Enter' && showMenu && activeIndex >= 0) {
            event.preventDefault()
            choose(matches[activeIndex])
          }
        }}
        style={{ ...style, width: '100%' }}
      />
      {showMenu && (
        <div ref={menuRef} className="payee-autocomplete-menu"
          onPointerDown={event => {
            menuPointer.current = true
            if (event.pointerType === 'mouse') event.preventDefault()
            if (event.pointerType === 'touch') touchStart.current = { x: event.clientX, y: event.clientY, target: event.target.closest('button') }
          }}
          onPointerUp={event => {
            const start = touchStart.current
            touchStart.current = null
            if (event.pointerType === 'touch' && start?.target
              && start.target === event.target.closest('button')
              && Math.hypot(event.clientX - start.x, event.clientY - start.y) < 10) {
              const index = Number(start.target.dataset.payeeIndex)
              if (start.target.dataset.payeeIndex !== undefined) choose(matches[index])
              else if (start.target.classList.contains('payee-autocomplete-save')) save()
            }
            menuPointer.current = false
          }}
          onPointerCancel={() => {
            touchStart.current = null
            menuPointer.current = false
          }}>
          {matches.length > 0 && (
            <div id="transaction-payee-options" role="listbox" aria-label="Saved payee suggestions" className="payee-autocomplete-options">
              {matches.map((name, index) => (
                <button
                  type="button"
                  role="option"
                  id={`transaction-payee-option-${index}`}
                  data-payee-index={index}
                  aria-selected={index === activeIndex}
                  key={name}
                  onClick={() => choose(name)}
                >{name}</button>
              ))}
            </div>
          )}
          {canSave && (
            <button type="button" className="payee-autocomplete-save" onClick={save}>
              Save as New Payee
            </button>
          )}
        </div>
      )}
      {error && <p role="alert" className="payee-autocomplete-error">{error}</p>}
    </div>
  )
}
