/**
 * Bibtex author-name list parsing shared by the bib-editor utils and the
 * stories. Mirrors the shape the importing code expects: a constructor taking
 * the raw author field and exposing a parsed `names` array.
 */
export class BibtexNameList {
  readonly names: string[]

  constructor(raw: string) {
    this.names = (raw || '')
      .split(/\s+and\s+/iu)
      .map(name => name.trim())
      .filter(name => name !== '')
  }
}
