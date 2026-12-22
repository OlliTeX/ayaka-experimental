import { useEffect } from 'react'

/**
 * owner review 2026-12-22 r6 (A): the ds-nav rail wrapper is a scroll
 * container (overflow-y: auto), which CLIPS any dropdown menu that opens wider
 * or further out than the rail column — it read as "the content window covers
 * the Account dropdown". While a rail dropdown is open, a body class releases
 * the clip (see project-list-ds-nav.scss).
 *
 * Observed rather than event-driven on purpose: the rail dropdowns are a custom
 * component (no BS show/hide events), so a MutationObserver watching for the
 * open `.show` state covers every dropdown implementation.
 */
export function useDropdownClipRelease() {
  useEffect(() => {
    const sync = () => {
      const open = !!document.querySelector('.ds-nav-dropdown.show')
      document.body.classList.toggle('ol-dropdown-open', open)
    }
    const observer = new MutationObserver(sync)
    observer.observe(document.body, {
      attributes: true,
      subtree: true,
      attributeFilter: ['class'],
    })
    sync()
    return () => {
      observer.disconnect()
      document.body.classList.remove('ol-dropdown-open')
    }
  }, [])
}