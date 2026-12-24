import { BibtexEntry } from './bibtex-entry.mts'
import type { BibtexEntryOptions } from './bibtex-entry.mts'
import type { BibtexFieldValue } from './bibtex-field-value.mts'
import type { SyncProviderName } from '../library-sync/sync-state.mts'

export type BibtexEntrySource = SyncProviderName

type LibraryBibtexEntryOptions = BibtexEntryOptions<BibtexFieldValue> & {
  updatedAt: Date
  source?: BibtexEntrySource
  syncedAt?: Date
}

/**
 * A BibTeX entry stored in the user's library, with the record metadata that
 * only library entries have. Entries parsed out of a project's .bib file are
 * plain `BibtexEntry`s.
 */
export class LibraryBibtexEntry extends BibtexEntry {
  readonly updatedAt: Date
  readonly source: BibtexEntrySource | undefined
  readonly syncedAt: Date | undefined

  constructor({
    updatedAt,
    source,
    syncedAt,
    ...options
  }: LibraryBibtexEntryOptions) {
    super(options)
    this.updatedAt = updatedAt
    this.source = source
    this.syncedAt = syncedAt
  }
}
