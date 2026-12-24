/**
 * Minimal BibTeX scanner: it reports where each entry sits and what citation
 * key it declares, and skips over everything else. Field values are scanned
 * only far enough to find the end of the entry, so nothing is decoded and no
 * syntax tree is built.
 *
 * It follows the same grammar as web's BibtexStreamParser
 * (services/web/shared/bibtex/parser/bibtex-stream-parser.mts), which in turn
 * follows the editor's lezer grammar, so the two agree on which entries a file
 * declares and on the keys they carry.
 */

const TAB = 0x09
const LINE_FEED = 0x0a
const CARRIAGE_RETURN = 0x0d
const SPACE = 0x20
const QUOTE = 0x22
const HASH = 0x23
const PERCENT = 0x25
const OPEN_PAREN = 0x28
const CLOSE_PAREN = 0x29
const COMMA = 0x2c
const EQUALS = 0x3d
const AT = 0x40
const OPEN_BRACE = 0x7b
const CLOSE_BRACE = 0x7d

/**
 * The BibTeX identifier character class, shared by entry types, citation keys,
 * field names and named string names: printable ASCII minus " # % ' ( ) , = { }
 * and space, minus @ \ ~, plus everything non-ASCII.
 *
 * Mirrors isBibtexIdentifierContinuationChar in
 * services/web/shared/bibtex/bibtex-identifier.mts.
 */
const FORBIDDEN_ASCII = '"#%\'(),=@\\{}~'
const ASCII_ALLOWED = Uint8Array.from({ length: 0x80 }, (_, code) =>
  code > 0x20 &&
  code !== 0x7f &&
  !FORBIDDEN_ASCII.includes(String.fromCharCode(code))
    ? 1
    : 0
)

function isIdentifierCode(code: number) {
  return code > 0x7f || ASCII_ALLOWED[code] === 1
}

function isDigitCode(code: number) {
  return code >= 0x30 && code <= 0x39
}

/** Entry types, field names and named string names may not start with a digit. */
function isIdentifierStartCode(code: number) {
  return isIdentifierCode(code) && !isDigitCode(code)
}

function isWhitespaceCode(code: number) {
  return (
    code === SPACE ||
    code === LINE_FEED ||
    code === TAB ||
    code === CARRIAGE_RETURN
  )
}

/** What an entry's body holds, selected by its type. */
const REGULAR = 0 // fields, introduced by a citation key
const NAMED_STRING = 1 // @string
const PREAMBLE = 2 // @preamble: a single value
const COMMENT = 3 // @comment: a literal

function bodyKindOf(lowercasedType: string) {
  switch (lowercasedType) {
    case 'string':
      return NAMED_STRING
    case 'preamble':
      return PREAMBLE
    case 'comment':
      return COMMENT
    default:
      return REGULAR
  }
}

/**
 * A regular entry as it appears in the text.
 */
export type BibtexEntryRange = {
  /** citation key, as written */
  key: string
  /** index of the '@' that opens the entry */
  start: number
  /** index just past the entry, exclusive */
  end: number
  /** index of the first character of the key */
  keyStart: number
  /** index just past the key, exclusive */
  keyEnd: number
}

/**
 * Every regular entry the text declares, in the order they appear.
 *
 * `@string`, `@preamble` and `@comment` are scanned but not reported, having no
 * citation key. So is an entry that runs into something the grammar does not
 * allow, or that the text ends in the middle of: scanning picks up again after
 * it, but nothing BibTeX would refuse to read is reported as an entry.
 *
 * Entries sharing a citation key are all reported, leaving it to the caller to
 * decide which one wins.
 *
 * @param {string} text
 * @returns {Generator<BibtexEntryRange>}
 */
function* scanBibtexEntries(text: string): Generator<BibtexEntryRange> {
  let i = 0
  // Outside an entry, "%" opens a comment only at the start of a word, so
  // "Junk% @article{a}" holds an entry while "Junk % @article{a}" does not.
  let atWordStart = true

  while (i < text.length) {
    const code = text.charCodeAt(i)
    if (code === AT) {
      const scanned = scanEntry(text, i)
      if (scanned.entry != null) {
        yield scanned.entry
      }
      i = scanned.next
      atWordStart = true
      continue
    }
    if (code === PERCENT && atWordStart) {
      i = skipLineComment(text, i)
      continue
    }
    atWordStart = isWhitespaceCode(code)
    i += 1
  }
}

/** Skips a "%" comment, stopping at the line break that ends it. */
function skipLineComment(text: string, i: number) {
  i += 1
  while (i < text.length) {
    const code = text.charCodeAt(i)
    if (code === LINE_FEED || code === CARRIAGE_RETURN) {
      break
    }
    i += 1
  }
  return i
}

/** Skips whitespace and comments between an entry's tokens. */
function skipBetweenTokens(text: string, i: number) {
  while (i < text.length) {
    const code = text.charCodeAt(i)
    if (isWhitespaceCode(code)) {
      i += 1
    } else if (code === PERCENT) {
      i = skipLineComment(text, i)
    } else {
      break
    }
  }
  return i
}

function skipIdentifier(text: string, i: number) {
  while (i < text.length && isIdentifierCode(text.charCodeAt(i))) {
    i += 1
  }
  return i
}

function skipDigits(text: string, i: number) {
  while (i < text.length && isDigitCode(text.charCodeAt(i))) {
    i += 1
  }
  return i
}

/**
 * Skips a literal's content, stopping at its closing delimiter or at the end of
 * the text. Only braces nest, and there are no backslash escapes: every other
 * delimiter is content until the nesting is back to zero.
 *
 * A literal also stops at a "}" it did not open, which BibTeX rejects as
 * unbalanced whatever the literal's delimiters.
 */
function skipLiteral(text: string, i: number, terminator: number) {
  let depth = 0
  while (i < text.length) {
    const code = text.charCodeAt(i)
    if (code === OPEN_BRACE) {
      depth += 1
    } else if (code === CLOSE_BRACE && depth > 0) {
      depth -= 1
    } else if (depth === 0 && (code === terminator || code === CLOSE_BRACE)) {
      break
    }
    i += 1
  }
  return i
}

type ScanResult = {
  entry: BibtexEntryRange | null
  next: number
}

/**
 * Scans one entry, starting at its '@'.
 *
 * @param {string} text
 * @param {number} start
 * @returns {ScanResult} the entry, if a
 * regular one was closed and declared a key, and where scanning resumes. `next`
 * is always past `start`, so a caller looping over entries makes progress.
 */
function scanEntry(text: string, start: number): ScanResult {
  let i = start + 1
  let bodyKind = REGULAR
  let keyStart = -1
  let keyEnd = -1

  /** Ends the entry at the delimiter that closes its body, reporting it. */
  function close(end: number): ScanResult {
    if (bodyKind !== REGULAR || keyStart === -1) {
      return { entry: null, next: end }
    }
    return {
      entry: {
        key: text.slice(keyStart, keyEnd),
        start,
        end,
        keyStart,
        keyEnd,
      },
      next: end,
    }
  }

  /**
   * Gives up on the entry, which ran into something the grammar does not allow
   * or that the text ended in the middle of. Nothing is reported, because
   * BibTeX would not read it as an entry either. The offending character is
   * left for the caller to look at again, which is what lets an unclosed entry
   * hand the next "@" to a fresh one.
   */
  function abandon(next: number): ScanResult {
    return { entry: null, next }
  }

  i = skipBetweenTokens(text, i)
  if (i >= text.length || !isIdentifierStartCode(text.charCodeAt(i))) {
    return abandon(i)
  }
  const typeStart = i
  i = skipIdentifier(text, i)
  bodyKind = bodyKindOf(text.slice(typeStart, i).toLowerCase())

  i = skipBetweenTokens(text, i)
  const opener = i < text.length ? text.charCodeAt(i) : -1
  if (opener !== OPEN_BRACE && opener !== OPEN_PAREN) {
    return abandon(i)
  }
  const terminator = opener === OPEN_BRACE ? CLOSE_BRACE : CLOSE_PAREN
  i += 1

  if (bodyKind === COMMENT) {
    // A @comment body is a literal rather than a list of values, so it swallows
    // any entry written inside it.
    i = skipLiteral(text, i, terminator)
    return text.charCodeAt(i) === terminator ? close(i + 1) : abandon(i)
  }

  if (bodyKind === REGULAR) {
    i = skipBetweenTokens(text, i)
    // Unlike other identifiers, a citation key may start with a digit.
    if (i >= text.length || !isIdentifierCode(text.charCodeAt(i))) {
      return abandon(i)
    }
    keyStart = i
    i = skipIdentifier(text, i)
    keyEnd = i

    i = skipBetweenTokens(text, i)
    const code = i < text.length ? text.charCodeAt(i) : -1
    if (code === terminator) {
      return close(i + 1)
    }
    if (code !== COMMA) {
      return abandon(i)
    }
    i += 1
  }

  // @preamble holds a single value rather than a field list, so it starts
  // part-way through the loop below.
  let expectingValue = bodyKind === PREAMBLE

  for (;;) {
    if (!expectingValue) {
      i = skipBetweenTokens(text, i)
      let code = i < text.length ? text.charCodeAt(i) : -1
      if (code === terminator) {
        return close(i + 1)
      }
      if (i >= text.length || !isIdentifierStartCode(code)) {
        return abandon(i)
      }
      i = skipIdentifier(text, i)

      i = skipBetweenTokens(text, i)
      code = i < text.length ? text.charCodeAt(i) : -1
      if (code === terminator) {
        return close(i + 1)
      }
      if (code !== EQUALS) {
        return abandon(i)
      }
      i += 1
    }
    expectingValue = false

    // A value is one or more parts joined by "#". A part that is missing
    // altogether, as in "title = ," contributes nothing and ends the value.
    for (;;) {
      i = skipBetweenTokens(text, i)
      const code = i < text.length ? text.charCodeAt(i) : -1
      if (code === OPEN_BRACE || code === QUOTE) {
        const closer = code === OPEN_BRACE ? CLOSE_BRACE : QUOTE
        i = skipLiteral(text, i + 1, closer)
        if (text.charCodeAt(i) !== closer) {
          return abandon(i)
        }
        i += 1
      } else if (isDigitCode(code)) {
        i = skipDigits(text, i)
      } else if (isIdentifierStartCode(code)) {
        i = skipIdentifier(text, i)
      }

      i = skipBetweenTokens(text, i)
      const after = i < text.length ? text.charCodeAt(i) : -1
      if (after !== HASH) {
        break
      }
      i += 1
    }

    const code = i < text.length ? text.charCodeAt(i) : -1
    if (code === terminator) {
      return close(i + 1)
    }
    if (code !== COMMA) {
      return abandon(i)
    }
    i += 1
  }
}

export { scanBibtexEntries }
