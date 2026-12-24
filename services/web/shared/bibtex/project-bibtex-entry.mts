import { BibtexEntry } from './bibtex-entry.mts'
import type { BibtexEntryOptions } from './bibtex-entry.mts'
import type { FlatBibtexFieldValue } from './bibtex-field-value.mts'

export type BibtexEntrySource = 'zotero'

type ProjectBibtexEntryOptions = BibtexEntryOptions<FlatBibtexFieldValue> & {
  pathname: string
}

/**
 * A BibTeX entry stored in the user's library, with the record metadata that
 * only library entries have. Entries parsed out of a project's .bib file are
 * plain `BibtexEntry`s.
 */
export class ProjectBibtexEntry extends BibtexEntry<FlatBibtexFieldValue> {
  readonly pathname: string

  constructor({ pathname, ...options }: ProjectBibtexEntryOptions) {
    super(options)
    this.pathname = pathname
  }
}
