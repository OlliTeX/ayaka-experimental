import { useSyncExternalStore, type ReactNode } from 'react'

/**
 * Module-level registry for ds-nav rail nav entries (consumed by DsNavRail).
 *
 * The rail lives inside DsNavPageShell, ABOVE the page component in the tree,
 * so React context cannot flow from a page up into the rail. Pages that want
 * their own rail entries (e.g. the LLM settings sections on
 * /admin/llm/settings) register them here in an effect and clear on unmount;
 * DsNavRail renders whatever is registered in its nav slot, exactly like
 * /project's SidebarFilters do inside their own rail column.
 */
export type SidebarNavEntries = {
  node: ReactNode
  /** Accessible name for the rail's <nav> slot. */
  label: string
} | null

let current: SidebarNavEntries = null
let version = 0
const listeners = new Set<() => void>()

export function setSidebarNavEntries(entries: SidebarNavEntries) {
  current = entries
  version++
  for (const listener of listeners) listener()
}

export function getSidebarNavEntries(): SidebarNavEntries {
  return current
}

/** Subscribes the caller (DsNavRail) to registry changes. */
export function useSidebarNavEntries(): SidebarNavEntries {
  useSyncExternalStore(
    (onChange) => {
      listeners.add(onChange)
      return () => listeners.delete(onChange)
    },
    () => version,
    () => version
  )
  return current
}