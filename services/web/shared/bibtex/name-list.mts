import { toLatexText } from './latex-text.mts'

export type NameParts = { first?: string | null; last?: string | null }

// A single-part name is braced: otherwise BibTeX reads "World Health
// Organization" as the surname "Organization".
function formatName({ first, last }: NameParts, raw: boolean): string | null {
  const firstPart = first?.trim() ? toLatexText(first.trim(), { raw }) : ''
  const lastPart = last?.trim() ? toLatexText(last.trim(), { raw }) : ''
  if (firstPart && lastPart) {
    return `${lastPart}, ${firstPart}`
  }
  const onlyPart = firstPart || lastPart
  return onlyPart ? `{${onlyPart}}` : null
}

export function formatNameList(
  names: NameParts[],
  options: { raw?: boolean } = {}
): string {
  return names
    .map(name => formatName(name, Boolean(options.raw)))
    .filter((name): name is string => name != null)
    .join(' and ')
}
