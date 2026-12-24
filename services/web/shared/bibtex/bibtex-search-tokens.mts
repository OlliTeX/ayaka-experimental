import { BibtexEntry } from './bibtex-entry.mts'

/**
 * Separator between the components of an authorTitleYear key. The unit
 * separator (U+001F) cannot appear in a normalized field value, so it keeps
 * the three components unambiguous when joined into a single indexed string.
 */
const MATCH_TOKEN_SEPARATOR = '\x1f'

// Latin characters that have no canonical NFD decomposition: they are distinct
// base letters / digraphs rather than base + combining mark, so Unicode
// normalization + diacrtics stripping will NOT equate them with their expanded
// forms. We fold them explicitly at both write time and query time so that e.g.
// `Strauß` and `Strauss` produce the same token regardless of which form the
// user typed.
const NON_DECOMPOSABLE_LATIN: Record<string, string> = {
  æ: 'ae',
  œ: 'oe',
  ø: 'o',
  ß: 'ss',
  ł: 'l',
  đ: 'd',
  ð: 'd',
  þ: 'th',
  ŋ: 'ng',
}

const NON_DECOMPOSABLE_LATIN_RE = new RegExp(
  `[${Object.keys(NON_DECOMPOSABLE_LATIN).join('')}]`,
  'g'
)

const WORD_SEP = String.raw`\p{P}\s`
export const WORD_SPLIT_RE = new RegExp(`[${WORD_SEP}]+`, 'u')
export const WORD_RE = new RegExp(`[^${WORD_SEP}]+`, 'u')

export function foldLatinDigraphs(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Mn}/gu, '') // strip combining diacritics (é → e, ü → u, …)
    .replace(NON_DECOMPOSABLE_LATIN_RE, c => NON_DECOMPOSABLE_LATIN[c] ?? c)
}

export function tokenize(s: string): string[] {
  return [
    ...new Set(
      foldLatinDigraphs(s)
        .split(WORD_SPLIT_RE)
        .filter(w => w.length > 0)
        .map(w => w.slice(0, 64))
    ),
  ]
}

// Normalize a string into a single exact-match key. Unlike `tokenize`, this
// keeps word order and duplicates intact (the key is compared whole, not as a
// bag of tokens), so it must NOT go through the Set-based tokenizer.
export function normalizeForMatch(s: string): string {
  return foldLatinDigraphs(s).replace(/\s+/g, ' ').trim()
}

// Normalize a DOI for matching: strip a leading doi.org URL prefix or doi: URI
// scheme so that `https://doi.org/10.1/x`, `http://dx.doi.org/10.1/x`,
// `doi:10.1/x` and a bare `10.1/x` all reduce to the same key, then fold
// case/diacritics and trim.
export function normalizeDoi(s: string): string {
  const withoutPrefix = s.replace(/^(https?:\/\/(dx\.)?doi\.org\/|doi:)/i, '')
  return foldLatinDigraphs(withoutPrefix).trim()
}

/** The tokens a reference is found by, from the fields worth searching on. */
export function buildSearchTokens(entry: BibtexEntry): string[] {
  return tokenize(
    [
      entry.key,
      entry.getTitle(),
      entry
        .getAuthors()
        .names.map(n => n.toFirstLast())
        .join(' '),
      entry.getYear(),
    ].join(' ')
  )
}

/**
 * Whether a search finds the entry: each of its terms, as `tokenize` returns
 * them, must start one of the entry's search tokens.
 * NOTE: Keep this in line with the query in ProjectReferencesRepository.
 */
export function matchesSearch(entry: BibtexEntry, terms: string[]): boolean {
  const tokens = buildSearchTokens(entry)
  return terms.every(term => tokens.some(token => token.startsWith(term)))
}

export type MatchTokens = {
  doi?: string
  authorTitleYear?: string
}

/**
 * Computes the indexed match keys for an entry. Keys are present only when
 * their source fields are available, so the stored `matchTokens` holds no
 * nulls (it may be an empty object). Stored under `matchTokens` and queried via
 * `matchTokens.doi` / `matchTokens.authorTitleYear`.
 */
export function buildMatchTokens(entry: BibtexEntry): MatchTokens {
  const matchTokens: MatchTokens = {}

  const doi = normalizeDoi(entry.getField('doi').toDisplayString())
  if (doi) {
    matchTokens.doi = doi
  }

  const firstAuthor = entry.getAuthors().names[0]?.toLastFirst() ?? ''
  const title = entry.getTitle()
  const year = entry.getYear()
  if (firstAuthor && title && year) {
    matchTokens.authorTitleYear = [
      normalizeForMatch(firstAuthor).slice(0, 128),
      normalizeForMatch(title).slice(0, 128),
      year.slice(0, 4),
    ].join(MATCH_TOKEN_SEPARATOR)
  }

  return matchTokens
}
