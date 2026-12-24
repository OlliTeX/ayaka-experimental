// VOR ("visually observable region") compiles: the CLSI restarts pdflatex
// from the project's checkpoint chain and ends the document once the pages
// in view have been produced, so an edit near them compiles in about a
// second.  Offered with checkpointing to the compile-visible-region
// experiment.  See hooks/use-vor-compile.

// How long the reader must stay on a placeholder page before the compile is
// extended to it, and how many pages past the pages in view every VOR
// request asks for: each page costs typesetting time, but the margin is how
// far the reader can scroll before the next extension compile fires.
export const VOR_EXTEND_DEBOUNCE_MS = 500
export const VOR_EXTEND_MARGIN_PAGES = 2

// What a compile produced: a visible region compile leaves placeholder pages
// after the typeset region; a visible region request the CLSI turned into a
// full compile (no region stats in the response) does not.
export type CompileKind = 'full' | 'visible-region' | 'visible-region-fallback'

export function getCompileKind(
  vorEndPage: number | undefined,
  stats: Record<string, number> | undefined
): CompileKind {
  if (!vorEndPage) {
    return 'full'
  }
  return typeof stats?.vorTypesetPages === 'number'
    ? 'visible-region'
    : 'visible-region-fallback'
}
