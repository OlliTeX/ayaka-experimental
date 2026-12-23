import { useEffect, useRef, useState } from 'react'
import MaterialIcon from '@/shared/components/material-icon'
import { type ReactNode } from 'react'
import { setSidebarNavEntries } from './sidebar-nav-entries'

export type RailSwitcherEntry = {
  id: string
  label: string
  /** optional per-entry delete control rendered in front of the entry (owner r7) */
  onDelete?: () => void
  deleteTitle?: string
  /** optional hover tooltip (owner r10 P: category descriptions live here) */
  title?: string
  /** optional material-symbols glyph in front of the label (owner r10 S) */
  icon?: string
  /** optional custom node in front of the label (owner r11 J/K: provider logos) */
  iconNode?: ReactNode
  /** owner r14 (D2): sub-entry rendered indented, interleaved after its parent */
  sub?: boolean
  /** owner r14 (D2): explicit active marker for interleaved lists */
  active?: boolean
}

function classNamesBtn(e: RailSwitcherEntry) {
  if (e.sub) return 'sidebar-filter-button sidebar-filter-button-sub'
  return e.icon || e.iconNode ? 'sidebar-filter-button sidebar-filter-button-with-icon' : 'sidebar-filter-button'
}

function entriesNode(
  entries: RailSwitcherEntry[],
  activeId: string | null,
  onSelect: (id: string) => void
) {
  // owner r14 (D2): sub-entries interleave with their parents in array order
  const isActive = (e: RailSwitcherEntry) => e.active ?? (activeId === e.id)
  return (
    <ul className="list-unstyled project-list-filters">
      {entries.map(e => (
        <li key={e.id} className={isActive(e) ? 'active' : undefined}>
          {e.onDelete && (
            <button
              type="button"
              className="btn btn-sm btn-danger sidebar-filter-delete"
              title={e.deleteTitle ?? 'Remove'}
              onClick={e.onDelete}
            >
              ×
            </button>
          )}
          <button
            type="button"
            className={classNamesBtn(e)}
            title={e.title}
            aria-current={isActive(e) ? 'page' : undefined}
            onClick={() => onSelect(e.id)}
          >
            {(e.iconNode ?? (e.icon && <MaterialIcon type={e.icon} />)) && (
              <span className="icon">
                {e.iconNode ?? <MaterialIcon type={e.icon!} />}
              </span>
            )}
            {e.label}
          </button>
        </li>
      ))}
    </ul>
  )
}

/**
 * Publishes rail-switcher entries for pages whose sections used to be a
 * horizontal tab strip (react-bootstrap TabContainer). The rail renders the
 * same markup as /project's sidebar filters, so sections become the sticky
 * rail column instead of top tabs.
 *
 * @param entries section list (id + label)
 * @param activeId currently active section
 * @param onSelect called with the section id when a rail entry is clicked
 */
export function useRailSwitcherEntries(
  entries: RailSwitcherEntry[],
  activeId: string,
  onSelect: (id: string) => void
) {
  const idsKey = entries.map(e => e.id).join('|')
  const [active, setActive] = useState(activeId)
  // owner review 2026-12-23 r10: the callback is NOT an effect dep — inline
  // arrows would re-run the publish effect on every render and, when the rail
  // consumer is an ancestor of the publisher (e.g. /library), loop forever.
  const onSelectRef = useRef(onSelect)
  onSelectRef.current = onSelect
  useEffect(() => setActive(activeId), [activeId])
  useEffect(() => {
    // owner review 2026-12-22 r9 (B): a switcher with a single option is
    // chrome, not navigation — suppress it (e.g. /admin/user)
    setSidebarNavEntries(
      entries.length > 1 ? { label: 'Sections', node: entriesNode(entries, active, id => onSelectRef.current(id)) } : null
    )
    return () => setSidebarNavEntries(null)
    // entries identity changes every render; the id list is the real dep
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idsKey, active])
}

function activeOf(list: HTMLAnchorElement[]): HTMLAnchorElement | undefined {
  return list.find(a => a.classList.contains('active') || a.getAttribute('aria-selected') === 'true')
}

function entriesOf(list: HTMLAnchorElement[], iconMap?: Record<string, string>): RailSwitcherEntry[] {
  return list.map(a => {
    const id = a.getAttribute('href')?.slice(1) || a.dataset.olBookmarkableTab || ''
    return {
      id,
      label: a.textContent?.trim() || '',
      icon: iconMap?.[id],
    }
  })
}

/**
 * Rail switcher driven by DOM tab strips that already exist in the markup
 * (server-rendered bookmarkable tabsets, e.g. /admin or /admin/instance-stats).
 * Entries and the active entry are derived from the strips; clicking a rail
 * entry clicks the corresponding strip link so the existing tabset logic
 * (hash, panes) keeps working untouched.
 *
 * @param navSelector CSS selector of the main tab strip's root
 * @param subSelector optional CSS selector of sub-tab strips (nav-pills): the
 *   strip of the currently visible main pane is appended as rail entries
 * @returns dispose function
 */
export function attachDomTabsetRail(
  navSelector: string,
  subSelector?: string,
  label = 'Sections',
  iconMap?: Record<string, string>
): () => void {
  const nav = document.querySelector(navSelector)
  if (!nav) return () => {}
  const links = [...nav.querySelectorAll<HTMLAnchorElement>('a[href^="#"], a[data-ol-bookmarkable-tab]')]
  if (!links.length) return () => {}
  const click = (id: string) => {
    // sub entries live in the pill strips, not in the main strip
    const link =
      document.querySelector<HTMLAnchorElement>(`${navSelector} a[href="#${id}"]`) ||
      (subSelector ? document.querySelector<HTMLAnchorElement>(`${subSelector} a[href="#${id}"]`) : null)
    link?.click()
  }
  const render = () => {
    const active = activeOf(links)
    const activeId = active?.getAttribute('href')?.slice(1) || null
    // owner r14 (D2): sub entries interleave directly after their parent main
    // entry (User, [its subs], Project, [its subs], ...) instead of being
    // collected in a trailing block
    const list: RailSwitcherEntry[] = entriesOf(links, iconMap).map(m => ({
      ...m,
      active: activeId === m.id,
    }))
    if (subSelector) {
      // only the pill strip of the VISIBLE main pane is offered
      const subNav = [...document.querySelectorAll<HTMLElement>(subSelector)].find((n) => {
        const pane = n.closest('.tab-pane')
        return pane ? pane.classList.contains('active') : n.offsetParent !== null
      })
      if (subNav) {
        const subLinks = [...subNav.querySelectorAll<HTMLAnchorElement>('a[href^="#"]')]
        const subActiveId = activeOf(subLinks)?.getAttribute('href')?.slice(1) || null
        const subs: RailSwitcherEntry[] = entriesOf(subLinks, iconMap).map(s => ({
          ...s,
          sub: true,
          active: subActiveId === s.id,
        }))
        const idx = list.findIndex(m => m.active)
        if (idx >= 0) list.splice(idx + 1, 0, ...subs)
        else list.push(...subs)
      }
    }
    setSidebarNavEntries({ label, node: entriesNode(list, null, click) })
  }
  render()
  const observer = new MutationObserver(render)
  const observed: HTMLElement[] = [nav]
  if (subSelector) observed.push(...[...document.querySelectorAll<HTMLElement>(subSelector)])
  for (const el of observed) {
    observer.observe(el, { subtree: true, attributes: true, attributeFilter: ['class', 'aria-selected'] })
  }
  return () => observer.disconnect()
}

/** React wrapper around attachDomTabsetRail for component pages. */
export function useDomTabsetRail(
  navSelector: string,
  label = 'Sections',
  subSelector?: string,
  iconMap?: Record<string, string>
) {
  useEffect(() => attachDomTabsetRail(navSelector, subSelector, label, iconMap), [navSelector, subSelector, label, iconMap])
}