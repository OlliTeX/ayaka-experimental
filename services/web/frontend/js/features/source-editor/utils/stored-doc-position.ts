import { Snapshot } from '@overleaf/editor-core'
import customLocalStorage from '@/infrastructure/local-storage'
import { debugConsole } from '@/utils/debugging'

/**
 * Where the cursor and scroll position of a doc are kept between visits.
 *
 * One entry per doc, holding both: see `cursor-position.ts` and
 * `scroll-position.ts`, which write their own half of it.
 */
export const buildStorageKey = (docId: string) => `doc.position.${docId}`

/**
 * Move stored positions along with the docs a change renamed or moved, open
 * or not. A deleted doc's entry is dropped: a file created at that pathname
 * later is not the same doc.
 */
export function followRenamedDocPositions(
  moves: { pathname: string; newPathname: string }[]
) {
  for (const { pathname, newPathname } of moves) {
    const key = buildStorageKey(pathname)
    const stored = customLocalStorage.getItem(key)
    if (stored === null) continue
    customLocalStorage.removeItem(key)
    if (!newPathname) continue
    customLocalStorage.setItem(buildStorageKey(newPathname), stored)
  }
}

/**
 * Move positions stored under a doc's mongo id (from the snapshot's
 * `v2DocVersions`) to its pathname, for every doc the snapshot names, opened
 * or not. An entry already under the pathname wins, as it is more recent.
 */
export function migrateStoredDocPositions(snapshot: Snapshot) {
  const versions = snapshot.getV2DocVersions()?.data
  if (!versions) return

  for (const [docId, { pathname }] of Object.entries(versions)) {
    if (docId === pathname) continue
    if (!snapshot.getFile(pathname)) continue

    const storedKey = buildStorageKey(docId)
    const stored = customLocalStorage.getItem(storedKey)
    if (stored === null) continue

    const key = buildStorageKey(pathname)
    if (customLocalStorage.getItem(key) === null) {
      debugConsole.log(`[historyOt] moving stored position to ${pathname}`)
      customLocalStorage.setItem(key, stored)
    }
    customLocalStorage.removeItem(storedKey)
  }
}
