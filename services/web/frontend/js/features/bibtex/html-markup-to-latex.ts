/**
 * Convert the face markup Crossref allows in titles (`<i>`, `<b>`, `<sub>`,
 * …) to LaTeX. Dimensions and Zotero emit a subset of the same tags.
 * `<i>` becomes `\emph` rather than `\textit` so it still stands out in
 * fields that bibliography styles typeset in italics, such as `journal`.
 * `<ovl>` has no text-mode equivalent, so its content is kept and the tag
 * dropped. Unclosed or mismatched tags stay as literal text.
 *
 * https://www.crossref.org/documentation/schema-library/markup-guide-metadata-segments/face-markup/
 */
export function htmlMarkupToLatex(value: string): string {
  let previous: string
  do {
    previous = value
    for (const [pattern, replacement] of RULES) {
      value = value.replace(pattern, replacement)
    }
  } while (value !== previous)
  return value
}

const RULES = new Map([
  [innermost('i'), '\\emph{$1}'],
  [innermost('b'), '\\textbf{$1}'],
  [innermost('u'), '\\underline{$1}'],
  [innermost('ovl'), '$1'],
  [innermost('sup'), '\\textsuperscript{$1}'],
  [innermost('sub'), '\\textsubscript{$1}'],
  [innermost('scp'), '\\textsc{$1}'],
  [innermost('tt'), '\\texttt{$1}'],
])

// Matches a `<tag>…</tag>` pair whose content has no further `<tag>`, so
// nested same-name tags are converted inside out, one level per pass.
function innermost(tag: string): RegExp {
  return new RegExp(`<${tag}>((?:(?!<${tag}>)[\\s\\S])*?)</${tag}>`, 'g')
}
