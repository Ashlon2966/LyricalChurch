/**
 * Responsive viewport scaling utilities for Presentation Studio.
 * Keeps slide canvas proportions intact (width x height) while computing
 * sensible initial fit scale across desktop, tablet, and mobile viewports.
 */

export const MIN_ZOOM_PCT = 15
export const MAX_ZOOM_PCT = 250

export function getViewportPadding(viewportWidth: number): number {
  if (viewportWidth < 640) return 12
  if (viewportWidth < 1024) return 24
  return 36
}

export function clampZoomPct(pct: number): number {
  if (!Number.isFinite(pct)) return 100
  return Math.round(Math.min(MAX_ZOOM_PCT, Math.max(MIN_ZOOM_PCT, pct)))
}

export function computeFitScale(
  deckWidth: number,
  deckHeight: number,
  viewportWidth: number,
  viewportHeight: number
): number {
  const safeDeckW = Math.max(1, deckWidth)
  const safeDeckH = Math.max(1, deckHeight)
  const pad = getViewportPadding(viewportWidth)
  const availW = Math.max(200, viewportWidth - pad)
  const availH = Math.max(180, viewportHeight - pad)
  const raw = Math.min(availW / safeDeckW, availH / safeDeckH, 1.5)
  return Math.max(MIN_ZOOM_PCT / 100, raw)
}

export function stepZoomPct(currentPct: number, delta: number): number {
  const snapped = Math.round((currentPct + delta) / 5) * 5
  return clampZoomPct(snapped)
}
