import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { Check, Eraser, Highlighter, PenTool, RotateCcw, Trash2, Undo2 } from 'lucide-react'

const INK_COLORS = ['#F4F4F5', '#C4A5FF', '#FBBF24', '#38BDF8', '#34D399', '#FB7185']

export function HandwritingPad({
  initialDataUrl = '',
  onSaveDrawing,
  onClearDrawing,
}: {
  initialDataUrl?: string
  onSaveDrawing: (pngDataUrl: string) => void
  onClearDrawing?: () => void
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const drawingRef = useRef(false)
  const historyRef = useRef<string[]>([])

  const [tool, setTool] = useState<'pen' | 'highlighter' | 'eraser'>('pen')
  const [color, setColor] = useState(INK_COLORS[1])
  const [strokeWidth, setStrokeWidth] = useState(3)
  const [paperMode, setPaperMode] = useState<'lined' | 'grid' | 'blank'>('lined')
  const [hasInk, setHasInk] = useState(Boolean(initialDataUrl))
  const [historyLen, setHistoryLen] = useState(0)

  const paintPaperBackground = (ctx: CanvasRenderingContext2D, w: number, h: number, mode: 'lined' | 'grid' | 'blank') => {
    ctx.fillStyle = '#121118'
    ctx.fillRect(0, 0, w, h)
    if (mode === 'blank') return
    ctx.strokeStyle = 'rgba(139, 92, 246, 0.14)'
    ctx.lineWidth = 1
    if (mode === 'lined' || mode === 'grid') {
      for (let y = 32; y < h; y += 32) {
        ctx.beginPath()
        ctx.moveTo(0, y)
        ctx.lineTo(w, y)
        ctx.stroke()
      }
    }
    if (mode === 'grid') {
      for (let x = 32; x < w; x += 32) {
        ctx.beginPath()
        ctx.moveTo(x, 0)
        ctx.lineTo(x, h)
        ctx.stroke()
      }
    }
  }

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    paintPaperBackground(ctx, canvas.width, canvas.height, paperMode)
    if (initialDataUrl && initialDataUrl.startsWith('data:image/')) {
      const img = new Image()
      img.onload = () => {
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
        setHasInk(true)
      }
      img.src = initialDataUrl
    }
  }, [initialDataUrl, paperMode])

  const pushSnapshot = () => {
    const canvas = canvasRef.current
    if (!canvas) return
    const snap = canvas.toDataURL('image/png')
    historyRef.current = [...historyRef.current.slice(-14), snap]
    setHistoryLen(historyRef.current.length)
  }

  const getPoint = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!
    const rect = canvas.getBoundingClientRect()
    return {
      x: ((e.clientX - rect.left) * canvas.width) / rect.width,
      y: ((e.clientY - rect.top) * canvas.height) / rect.height,
    }
  }

  const handlePointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    pushSnapshot()
    canvas.setPointerCapture(e.pointerId)
    drawingRef.current = true
    const pt = getPoint(e)
    ctx.beginPath()
    ctx.moveTo(pt.x, pt.y)
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    if (tool === 'eraser') {
      ctx.strokeStyle = '#121118'
      ctx.globalAlpha = 1
      ctx.lineWidth = Math.max(10, strokeWidth * 3)
    } else if (tool === 'highlighter') {
      ctx.strokeStyle = color
      ctx.globalAlpha = 0.28
      ctx.lineWidth = Math.max(12, strokeWidth * 4)
    } else {
      ctx.strokeStyle = color
      ctx.globalAlpha = 1
      ctx.lineWidth = strokeWidth
    }
  }

  const handlePointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!ctx) return
    const pt = getPoint(e)
    ctx.lineTo(pt.x, pt.y)
    ctx.stroke()
    setHasInk(true)
  }

  const handlePointerUp = () => {
    if (!drawingRef.current) return
    drawingRef.current = false
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (ctx) {
      ctx.closePath()
      ctx.globalAlpha = 1
    }
  }

  const handleUndo = () => {
    const prev = historyRef.current.pop()
    setHistoryLen(historyRef.current.length)
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx || !prev) return
    const img = new Image()
    img.onload = () => {
      paintPaperBackground(ctx, canvas.width, canvas.height, paperMode)
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    }
    img.src = prev
  }

  const handleClear = () => {
    pushSnapshot()
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    paintPaperBackground(ctx, canvas.width, canvas.height, paperMode)
    setHasInk(false)
    onClearDrawing?.()
  }

  return (
    <div className="rounded-2xl border border-[#8B5CF6]/35 bg-[#121118] p-3 space-y-2.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setTool('pen')}
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 font-semibold ${
              tool === 'pen' ? 'bg-[#7041A5] text-white' : 'border border-[var(--lc-border)] text-zinc-300'
            }`}
          >
            <PenTool className="h-3.5 w-3.5" /> Pen
          </button>
          <button
            type="button"
            onClick={() => setTool('highlighter')}
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 font-semibold ${
              tool === 'highlighter' ? 'bg-[#7041A5] text-white' : 'border border-[var(--lc-border)] text-zinc-300'
            }`}
          >
            <Highlighter className="h-3.5 w-3.5" /> Highlight
          </button>
          <button
            type="button"
            onClick={() => setTool('eraser')}
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 font-semibold ${
              tool === 'eraser' ? 'bg-[#7041A5] text-white' : 'border border-[var(--lc-border)] text-zinc-300'
            }`}
          >
            <Eraser className="h-3.5 w-3.5" /> Eraser
          </button>

          <div className="flex items-center gap-1 pl-1">
            {INK_COLORS.map((hex) => (
              <button
                key={hex}
                type="button"
                aria-label={`Ink color ${hex}`}
                onClick={() => {
                  setColor(hex)
                  if (tool === 'eraser') setTool('pen')
                }}
                style={{ backgroundColor: hex }}
                className={`h-5 w-5 rounded-full border-2 transition ${
                  color === hex && tool !== 'eraser' ? 'border-white scale-110' : 'border-transparent opacity-75'
                }`}
              />
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <input
            type="range"
            aria-label="Pen stroke thickness"
            min={1}
            max={10}
            value={strokeWidth}
            onChange={(e) => setStrokeWidth(Number(e.target.value))}
            className="w-16 accent-[#8B5CF6]"
          />
          <select
            aria-label="Canvas paper lines"
            value={paperMode}
            onChange={(e) => setPaperMode(e.target.value as 'lined' | 'grid' | 'blank')}
            className="rounded-lg border border-[var(--lc-border)] bg-[var(--lc-bg)] px-2 py-1"
          >
            <option value="lined">Lined Paper</option>
            <option value="grid">Grid Paper</option>
            <option value="blank">Blank Dark</option>
          </select>
          <button
            type="button"
            disabled={historyLen === 0}
            onClick={handleUndo}
            title="Undo stroke"
            className="rounded-lg border border-[var(--lc-border)] hover:border-[#8B5CF6] p-1.5 disabled:opacity-40"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={handleClear}
            title="Clear canvas"
            className="rounded-lg border border-red-500/40 text-red-300 hover:bg-red-500/15 p-1.5"
          >
            {hasInk ? <Trash2 className="h-3.5 w-3.5" /> : <RotateCcw className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => {
              if (canvasRef.current) onSaveDrawing(canvasRef.current.toDataURL('image/png'))
            }}
            className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white px-3 py-1.5 font-semibold"
          >
            <Check className="h-3.5 w-3.5" /> Attach Sketch
          </button>
        </div>
      </div>

      <canvas
        ref={canvasRef}
        width={880}
        height={320}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className="w-full h-56 sm:h-64 rounded-xl border border-[var(--lc-border)] touch-none cursor-crosshair bg-[#121118]"
      />
    </div>
  )
}
