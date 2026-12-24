import { scanBibtexEntries } from './bibtex-scanner.ts'
import type { BibtexEntryRange } from './bibtex-scanner.ts'
import { DuplicateCitationKeyError } from './errors.ts'

/**
 * Suffix for the nth alternative form of a citation key, as bijective base 26:
 * 1 -> "a", 26 -> "z", 27 -> "aa", 28 -> "ab".
 *
 * @param {number} n
 * @returns {string}
 */
function alphabeticSuffix(n: number): string {
  let suffix = ''
  while (n > 0) {
    n -= 1
    suffix = String.fromCharCode(0x61 + (n % 26)) + suffix
    n = Math.floor(n / 26)
  }
  return suffix
}

/**
 * `key` itself when it is free, and otherwise the first of key + "a",
 * key + "b", ... that is.
 *
 * @param {string} key
 * @param {Set<string>} takenKeys
 * @returns {string}
 */
function uniqueCitationKey(key: string, takenKeys: Set<string>) {
  if (!takenKeys.has(key)) {
    return key
  }
  for (let n = 1; ; n++) {
    const candidate = key + alphabeticSuffix(n)
    if (!takenKeys.has(candidate)) {
      return candidate
    }
  }
}

/**
 * The edit that adds the entries `bibtex` declares to the end of a .bib file's
 * content, and the citation key each of them ends up with, in the order they
 * appear. The edit is null, and the keys empty, when there was nothing to add.
 *
 * The edit replaces the range `start` to `end` of `content` with `text`. A file
 * holding nothing is written over, so that one created for these entries does
 * not start with a blank line. Anything else keeps what it had, with a blank
 * line between that and what is being added, and ends with the newline it
 * ended with.
 *
 * See addBibtexEntries for how entries and keys are taken.
 *
 * @param {string} content content of the file being added to
 * @param {string} bibtex serialized BibTeX to add
 * @returns {{ keys: string[], edit: { start: number, end: number, text: string } | null }}
 */
function computeBibtexAppend(content: string, bibtex: string) {
  const takenKeys: Set<string> = new Set()
  for (const entry of scanBibtexEntries(content)) {
    takenKeys.add(entry.key)
  }

  const keys: string[] = []
  const parts: string[] = []
  for (const range of scanBibtexEntries(bibtex)) {
    const key = uniqueCitationKey(range.key, takenKeys)
    takenKeys.add(key)
    keys.push(key)

    if (parts.length > 0) {
      parts.push('\n\n')
    }
    if (key === range.key) {
      parts.push(bibtex.slice(range.start, range.end))
    } else {
      parts.push(
        bibtex.slice(range.start, range.keyStart),
        key,
        bibtex.slice(range.keyEnd, range.end)
      )
    }
  }

  if (parts.length === 0) {
    return { keys, edit: null }
  }

  const entriesText = parts.join('')

  if (!/\S/.test(content)) {
    return { keys, edit: { start: 0, end: content.length, text: entriesText } }
  }

  let bodyEnd = content.length
  while (bodyEnd > 0 && content[bodyEnd - 1] === '\n') {
    bodyEnd--
  }
  const endsWithNewline = bodyEnd < content.length
  return {
    keys,
    edit: {
      start: bodyEnd,
      end: content.length,
      text: '\n\n' + entriesText + (endsWithNewline ? '\n' : ''),
    },
  }
}

/**
 * A .bib file's content with the entries `bibtex` declares added to the end,
 * and the citation key each of them ends up with, in the order they appear. The
 * keys are empty when there was nothing to add, and the content is then the one
 * the file already had.
 *
 * A key already declared in the file is replaced by a free variation of itself,
 * so that an added entry is always the one its key cites. Keys are compared
 * against the file as it stands and against the entries ahead of them in
 * `bibtex`, so text that repeats a key spreads over several variations rather
 * than colliding on one.
 *
 * Only well-formed entries are taken: anything written around or between them,
 * comments included, is left behind, as is an entry BibTeX would refuse to
 * read, so nothing that would not parse back can reach the file. Entries are
 * separated by a blank line, and each is written as it was given apart from its
 * key.
 *
 * @param {string} content content of the file being added to
 * @param {string} bibtex serialized BibTeX to add
 * @returns {{ content: string, keys: string[] }}
 */
function addBibtexEntries(content: string, bibtex: string) {
  const { keys, edit } = computeBibtexAppend(content, bibtex)

  if (edit == null) {
    return { content, keys }
  }

  const newContent =
    content.slice(0, edit.start) + edit.text + content.slice(edit.end)
  return { content: newContent, keys }
}

function editBibtexEntry(text: string, bibtex: string, oldKey: string) {
  let target: BibtexEntryRange | null = null
  const takenKeys = new Set<string>()

  for (const entry of scanBibtexEntries(text)) {
    if (!target && entry.key === oldKey) {
      target = entry
    } else {
      takenKeys.add(entry.key)
    }
  }

  // The entry to be edited could not be found
  if (target == null) {
    return { content: text, key: null }
  }

  const [range] = scanBibtexEntries(bibtex)
  // The edited entry is invalid
  if (range == null) {
    return { content: text, key: null }
  }

  if (oldKey != range.key && takenKeys.has(range.key)) {
    throw new DuplicateCitationKeyError('new key already exists in doc', {
      key: range.key,
    })
  }

  const key = range.key
  const edited =
    key === oldKey
      ? bibtex.slice(range.start, range.end)
      : bibtex.slice(range.start, range.keyStart) +
        key +
        bibtex.slice(range.keyEnd, range.end)

  const newText = text.slice(0, target.start) + edited + text.slice(target.end)
  return {
    content: newText,
    key,
    start: target.start,
    end: target.end,
    text: edited,
  }
}

function deleteBibtexEntries(text: string, keys: string[]) {
  const keysToFind = new Set(keys)
  const deletedKeys: string[] = []

  // The offsets of every entry refer to the original text, so the result is
  // built from the stretches that stay instead of cutting the text in place
  let newText = ''
  let cursor = 0
  for (const entry of scanBibtexEntries(text)) {
    if (keysToFind.has(entry.key)) {
      newText += text.slice(cursor, entry.start)
      cursor = entry.end
      deletedKeys.push(entry.key)
      keysToFind.delete(entry.key)
    }
    if (keysToFind.size === 0) {
      break
    }
  }

  // The entries to be deleted could not be found
  if (deletedKeys.length === 0) {
    return { content: text, keys: [] }
  }

  newText += text.slice(cursor)
  return { content: newText, keys: deletedKeys }
}

function findBibtexEntriesInContent(content: string, keys: string[]) {
  const keysToFind = new Set(keys)
  const foundEntries: BibtexEntryRange[] = []

  for (const entry of scanBibtexEntries(content)) {
    if (keysToFind.has(entry.key)) {
      foundEntries.push(entry)
      keysToFind.delete(entry.key)
    }
    if (keysToFind.size === 0) {
      break
    }
  }

  return foundEntries
}

export {
  addBibtexEntries,
  computeBibtexAppend,
  editBibtexEntry,
  deleteBibtexEntries,
  findBibtexEntriesInContent,
}
