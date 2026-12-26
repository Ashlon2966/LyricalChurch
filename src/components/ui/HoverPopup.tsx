import { useEffect, useRef, useState, type ReactNode } from 'react'
import { cn } from '../../lib/utils'

export function HoverPopup({
  title,
  subtitle,
  details,
  interactiveContent,
  align = 'center',
  className,
  children,
}: {
  title: string
  subtitle?: string
  details?: string[]
  interactiveContent?: ReactNode
  align?: 'left' | 'center' | 'right'
  className?: string
  children: ReactNode
}) {
  const [hoverOpen, setHoverOpen] = useState(false)
  const [pinnedOpen, setPinnedOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const open = hoverOpen || pinnedOpen

  useEffect(() => {
    if (!pinnedOpen) return
    const onPointerDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setPinnedOpen(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPinnedOpen(false)
        setHoverOpen(false)
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [pinnedOpen])

  const alignCls =
    align === 'left'
      ? 'left-0'
      : align === 'right'
        ? 'right-0'
        : 'left-1/2 -translate-x-1/2'

  return (
    <div
      ref={wrapRef}
      className={cn('relative inline-flex', className)}
      onMouseEnter={() => setHoverOpen(true)}
      onMouseLeave={() => setHoverOpen(false)}
      onFocus={() => setHoverOpen(true)}
      onBlur={(e) => {
        if (!wrapRef.current?.contains(e.relatedTarget as Node | null)) {
          setHoverOpen(false)
        }
      }}
    >
      <div
        onClick={(e) => {
          if (interactiveContent) {
            e.preventDefault()
            e.stopPropagation()
            setPinnedOpen((v) => !v)
          }
        }}
      >
        {children}
      </div>
      {open ? (
        <div
          role="tooltip"
          className={cn(
            'absolute bottom-full mb-2 z-50 w-64 rounded-xl border border-[#8B5CF6]/45 bg-[#16141F]/95 backdrop-blur-md p-3 shadow-xl text-left text-white',
            interactiveContent ? 'pointer-events-auto block' : 'pointer-events-none hidden sm:block',
            alignCls
          )}
        >
          <p className="text-[11px] font-bold text-[#E2D4FF] leading-snug">{title}</p>
          {subtitle ? <p className="text-[10px] text-zinc-300 mt-0.5 leading-snug">{subtitle}</p> : null}
          {details && details.length > 0 ? (
            <div className="mt-1.5 flex flex-wrap gap-1">
              {details.slice(0, 4).map((d) => (
                <span
                  key={d}
                  className="rounded-md bg-[#7041A5]/35 border border-[#8B5CF6]/30 px-1.5 py-0.5 text-[9px] font-semibold text-[#C4A5FF]"
                >
                  {d}
                </span>
              ))}
            </div>
          ) : null}
          {interactiveContent ? <div className="mt-2 pt-2 border-t border-white/10">{interactiveContent}</div> : null}
        </div>
      ) : null}
    </div>
  )
}
