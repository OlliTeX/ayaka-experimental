import { useEffect } from 'react'

const ROW_SELECTOR = '.project-dash-table tbody tr'
const DISMISSED_CLASS = 'dash-actions-dismissed'

// Focus inside the actions, or an open dropdown, means the user is operating
// them. Hiding the actions at that point would move focus, which is exactly
// what 1.4.13 forbids.
const IN_USE_SELECTOR =
  '.dash-cell-actions :focus, .dash-cell-actions [aria-expanded="true"]'

const rowOf = (event: Event) =>
  event.target instanceof Element ? event.target.closest(ROW_SELECTOR) : null

/**
 * The project actions are revealed on hover and cover part of the "Last
 * modified" column while they show. WCAG 1.4.13 requires content like that to
 * be dismissable without moving the pointer or the keyboard focus, so Escape
 * hides the actions for the row the pointer is on. Moving to another row, or
 * away from the table, arms the reveal again.
 *
 * This toggles a class on the row directly rather than going through React
 * state: it is purely presentational, and the list can hold hundreds of
 * memoised rows that should not re-render as the pointer crosses them.
 */
export const useDismissableRowActions = () => {
  useEffect(() => {
    // Hovering is the only thing that puts a row's actions up, and `mouseover`
    // fires for whatever the pointer moves onto, row or not, so following it
    // here saves Escape a `:hover` lookup.
    let hoveredRow: Element | null = null
    let dismissedRow: Element | null = null

    const clearDismissed = () => {
      dismissedRow?.classList.remove(DISMISSED_CLASS)
      dismissedRow = null
    }

    // Leaving the dismissed row, with the pointer or with the keyboard, arms
    // its reveal again.
    const reArm = (row: Element | null) => {
      if (dismissedRow && row !== dismissedRow) {
        clearDismissed()
      }
    }

    const handleMouseOver = (event: Event) => {
      hoveredRow = rowOf(event)
      reArm(hoveredRow)
    }

    const handleFocusIn = (event: Event) => reArm(rowOf(event))

    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.key !== 'Escape' ||
        !hoveredRow ||
        hoveredRow.querySelector(IN_USE_SELECTOR)
      ) {
        return
      }

      clearDismissed()
      hoveredRow.classList.add(DISMISSED_CLASS)
      dismissedRow = hoveredRow
    }

    document.addEventListener('keydown', handleKeyDown)
    document.addEventListener('mouseover', handleMouseOver)
    document.addEventListener('focusin', handleFocusIn)

    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      document.removeEventListener('mouseover', handleMouseOver)
      document.removeEventListener('focusin', handleFocusIn)
      clearDismissed()
    }
  }, [])
}
