import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown } from 'lucide-react'

export interface SmartComboboxOption {
  value: string
  label: string
  badge?: string
  keywords?: string
}

export function SmartCombobox({
  value,
  onChange,
  options,
  placeholder = 'Select or type...',
  id,
  ariaLabel,
  allowCustom = true,
  className = '',
  inputClassName = '',
  disabled = false,
  maxSuggestions = 40,
}: {
  value: string
  onChange: (nextValue: string) => void
  options: Array<string | SmartComboboxOption>
  placeholder?: string
  id?: string
  ariaLabel?: string
  allowCustom?: boolean
  className?: string
  inputClassName?: string
  disabled?: boolean
  maxSuggestions?: number
}) {
  const autoId = useId()
  const inputId = id || autoId
  const listboxId = `${inputId}-listbox`
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [open, setOpen] = useState(false)
  const [highlighted, setHighlighted] = useState<number>(-1)

  const normalizedOptions = useMemo<SmartComboboxOption[]>(() => {
    const seen = new Set<string>()
    const out: SmartComboboxOption[] = []
    for (const raw of options) {
      const opt: SmartComboboxOption =
        typeof raw === 'string' ? { value: raw, label: raw } : raw
      if (!opt.value.trim()) continue
      const key = opt.value.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      out.push(opt)
    }
    return out
  }, [options])

  const filtered = useMemo(() => {
    const q = value.trim().toLowerCase()
    if (!q) return normalizedOptions.slice(0, maxSuggestions)
    return normalizedOptions
      .filter((o) => {
        const hay = `${o.label} ${o.value} ${o.badge ?? ''} ${o.keywords ?? ''}`.toLowerCase()
        return hay.includes(q)
      })
      .slice(0, maxSuggestions)
  }, [normalizedOptions, value, maxSuggestions])

  const exactMatch = useMemo(
    () => normalizedOptions.some((o) => o.value.toLowerCase() === value.trim().toLowerCase()),
    [normalizedOptions, value]
  )

  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    window.addEventListener('pointerdown', onPointerDown)
    return () => window.removeEventListener('pointerdown', onPointerDown)
  }, [open])

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <div className="relative flex items-center">
        <input
          id={inputId}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={listboxId}
          aria-autocomplete="list"
          aria-label={ariaLabel}
          disabled={disabled}
          value={value}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            onChange(e.target.value)
            setOpen(true)
            setHighlighted(0)
          }}
          onKeyDown={(e) => {
            if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
              setOpen(true)
              setHighlighted(0)
              return
            }
            if (!open) return
            if (e.key === 'ArrowDown') {
              e.preventDefault()
              setHighlighted((prev) => (filtered.length === 0 ? -1 : (prev + 1) % filtered.length))
            } else if (e.key === 'ArrowUp') {
              e.preventDefault()
              setHighlighted((prev) =>
                filtered.length === 0 ? -1 : (prev - 1 + filtered.length) % filtered.length
              )
            } else if (e.key === 'Enter' && highlighted >= 0 && filtered[highlighted]) {
              e.preventDefault()
              onChange(filtered[highlighted].value)
              setOpen(false)
            } else if (e.key === 'Escape') {
              setOpen(false)
            }
          }}
          placeholder={placeholder}
          className={`w-full pr-8 ${inputClassName || 'rounded-xl border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-xs'}`}
        />
        <button
          type="button"
          tabIndex={-1}
          disabled={disabled}
          aria-label={`Toggle suggestions for ${ariaLabel || placeholder}`}
          onClick={() => setOpen((prev) => !prev)}
          className="absolute right-2 p-1 text-[var(--lc-text-muted)] hover:text-[#C4A5FF] disabled:opacity-40"
        >
          <ChevronDown className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
        </button>
      </div>

      {open && !disabled ? (
        <div
          id={listboxId}
          role="listbox"
          className="absolute left-0 right-0 mt-1 max-h-56 overflow-y-auto lc-card p-1 shadow-2xl z-40 border-[#8B5CF6]/40 text-xs space-y-0.5"
        >
          {filtered.length === 0 ? (
            <div className="px-2.5 py-2 text-[11px] text-[var(--lc-text-muted)]">
              {allowCustom && value.trim()
                ? `Using custom entry: "${value.trim()}"`
                : 'No matching suggestions'}
            </div>
          ) : (
            filtered.map((opt, idx) => {
              const isSelected = opt.value.toLowerCase() === value.trim().toLowerCase()
              const isHighlighted = idx === highlighted
              return (
                <button
                  key={`${opt.value}-${idx}`}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onMouseDown={(e) => {
                    e.preventDefault()
                    onChange(opt.value)
                    setOpen(false)
                  }}
                  className={`w-full text-left rounded-lg px-2.5 py-1.5 flex items-center justify-between gap-2 transition ${
                    isHighlighted
                      ? 'bg-[#7041A5]/25 text-white'
                      : isSelected
                        ? 'bg-[#7041A5]/15 text-[#C4A5FF]'
                        : 'hover:bg-[#7041A5]/15'
                  }`}
                >
                  <span className="truncate font-medium">{opt.label}</span>
                  <span className="flex items-center gap-1.5 shrink-0">
                    {opt.badge ? (
                      <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-[var(--lc-text-muted)]">
                        {opt.badge}
                      </span>
                    ) : null}
                    {isSelected ? <Check className="h-3 w-3 text-emerald-300" /> : null}
                  </span>
                </button>
              )
            })
          )}
          {allowCustom && value.trim() && !exactMatch && filtered.length > 0 ? (
            <button
              type="button"
              onMouseDown={(e) => {
                e.preventDefault()
                onChange(value.trim())
                setOpen(false)
              }}
              className="w-full text-left rounded-lg px-2.5 py-1.5 text-[11px] text-[#C4A5FF] border-t border-[var(--lc-border)] mt-1 pt-1.5 hover:bg-[#7041A5]/15"
            >
              Use custom: &ldquo;{value.trim()}&rdquo;
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
