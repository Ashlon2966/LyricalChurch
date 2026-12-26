import {
  forwardRef,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  type TextareaHTMLAttributes,
} from 'react'

export interface AutoResizeTextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  minRows?: number
  maxHeightPx?: number
}

/**
 * Shared auto-growing textarea that seamlessly expands with its content and
 * viewport resizes without forcing manual drag handles or inner scrollbars.
 */
export const AutoResizeTextarea = forwardRef<HTMLTextAreaElement, AutoResizeTextareaProps>(
  function AutoResizeTextarea({ minRows = 2, maxHeightPx, className = '', onChange, style, value, rows, ...rest }, ref) {
    const innerRef = useRef<HTMLTextAreaElement | null>(null)

    const setRefs = useCallback(
      (el: HTMLTextAreaElement | null) => {
        innerRef.current = el
        if (typeof ref === 'function') ref(el)
        else if (ref) ref.current = el
      },
      [ref]
    )

    const syncHeight = useCallback(() => {
      const el = innerRef.current
      if (!el) return
      el.style.height = 'auto'
      const scrollH = el.scrollHeight
      if (maxHeightPx && scrollH > maxHeightPx) {
        el.style.height = `${maxHeightPx}px`
        el.style.overflowY = 'auto'
      } else {
        el.style.height = `${scrollH}px`
        el.style.overflowY = 'hidden'
      }
    }, [maxHeightPx])

    useLayoutEffect(() => {
      syncHeight()
    }, [syncHeight, value])

    useEffect(() => {
      if (typeof window === 'undefined') return
      const onResize = () => syncHeight()
      window.addEventListener('resize', onResize)
      return () => window.removeEventListener('resize', onResize)
    }, [syncHeight])

    return (
      <textarea
        ref={setRefs}
        rows={rows ?? minRows}
        value={value}
        style={style}
        onChange={(e) => {
          onChange?.(e)
          syncHeight()
        }}
        className={`resize-none ${className}`}
        {...rest}
      />
    )
  }
)
