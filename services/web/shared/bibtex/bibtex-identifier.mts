/**
 * Bibtex citation-key validation shared by the bib-editor utils and the
 * stories. The previous '@shared/bibtex/bibtex-identifier.mts' target never
 * existed in this tree; the importing files were dead code as a result.
 */
export const BIBTEX_CITATION_KEY_REGEX = /^[^\s{}%,"\\#^&~]+$/u
