import { useCallback, useEffect, useRef } from 'react'
import { useResizeObserver } from '@/shared/hooks/use-resize-observer'

// Sets data-fade-top / data-fade-bottom on a scroll container so CSS can show
// a fade at each edge that still has content beyond it. Re-run on scroll via
// the returned handler, on resize, and whenever `rowCount` changes.
export function useScrollFades(rowCount: number) {
  const elementRef = useRef<HTMLElement | null>(null)

  const update = useCallback(() => {
    const element = elementRef.current
    if (!element) {
      return
    }
    // 1px tolerance: Firefox can report a fractional remainder at the bottom
    const maxScroll = element.scrollHeight - element.clientHeight
    element.dataset.fadeTop = String(element.scrollTop > 1)
    element.dataset.fadeBottom = String(element.scrollTop < maxScroll - 1)
  }, [])

  const { elementRef: observe } = useResizeObserver(update)

  const ref = useCallback(
    (element: HTMLElement | null) => {
      elementRef.current = element
      observe(element)
    },
    [observe]
  )

  useEffect(update, [update, rowCount])

  return { ref, onScroll: update }
}
