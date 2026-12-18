import { useState, type ReactNode } from 'react'
import { cn } from '../../lib/utils'

export function HoverPopup({
  title,
  subtitle,
  details,
  align = 'center',
  className,
  children,
}: {
  title: string
  subtitle?: string
  details?: string[]
  align?: 'left' | 'center' | 'right'
  className?: string
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)

  const alignCls =
    align === 'left'
      ? 'left-0'
      : align === 'right'
        ? 'right-0'
        : 'left-1/2 -translate-x-1/2'

  return (
    <div
      className={cn('relative inline-flex', className)}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
    >
      {children}
      {open ? (
        <div
          role="tooltip"
          className={cn(
            'pointer-events-none hidden sm:block absolute bottom-full mb-2 z-50 w-56 rounded-xl border border-[#8B5CF6]/45 bg-[#16141F]/95 backdrop-blur-md p-2.5 shadow-xl text-left text-white',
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
        </div>
      ) : null}
    </div>
  )
}
