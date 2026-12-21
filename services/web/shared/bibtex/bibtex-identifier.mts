/**
 * Bibtex citation-key validation shared by the bib-editor utils and the
 * stories. The previous '@shared/bibtex/bibtex-identifier.mts' target never
 * existed in this tree; the importing files were dead code as a result.
 */
export const BIBTEX_CITATION_KEY_REGEX = /^[^\s{}%,"\\#^&~]+$/u

/**
 * Bibtex citation-key character predicates, imported by
 * shared/bibtex/bibtex-field-value.mts and the parser char codes.
 */
export const isBibtexIdentifierStartChar = (ch: string): boolean =>
  /^[a-zA-Z0-9]$/u.test(ch)

export const isBibtexIdentifierContinuationChar = (ch: string): boolean =>
  /^[a-zA-Z0-9_:.-]$/u.test(ch)
