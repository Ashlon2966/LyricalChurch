import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, GripVertical } from 'lucide-react'
import { ensureGoogleFontLoaded } from '../../lib/fonts'
import type { PresentationDeck, SlideLayer, StudioSlide } from '../../types/studio'

export interface RemoteCursor {
  userId: string
  name: string
  color: string
  xPct: number
  yPct: number
  slideId?: string
}

export function SlideStageCanvas({
  deck,
  slide,
  editable = false,
  selectedLayerId,
  onSelectLayer,
  onBeforeInteract,
  onUpdateLayer,
  onPointerMoveCanvas,
  remoteCursors = [],
  timelinePlayTick = 0,
  timelinePaused = false,
  maxWidth = 960,
  scale: explicitScale,
}: {
  deck: PresentationDeck
  slide: StudioSlide
  editable?: boolean
  selectedLayerId?: string | null
  onSelectLayer?: (id: string | null) => void
  onBeforeInteract?: (layerId: string, mode: 'move' | 'resize' | 'rotate') => void
  onUpdateLayer?: (id: string, patch: Partial<SlideLayer>, opts?: { pushUndo?: boolean }) => void
  onPointerMoveCanvas?: (xPct: number, yPct: number) => void
  remoteCursors?: RemoteCursor[]
  timelinePlayTick?: number
  timelinePaused?: boolean
  maxWidth?: number
  scale?: number
}) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const interactionCheckpointSentRef = useRef(false)
  const [snapLines, setSnapLines] = useState<{ v?: number; h?: number }>({})
  const [dragState, setDragState] = useState<{
    mode: 'move' | 'resize' | 'rotate'
    layerId: string
    startX: number
    startY: number
    origX: number
    origY: number
    origW: number
    origH: number
    origRot: number
  } | null>(null)

  const scale =
    typeof explicitScale === 'number' && Number.isFinite(explicitScale)
      ? Math.max(0.1, explicitScale)
      : Math.min(1, maxWidth / Math.max(1, deck.width))
  const displayW = Math.round(deck.width * scale)
  const displayH = Math.round(deck.height * scale)

  // Ensure every Google Font used on the slide is loaded
  useEffect(() => {
    slide.layers.forEach((l) => {
      if (l.textStyle?.fontFamily) ensureGoogleFontLoaded(l.textStyle.fontFamily)
    })
  }, [slide.layers])

  useEffect(() => {
    if (!dragState || !editable || !onUpdateLayer) return

    const onMove = (e: PointerEvent) => {
      if (!interactionCheckpointSentRef.current) {
        interactionCheckpointSentRef.current = true
        onBeforeInteract?.(dragState.layerId, dragState.mode)
      }
      const dx = (e.clientX - dragState.startX) / scale
      const dy = (e.clientY - dragState.startY) / scale

      if (dragState.mode === 'move') {
        let nextX = Math.round(dragState.origX + dx)
        let nextY = Math.round(dragState.origY + dy)

        // Snap guides to canvas center (within 18px in canvas coords)
        const layerCenterX = nextX + dragState.origW / 2
        const layerCenterY = nextY + dragState.origH / 2
        const canvasCenterX = deck.width / 2
        const canvasCenterY = deck.height / 2
        const nextSnaps: { v?: number; h?: number } = {}

        if (Math.abs(layerCenterX - canvasCenterX) < 18) {
          nextX = Math.round(canvasCenterX - dragState.origW / 2)
          nextSnaps.v = canvasCenterX
        }
        if (Math.abs(layerCenterY - canvasCenterY) < 18) {
          nextY = Math.round(canvasCenterY - dragState.origH / 2)
          nextSnaps.h = canvasCenterY
        }
        setSnapLines(nextSnaps)
        onUpdateLayer(dragState.layerId, { x: nextX, y: nextY }, { pushUndo: false })
      } else if (dragState.mode === 'resize') {
        const nextW = Math.max(80, Math.round(dragState.origW + dx))
        const nextH = Math.max(40, Math.round(dragState.origH + dy))
        onUpdateLayer(dragState.layerId, { width: nextW, height: nextH }, { pushUndo: false })
      } else if (dragState.mode === 'rotate') {
        const nextRot = Math.round((dragState.origRot + dx * 0.45) % 360)
        onUpdateLayer(dragState.layerId, { rotation: nextRot }, { pushUndo: false })
      }
    }

    const onUp = () => {
      interactionCheckpointSentRef.current = false
      setDragState(null)
      setSnapLines({})
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
  }, [dragState, editable, onUpdateLayer, scale, deck.width, deck.height])

  const orderedLayers = [...slide.layers]
    .filter((l) => l.visible)
    .sort((a, b) => a.zIndex - b.zIndex)

  const getLayerAnimStyle = (layer: SlideLayer): React.CSSProperties => {
    if (editable && timelinePlayTick === 0) return {}
    const anim = layer.animation
    if (!anim || anim.type === 'none') return {}
    const delay = (anim.startMs || anim.delayMs || 0) / 1000
    const dur = Math.max(0.15, (anim.durationMs || 450) / 1000)
    const nameMap: Record<string, string> = {
      'fade-in': 'lcAnimFadeIn',
      'fade-out': 'lcAnimFadeOut',
      'slide-up': 'lcAnimSlideUp',
      'slide-left': 'lcAnimSlideLeft',
      'zoom-in': 'lcAnimZoomIn',
      'rotate-in': 'lcAnimRotateIn',
      'blur-reveal': 'lcAnimBlurReveal',
      scale: 'lcAnimZoomIn',
      typewriter: 'lcAnimFadeIn',
      'word-by-word': 'lcAnimFadeIn',
      'line-by-line': 'lcAnimSlideUp',
    }
    const animName = nameMap[anim.type] || 'lcAnimFadeIn'
    return {
      animationName: animName,
      animationDuration: `${dur}s`,
      animationDelay: `${delay}s`,
      animationTimingFunction: anim.easing || 'ease-out',
      animationFillMode: 'both',
      animationPlayState: timelinePaused ? 'paused' : 'running',
    }
  }

  const getSlideTransitionStyle = (): React.CSSProperties => {
    if (editable && timelinePlayTick === 0) return {}
    const trans = slide.transition
    if (!trans || trans.type === 'none') return {}
    const transMap: Record<string, string> = {
      fade: 'lcSlideTransFade',
      crossfade: 'lcSlideTransFade',
      dissolve: 'lcSlideTransFade',
      slide: 'lcSlideTransSlide',
      'slide-left': 'lcSlideTransSlide',
      'slide-right': 'lcSlideTransSlide',
      'slide-up': 'lcSlideTransSlide',
      'slide-down': 'lcSlideTransSlide',
      zoom: 'lcSlideTransZoom',
      'zoom-in': 'lcSlideTransZoom',
      'zoom-out': 'lcSlideTransZoom',
      flip: 'lcSlideTransFlip',
      wipe: 'lcSlideTransSlide',
      blur: 'lcSlideTransFade',
    }
    const animName = transMap[trans.type] || 'lcSlideTransFade'
    const dur = Math.max(0.15, (trans.durationMs || 380) / 1000)
    return {
      animationName: animName,
      animationDuration: `${dur}s`,
      animationTimingFunction: 'ease-out',
      animationFillMode: 'both',
      animationPlayState: timelinePaused ? 'paused' : 'running',
    }
  }

  return (
    <div
      key={`${slide.id}-trans-${timelinePlayTick}`}
      ref={containerRef}
      tabIndex={editable ? 0 : undefined}
      onPointerMove={(e) => {
        if (!onPointerMoveCanvas || !containerRef.current) return
        const rect = containerRef.current.getBoundingClientRect()
        const xPct = Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100))
        const yPct = Math.max(0, Math.min(100, ((e.clientY - rect.top) / rect.height) * 100))
        onPointerMoveCanvas(xPct, yPct)
      }}
      onClick={(e) => {
        if (!editable) return
        containerRef.current?.focus()
        if (e.target === e.currentTarget) onSelectLayer?.(null)
      }}
      className="relative overflow-hidden rounded-xl shadow-2xl border border-white/10 select-none mx-auto focus:outline-none focus-visible:ring-2 focus-visible:ring-[#8B5CF6]/60"
      style={{ width: displayW, height: displayH, ...getSlideTransitionStyle() }}
    >
      {/* Scaled Virtual Canvas */}
      <div
        className="origin-top-left relative"
        style={{
          width: deck.width,
          height: deck.height,
          transform: `scale(${scale})`,
        }}
        onClick={(e) => {
          if (!editable) return
          containerRef.current?.focus()
          if (e.target === e.currentTarget) onSelectLayer?.(null)
        }}
      >
        {/* Background Layer */}
        {slide.background.type === 'video' ? (
          <video
            src={slide.background.value}
            autoPlay
            loop
            muted
            playsInline
            className="absolute inset-0 w-full h-full object-cover pointer-events-none"
            style={{
              opacity: slide.background.opacity,
              filter: `blur(${slide.background.blur}px) brightness(${slide.background.brightness}%) contrast(${slide.background.contrast}%) saturate(${slide.background.saturation}%)`,
            }}
          />
        ) : (
          <div
            className="absolute inset-0 pointer-events-none"
            style={{
              background:
                slide.background.type === 'image'
                  ? `url(${slide.background.value}) ${slide.background.position || 'center'}/cover no-repeat`
                  : slide.background.value,
              opacity: slide.background.opacity,
              filter: `blur(${slide.background.blur}px) brightness(${slide.background.brightness}%) contrast(${slide.background.contrast}%) saturate(${slide.background.saturation}%)`,
              transform: slide.background.zoom ? `scale(${slide.background.zoom})` : undefined,
            }}
          />
        )}

        {/* Background Readability Overlay */}
        {slide.background.overlayOpacity > 0 ? (
          <div
            className="absolute inset-0 pointer-events-none"
            style={{
              backgroundColor: slide.background.overlayColor,
              opacity: slide.background.overlayOpacity,
            }}
          />
        ) : null}

        {/* Header / Footer Slide Metadata */}
        {deck.headerFooter.showHeader && (deck.headerFooter.churchName || deck.headerFooter.eventName) ? (
          <div className="absolute top-6 left-10 right-10 flex items-center justify-between text-white/75 text-2xl font-medium pointer-events-none z-10">
            <span>{deck.headerFooter.churchName}</span>
            <span>{deck.headerFooter.eventName}</span>
          </div>
        ) : null}
        {deck.headerFooter.showFooter && (deck.headerFooter.locationText || deck.headerFooter.dateText) ? (
          <div className="absolute bottom-6 left-10 right-10 flex items-center justify-between text-white/70 text-xl pointer-events-none z-10">
            <span>{deck.headerFooter.locationText}</span>
            <span>{deck.headerFooter.dateText}</span>
          </div>
        ) : null}

        {/* Slide Layers */}
        {orderedLayers.map((layer) => {
          const isSelected = editable && selectedLayerId === layer.id
          const animStyle = getLayerAnimStyle(layer)

          return (
            <div
              key={`${layer.id}-${timelinePlayTick}`}
              onPointerDown={(e) => {
                if (!editable) return
                e.stopPropagation()
                containerRef.current?.focus()
                onSelectLayer?.(layer.id)
              }}
              style={{
                position: 'absolute',
                left: layer.x,
                top: layer.y,
                width: layer.width,
                height: layer.height,
                zIndex: layer.zIndex,
                transform: `rotate(${layer.rotation}deg)`,
                cursor: editable ? (layer.locked ? 'not-allowed' : 'pointer') : 'default',
                ...animStyle,
              }}
              className={isSelected ? 'ring-4 ring-[#C4A5FF] ring-offset-2 ring-offset-transparent' : ''}
            >
              {(layer.type === 'text' || layer.type === 'metadata_tag') && layer.textStyle ? (
                <div
                  className="w-full h-full flex items-center whitespace-pre-wrap break-words"
                  style={{
                    fontFamily: `"${layer.textStyle.fontFamily}", sans-serif`,
                    fontSize: `${layer.textStyle.fontSize}px`,
                    fontWeight: layer.textStyle.bold ? 700 : layer.textStyle.fontWeight,
                    fontStyle: layer.textStyle.italic ? 'italic' : 'normal',
                    textDecoration: layer.textStyle.underline ? 'underline' : 'none',
                    letterSpacing: `${layer.textStyle.letterSpacing}px`,
                    lineHeight: layer.textStyle.lineHeight,
                    textAlign: layer.textStyle.textAlign,
                    justifyContent:
                      layer.textStyle.textAlign === 'left'
                        ? 'flex-start'
                        : layer.textStyle.textAlign === 'right'
                          ? 'flex-end'
                          : 'center',
                    color: layer.textStyle.color,
                    opacity: layer.textStyle.opacity,
                    backgroundColor: layer.textStyle.backgroundColor,
                    padding: `${layer.textStyle.padding}px`,
                    borderRadius: '16px',
                    WebkitTextStroke:
                      layer.textStyle.outlineWidth > 0
                        ? `${layer.textStyle.outlineWidth}px ${layer.textStyle.outlineColor}`
                        : undefined,
                    textShadow: layer.textStyle.glowEnabled
                      ? `0 0 ${layer.textStyle.glowBlur}px ${layer.textStyle.glowColor}`
                      : layer.textStyle.shadowBlur > 0
                        ? `0 4px ${layer.textStyle.shadowBlur}px ${layer.textStyle.shadowColor}`
                        : undefined,
                  }}
                >
                  <div className="w-full">{layer.content}</div>
                </div>
              ) : null}

              {(layer.type === 'image' || layer.type === 'logo') ? (
                <img
                  src={layer.content}
                  alt={layer.name}
                  draggable={false}
                  className="w-full h-full object-contain pointer-events-none"
                  style={{
                    opacity: layer.mediaStyle?.opacity ?? 1,
                    mixBlendMode: layer.mediaStyle?.blendMode || 'normal',
                    filter: `brightness(${layer.mediaStyle?.brightness ?? 100}%) contrast(${layer.mediaStyle?.contrast ?? 100}%) saturate(${layer.mediaStyle?.saturation ?? 100}%) blur(${layer.mediaStyle?.blur ?? 0}px)`,
                    borderRadius:
                      layer.mediaStyle?.maskShape === 'circle'
                        ? '9999px'
                        : layer.mediaStyle?.maskShape === 'rounded'
                          ? `${layer.mediaStyle?.borderRadius ?? 28}px`
                          : layer.mediaStyle?.maskShape === 'arch'
                            ? '999px 999px 16px 16px'
                            : '0px',
                    objectFit: layer.mediaStyle?.maskShape && layer.mediaStyle.maskShape !== 'none' ? 'cover' : 'contain',
                  }}
                />
              ) : null}

              {(layer.type === 'shape' || layer.type === 'decorative_graphic') ? (
                <div
                  className="w-full h-full pointer-events-none"
                  style={{
                    backgroundColor: layer.mediaStyle?.fillColor || 'rgba(139,92,246,0.25)',
                    border: `${layer.mediaStyle?.strokeWidth ?? 2}px solid ${layer.mediaStyle?.strokeColor || '#C4A5FF'}`,
                    borderRadius: layer.content === 'circle' ? '9999px' : `${layer.mediaStyle?.borderRadius ?? 20}px`,
                    opacity: layer.mediaStyle?.opacity ?? 1,
                    mixBlendMode: layer.mediaStyle?.blendMode || 'normal',
                  }}
                />
              ) : null}

              {/* Interactive Move Handle, Nudge Controls, Resize & Rotate Handles */}
              {isSelected && !layer.locked ? (
                <>
                  <button
                    type="button"
                    onPointerDown={(e) => {
                      e.stopPropagation()
                      containerRef.current?.focus()
                      interactionCheckpointSentRef.current = false
                      setDragState({
                        mode: 'move',
                        layerId: layer.id,
                        startX: e.clientX,
                        startY: e.clientY,
                        origX: layer.x,
                        origY: layer.y,
                        origW: layer.width,
                        origH: layer.height,
                        origRot: layer.rotation,
                      })
                    }}
                    style={{ touchAction: 'none' }}
                    title="Drag 6-dot handle to move layer"
                    aria-label="Drag handle to move layer"
                    className="absolute -top-9 left-0 h-7 px-1.5 rounded-lg bg-[#7041A5] border-2 border-white text-white cursor-grab active:cursor-grabbing shadow-lg inline-flex items-center gap-0.5 text-[10px] font-bold"
                  >
                    <GripVertical className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">Move</span>
                  </button>

                  {onUpdateLayer ? (
                    <div
                      onPointerDown={(e) => e.stopPropagation()}
                      style={{ touchAction: 'none' }}
                      className="absolute -bottom-10 left-0 inline-flex items-center gap-0.5 rounded-lg bg-[#191920]/95 border border-white/25 px-1 py-0.5 shadow-lg"
                    >
                      {[
                        { dir: 'Left', dx: -1, dy: 0, Icon: ArrowLeft },
                        { dir: 'Up', dx: 0, dy: -1, Icon: ArrowUp },
                        { dir: 'Down', dx: 0, dy: 1, Icon: ArrowDown },
                        { dir: 'Right', dx: 1, dy: 0, Icon: ArrowRight },
                      ].map(({ dir, dx, dy, Icon }) => (
                        <button
                          key={dir}
                          type="button"
                          title={`Move ${dir.toLowerCase()} 10px (Hold Shift for 40px)`}
                          aria-label={`Move layer ${dir.toLowerCase()}`}
                          onClick={(e) => {
                            e.stopPropagation()
                            const step = e.shiftKey ? 40 : 10
                            onBeforeInteract?.(layer.id, 'move')
                            onUpdateLayer(layer.id, {
                              x: layer.x + dx * step,
                              y: layer.y + dy * step,
                            })
                          }}
                          className="h-6 w-6 rounded inline-flex items-center justify-center text-white hover:bg-[#7041A5]"
                        >
                          <Icon className="h-3.5 w-3.5" />
                        </button>
                      ))}
                    </div>
                  ) : null}

                  <button
                    type="button"
                    onPointerDown={(e) => {
                      e.stopPropagation()
                      containerRef.current?.focus()
                      interactionCheckpointSentRef.current = false
                      setDragState({
                        mode: 'resize',
                        layerId: layer.id,
                        startX: e.clientX,
                        startY: e.clientY,
                        origX: layer.x,
                        origY: layer.y,
                        origW: layer.width,
                        origH: layer.height,
                        origRot: layer.rotation,
                      })
                    }}
                    style={{ touchAction: 'none' }}
                    title="Drag corner to resize layer"
                    aria-label="Resize layer"
                    className="absolute -bottom-3 -right-3 h-7 w-7 rounded-full bg-white border-4 border-[#7041A5] cursor-nwse-resize shadow-lg"
                  />
                  <button
                    type="button"
                    onPointerDown={(e) => {
                      e.stopPropagation()
                      containerRef.current?.focus()
                      interactionCheckpointSentRef.current = false
                      setDragState({
                        mode: 'rotate',
                        layerId: layer.id,
                        startX: e.clientX,
                        startY: e.clientY,
                        origX: layer.x,
                        origY: layer.y,
                        origW: layer.width,
                        origH: layer.height,
                        origRot: layer.rotation,
                      })
                    }}
                    style={{ touchAction: 'none' }}
                    title="Drag horizontally to rotate layer"
                    aria-label="Rotate layer"
                    className="absolute -top-9 left-1/2 -translate-x-1/2 h-7 w-7 rounded-full bg-[#8B5CF6] border-2 border-white cursor-grab shadow-lg flex items-center justify-center text-white text-xs font-bold"
                  >
                    ↻
                  </button>
                </>
              ) : null}
            </div>
          )
        })}

        {/* Alignment Snap Guides */}
        {snapLines.v !== undefined ? (
          <div className="absolute top-0 bottom-0 w-0.5 bg-[#C4A5FF] pointer-events-none z-50" style={{ left: snapLines.v }} />
        ) : null}
        {snapLines.h !== undefined ? (
          <div className="absolute left-0 right-0 h-0.5 bg-[#C4A5FF] pointer-events-none z-50" style={{ top: snapLines.h }} />
        ) : null}
      </div>

      {/* Live Collaboration Remote Cursors */}
      {remoteCursors
        .filter((c) => !c.slideId || c.slideId === slide.id)
        .map((cur) => (
          <div
            key={cur.userId}
            className="absolute z-50 pointer-events-none transition-all duration-75"
            style={{ left: `${cur.xPct}%`, top: `${cur.yPct}%` }}
          >
            <div
              className="h-3.5 w-3.5 rounded-full border-2 border-white shadow"
              style={{ backgroundColor: cur.color }}
            />
            <span
              className="mt-1 inline-block rounded-md px-2 py-0.5 text-[10px] font-bold text-white shadow whitespace-nowrap"
              style={{ backgroundColor: cur.color }}
            >
              {cur.name}
            </span>
          </div>
        ))}
    </div>
  )
}
