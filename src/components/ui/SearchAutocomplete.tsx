import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { ArrowUpRight, Search, X } from 'lucide-react'

export interface SearchSuggestionItem {
  id: string
  label: string
  sublabel?: string
  badge?: string
  keywords?: string
}

export function SearchAutocomplete({
  value,
  onChange,
  suggestions,
  onSelectSuggestion,
  onSubmitSearch,
  placeholder = 'Search...',
  ariaLabel = 'Search',
  maxSuggestions = 7,
  inputClassName = '',
  className = '',
  emptySuggestionText,
  emptyActionLabel,
  onEmptyAction,
}: {
  value: string
  onChange: (next: string) => void
  suggestions: SearchSuggestionItem[]
  onSelectSuggestion: (item: SearchSuggestionItem) => void
  onSubmitSearch?: (query: string) => void
  placeholder?: string
  ariaLabel?: string
  maxSuggestions?: number
  inputClassName?: string
  className?: string
  emptySuggestionText?: string
  emptyActionLabel?: string
  onEmptyAction?: (query: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [activeIdx, setActiveIdx] = useState(-1)
  const containerRef = useRef<HTMLDivElement | null>(null)
  const listboxId = useId()

  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', onPointerDown)
    return () => document.removeEventListener('mousedown', onPointerDown)
  }, [])

  const trimmed = value.trim().toLowerCase()
  const matched = useMemo(() => {
    if (!trimmed) return []
    const scored: Array<{ item: SearchSuggestionItem; rank: number }> = []
    for (const item of suggestions) {
      const lbl = item.label.toLowerCase()
      const sub = (item.sublabel || '').toLowerCase()
      const kw = (item.keywords || '').toLowerCase()
      if (lbl.startsWith(trimmed)) {
        scored.push({ item, rank: 0 })
      } else if (lbl.includes(trimmed)) {
        scored.push({ item, rank: 1 })
      } else if (sub.includes(trimmed) || kw.includes(trimmed)) {
        scored.push({ item, rank: 2 })
      }
    }
    scored.sort((a, b) => a.rank - b.rank || a.item.label.localeCompare(b.item.label))
    return scored.slice(0, maxSuggestions).map((s) => s.item)
  }, [trimmed, suggestions, maxSuggestions])

  const showDropdown =
    open && trimmed.length > 0 && (matched.length > 0 || Boolean(emptySuggestionText))

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      setOpen(false)
      setActiveIdx(-1)
      return
    }
    if (e.key === 'ArrowDown' && showDropdown && matched.length > 0) {
      e.preventDefault()
      setActiveIdx((prev) => (prev + 1) % matched.length)
      return
    }
    if (e.key === 'ArrowUp' && showDropdown && matched.length > 0) {
      e.preventDefault()
      setActiveIdx((prev) => (prev <= 0 ? matched.length - 1 : prev - 1))
      return
    }
    if (e.key === 'Enter') {
      if (showDropdown && activeIdx >= 0 && matched[activeIdx]) {
        e.preventDefault()
        setOpen(false)
        setActiveIdx(-1)
        onSelectSuggestion(matched[activeIdx])
        return
      }
      if (onSubmitSearch) {
        setOpen(false)
        onSubmitSearch(value)
      }
    }
  }

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[var(--lc-text-muted)]" />
      <input
        type="search"
        role="combobox"
        aria-label={ariaLabel}
        aria-expanded={showDropdown}
        aria-controls={listboxId}
        aria-autocomplete="list"
        value={value}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          onChange(e.target.value)
          setOpen(true)
          setActiveIdx(-1)
        }}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        className={`w-full rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] pl-9 pr-9 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#8B5CF6]/50 ${inputClassName}`}
      />
      {value ? (
        <button
          type="button"
          onClick={() => {
            onChange('')
            setOpen(false)
            setActiveIdx(-1)
          }}
          aria-label="Clear search"
          className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-[var(--lc-text-muted)] hover:text-[var(--lc-text)]"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      ) : null}

      {showDropdown ? (
        <div
          id={listboxId}
          role="listbox"
          className="absolute left-0 right-0 top-full mt-1.5 z-50 rounded-2xl border border-[var(--lc-border)] bg-[var(--lc-surface)] shadow-2xl overflow-hidden text-xs"
        >
          <div className="px-3.5 py-2 border-b border-[var(--lc-border)] bg-[var(--lc-bg)]/80 flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-[#C4A5FF]">
            <span>Suggested Matches (Instant Library)</span>
            {matched.length > 0 ? <span>{matched.length} shown</span> : null}
          </div>

          {matched.length > 0 ? (
            <ul className="divide-y divide-[var(--lc-border)]/60 max-h-72 overflow-y-auto">
              {matched.map((item, idx) => {
                const active = idx === activeIdx
                return (
                  <li key={item.id} role="option" aria-selected={active}>
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        setOpen(false)
                        setActiveIdx(-1)
                        onSelectSuggestion(item)
                      }}
                      className={`w-full text-left px-3.5 py-2.5 flex items-center justify-between gap-2 transition min-h-[42px] ${
                        active ? 'bg-[#7041A5]/30 text-white' : 'hover:bg-[#7041A5]/15'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-[var(--lc-text)] truncate">{item.label}</p>
                        {item.sublabel ? (
                          <p className="text-[11px] text-[var(--lc-text-muted)] truncate">{item.sublabel}</p>
                        ) : null}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {item.badge ? (
                          <span className="rounded-md bg-[#7041A5]/20 border border-[#8B5CF6]/35 px-2 py-0.5 text-[10px] font-semibold text-[#C4A5FF]">
                            {item.badge}
                          </span>
                        ) : null}
                        <ArrowUpRight className="h-3.5 w-3.5 text-[var(--lc-text-muted)]" />
                      </div>
                    </button>
                  </li>
                )
              })}
            </ul>
          ) : (
            <div className="p-3.5 space-y-2 text-[var(--lc-text-muted)]">
              <p>{emptySuggestionText || 'No matching items found.'}</p>
              {emptyActionLabel && onEmptyAction ? (
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    setOpen(false)
                    onEmptyAction(value.trim())
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#7041A5] hover:bg-[#8B5CF6] text-white px-3 py-1.5 font-semibold text-[11px]"
                >
                  {emptyActionLabel}
                </button>
              ) : null}
            </div>
          )}
        </div>
      ) : null}
    </div>
  )
}
