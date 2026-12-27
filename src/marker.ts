import { useEffect, useRef, useState, type PointerEvent } from 'react'

/** Space the popover needs above the chart on phones. With less than this it goes below. */
const POPOVER_ROOM = 200

type Pin = { index: number | null; open: boolean }

/**
 * The dot on a chart. A press puts it on the nearest point, dragging moves it, and it stays there
 * after release. Until the first press, a mouse previews points by hovering. Pressing outside the
 * chart closes the popover and leaves the dot.
 */
export function useChartMarker(count: number, indexAt: (e: PointerEvent<SVGSVGElement>) => number) {
  const svg = useRef<SVGSVGElement>(null)
  const [pin, setPin] = useState<Pin>({ index: null, open: false })
  const [hover, setHover] = useState<number | null>(null)
  const [below, setBelow] = useState(false)
  // The pin as it was before the current press, or null when nothing is being dragged.
  const before = useRef<Pin | null>(null)

  useEffect(() => {
    if (!pin.open) return
    const onDown = (e: globalThis.PointerEvent) => {
      if (!svg.current?.contains(e.target as Node)) setPin((p) => ({ ...p, open: false }))
    }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [pin.open])

  const pinned = pin.index !== null
  const shown = pin.index ?? hover

  return {
    // Inputs can shorten the chart after the dot was placed.
    at: shown === null || count === 0 ? null : Math.min(shown, count - 1),
    pinned,
    open: pinned ? pin.open : hover !== null,
    below,
    handlers: {
      ref: svg,
      onPointerDown: (e: PointerEvent<SVGSVGElement>) => {
        if (e.button !== 0 || !e.isPrimary) return
        // Keeps a drag going after it slides off the chart
        e.currentTarget.setPointerCapture(e.pointerId)
        before.current = pin
        setBelow(e.currentTarget.getBoundingClientRect().top < POPOVER_ROOM)
        setPin({ index: indexAt(e), open: true })
      },
      onPointerMove: (e: PointerEvent<SVGSVGElement>) => {
        if (!e.isPrimary) return
        if (before.current) setPin({ index: indexAt(e), open: true })
        else if (!pinned && e.pointerType === 'mouse') setHover(indexAt(e))
      },
      onPointerUp: () => {
        before.current = null
        setHover(null)
      },
      // The browser took the touch to scroll the page, so the dot goes back where it was.
      onPointerCancel: () => {
        if (before.current) setPin(before.current)
        before.current = null
      },
      onPointerLeave: () => setHover(null),
    },
  }
}
