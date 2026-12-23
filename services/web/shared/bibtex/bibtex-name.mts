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

/**
 * Surname token for citation keys: the part before a comma ("Smith, John" ->
 * "Smith"), else the last whitespace-separated token ("John Smith" -> "Smith").
 * Replaces the old String.prototype.toLast() calls, which never existed here.
 */
export function lastSurnameToken(name: string): string {
  const trimmed = name.trim()
  const comma = trimmed.indexOf(',')
  if (comma !== -1) return trimmed.slice(0, comma).trim()
  const parts = trimmed.split(/\s+/).filter(part => part !== '')
  if (parts.length <= 1) return parts[0] ?? ''
  // "Johann von Neumann" -> "von Neumann": the given name is the first token,
  // particles (von/de/…) belong to the surname.
  return parts.slice(1).join(' ')
}
