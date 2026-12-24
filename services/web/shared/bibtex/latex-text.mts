// Follows the rules of Zotero's BibTeX export, so entries from different
// reference managers read the same.

const ESCAPES: Record<string, string> = {
  '#': '\\#',
  $: '\\$',
  '%': '\\%',
  '&': '\\&',
  _: '\\_',
  // BibTeX counts `\{` and `\}` when it balances a braced value, so a lone
  // brace would end the field early or never end it
  '{': '{\\textbraceleft}',
  '}': '{\\textbraceright}',
  '\\': '{\\textbackslash}',
  '~': '{\\textasciitilde}',
  '^': '{\\textasciicircum}',
  '|': '{\\textbar}',
  '<': '{\\textless}',
  '>': '{\\textgreater}',
}

const ESCAPED_CHARS = /[#$%&_{}\\~^|<>]/g

function escapeLatex(value: string): string {
  return value.replace(ESCAPED_CHARS, char => ESCAPES[char])
}

const UPPERCASE = /\p{Lu}/u

function protectCase(value: string): string {
  let isFirstWord = true
  return value
    .split(/(\s+)/)
    .map(part => {
      if (part === '' || /^\s+$/.test(part)) {
        return part
      }
      const checked = isFirstWord ? [...part].slice(1).join('') : part
      isFirstWord = false
      return UPPERCASE.test(checked) ? `{${part}}` : part
    })
    .join('')
}

export function toLatexText(
  value: string,
  options: { caseProtect?: boolean; raw?: boolean } = {}
): string {
  if (options.raw) {
    return value
  }
  const escaped = escapeLatex(value)
  return options.caseProtect ? protectCase(escaped) : escaped
}
