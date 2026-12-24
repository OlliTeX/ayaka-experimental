// How a library sync run ended, as recorded by the worker and read by the
// Library page. Both sides build their schema from this list.
export const SYNC_OUTCOMES = [
  'synced',
  'relink',
  'library_changing',
  'library_limit',
  'error',
] as const

export type SyncOutcome = (typeof SYNC_OUTCOMES)[number]

export function hasSyncSelection(
  state: {
    selectedCollections: unknown[] | null
    syncUnfiledItems: boolean
    groups: { selectedCollections: unknown[]; syncUnfiledItems: boolean }[]
  } | null
): boolean {
  return (
    (state?.selectedCollections?.length ?? 0) > 0 ||
    Boolean(state?.syncUnfiledItems) ||
    (state?.groups ?? []).some(
      group => group.selectedCollections.length > 0 || group.syncUnfiledItems
    )
  )
}

// The reference managers with a library sync. Kept here so the library module
// can build its schema without importing provider code.
export const SYNC_PROVIDERS = ['zotero', 'mendeley'] as const

export type SyncProviderName = (typeof SYNC_PROVIDERS)[number]

// null is a provider with no split test
export const SYNC_PROVIDER_SPLIT_TESTS: Record<
  SyncProviderName,
  string | null
> = {
  zotero: null,
  mendeley: 'mendeley-library-sync',
}

export const LIBRARY_TYPES = ['user', 'group'] as const

export type LibraryType = (typeof LIBRARY_TYPES)[number]

export function libraryKey(library: {
  libraryType: string
  libraryId: string
}): string {
  return `${library.libraryType}:${library.libraryId}`
}

export type SyncStats = {
  itemsInserted: number
  itemsUpdated: number
  itemsSkipped: number
  itemsDeleted: number
}

// The last sync run as the Library page receives it, with dates serialised
// as strings. A null outcome is a run that started but never finished.
export type LastSyncMeta = {
  requestedAt: string
  outcome: SyncOutcome | null
  stats: SyncStats | null
}

// Whether the user has no sync job, one waiting for a worker, or one running.
export const SYNC_JOB_STATUSES = ['idle', 'queued', 'running'] as const

export type SyncJobStatus = (typeof SYNC_JOB_STATUSES)[number]
