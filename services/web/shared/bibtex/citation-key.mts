import type { BibtexNameList } from './bibtex-name.mts'

const YEAR_REGEX = /\b\d{4}\b/

function foldToAscii(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '')
}

/**
 * Base citation key: surname + year ("John Doe" + "1994" -> "Doe1994")
 */
export function generateBaseCitationKey({
  authors,
  year,
  date,
}: {
  authors: BibtexNameList
  year: string
  date?: string
}): string {
  const firstAuthor = authors.names[0]
  let surname = ''
  if (firstAuthor) {
    surname = foldToAscii(firstAuthor.toLast()).replace(/[^A-Za-z0-9]/g, '')
  }
  let yearStr = ''
  if (YEAR_REGEX.test(year.trim())) {
    yearStr = year.trim().match(YEAR_REGEX)?.[0] ?? ''
  } else if (date && YEAR_REGEX.test(date.trim())) {
    yearStr = date.match(YEAR_REGEX)?.[0] ?? ''
  }
  if (!yearStr) {
    return surname
  }
  if (!surname) {
    return 'unknown' + yearStr
  }
  return surname + yearStr
}
