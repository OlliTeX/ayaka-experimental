import OError from '@overleaf/o-error'
import {
  hasDocumentMetadataFlag,
  isDocumentMetadata,
  withDocumentMetadataFlag,
} from './file_metadata.ts'
import Operation from './operation/index.ts'
import { DEFAULT_ROOT_DOC_EXTENSIONS } from './text_file_defaults.ts'
import type Snapshot from './snapshot.ts'
import type { FileMetadata, RootDocCandidate } from './types.ts'
import type { DOCUMENT_METADATA_KEYS } from './file_metadata.ts'

/**
 * Which doc a project opens on, and how history records that it is the one.
 *
 * History holds it as `main: true` on the file's metadata, and nothing derives it:
 * every writer that creates a project has to record it, or the project opens on no
 * doc at all. So the rule for choosing one, and the operations that write it, live
 * here rather than with any one of them.
 */

/** How much of a doc is read looking for its document class. */
const MAX_CONTENT_TO_SCAN = 30 * 1000

const ROOT_DOC_EXTENSION = new RegExp(
  `\\.(${DEFAULT_ROOT_DOC_EXTENSIONS.join('|')})$`,
  'i'
)

const MAIN_DOC_NAME = new RegExp(
  `(^|/)main\\.(${DEFAULT_ROOT_DOC_EXTENSIONS.join('|')})$`,
  'i'
)

/**
 * What choosing a root doc needs to know about a doc, or null where the doc could
 * never be the one: only a name a root doc may have can be, whatever the content says,
 * because the compiler is never given the file otherwise.
 *
 * Content rather than a store to read it from: a writer creating a project has every
 * doc's content in its hands as it stores it, and reading them back to answer this
 * would be a second read of each.
 *
 * Only the start of a doc is read, and each line only from its beginning: a data file
 * is a doc as far as history is concerned, and one 500KB line of it scanned for a
 * pattern that can only match at a line start is what used to lock up a CPU.
 */
function rootDocCandidate(
  pathname: string,
  content: string
): RootDocCandidate | null {
  if (!ROOT_DOC_EXTENSION.test(pathname)) return null
  return {
    pathname,
    length: content.length,
    declaresDocumentClass: content
      .substring(0, MAX_CONTENT_TO_SCAN)
      .split('\n')
      .some(line => /^\s*\\documentclass/.test(line)),
  }
}

function metadataOf(snapshot: Snapshot, pathname: string): FileMetadata {
  return snapshot.getFile(pathname)?.getMetadata() ?? {}
}

/**
 * Make the file at `pathname` the project's root doc.
 *
 * The change unsets `main` wherever it is now and sets it on the chosen file. Both are
 * needed: metadata is replaced wholesale rather than merged, and nothing stops two
 * files claiming it.
 *
 * A file carrying metadata that is not a doc flag came from outside the editor, and
 * cannot also be the root doc: history's metadata shapes do not combine, so the change
 * would have to throw that away to fit the doc one. Refused here rather than written.
 *
 * @return empty where history already records this file
 */
function setMainPathnameOperations(
  snapshot: Snapshot,
  pathname: string
): Operation[] {
  if (!isDocumentMetadata(metadataOf(snapshot, pathname))) {
    throw new OError('only a doc can be the root doc', { pathname })
  }

  return createMainDocumentMetadataOperations(snapshot, pathname, 'main')
}

/**
 * Make the file at pathname the project's main bibliography, unsetting the flag
 * wherever else it is set.
 *
 * @return empty where history already records this file
 */
function setMainBibliographyPathnameOperations(
  snapshot: Snapshot,
  pathname: string
): Operation[] {
  if (!isDocumentMetadata(metadataOf(snapshot, pathname))) {
    throw new OError('only a doc can be the main bibliography', { pathname })
  }
  return createMainDocumentMetadataOperations(
    snapshot,
    pathname,
    'mainBibliography'
  )
}

/**
 * @return empty where history already records this file
 */
function createMainDocumentMetadataOperations(
  snapshot: Snapshot,
  pathname: string,
  key: (typeof DOCUMENT_METADATA_KEYS)[number]
): Operation[] {
  const operations: Operation[] = []
  for (const candidate of snapshot.getFilePathnames().sort()) {
    const metadata = metadataOf(snapshot, candidate)
    const main = candidate === pathname
    if (hasDocumentMetadataFlag(metadata, key) === main) continue
    operations.push(
      Operation.setFileMetadata(
        candidate,
        withDocumentMetadataFlag(metadata, key, main)
      )
    )
  }
  return operations
}

/**
 * The likeliest root doc among candidates, for a writer that has no snapshot to
 * consult yet. chooseRootDoc applies the same rule to a snapshot.
 *
 * @return null where none of them could be it
 */
function chooseRootDocCandidate(
  candidates: Iterable<RootDocCandidate>
): RootDocCandidate | null {
  const ordered = [...candidates].sort(byLikelihoodOfBeingTheRootDoc)
  return (
    ordered.find(candidate => candidate.declaresDocumentClass) ??
    ordered.find(candidate => countSlashes(candidate.pathname) === 0) ??
    null
  )
}

/**
 * The doc a project should open on, and the operations that record it.
 *
 * Of the docs that declare a document class, the one nearest the project root
 * wins. Among siblings, the one named main (any case, any root doc extension)
 * wins, then the shortest by content length, then the first alphabetically. A
 * main file that only includes the others sits beside them and is shorter than
 * they are.
 *
 * If no doc declares a class, the likeliest doc at the project root is taken.
 * A doc below the root is more likely an orphaned chapter than the main file.
 *
 * A root doc that history already records is a user's choice and is kept.
 *
 * @param candidates the docs that could be it, as
 *        `rootDocCandidate` describes them
 * @return null where there is no
 *         candidate, and where one is already recorded
 */
function chooseRootDoc(
  snapshot: Snapshot,
  candidates: Iterable<RootDocCandidate>
): { pathname: string; operations: Operation[] } | null {
  if (snapshot.getPathnameWithDocFlag('main') !== undefined) return null

  // Only what the snapshot holds: a doc the caller could not write is not one the
  // project has, and recording it would leave `main` on a pathname with no file.
  const chosen = chooseRootDocCandidate(
    [...candidates].filter(
      candidate => snapshot.getFile(candidate.pathname) != null
    )
  )
  if (chosen === null) return null
  return {
    pathname: chosen.pathname,
    operations: setMainPathnameOperations(snapshot, chosen.pathname),
  }
}

function byLikelihoodOfBeingTheRootDoc(
  a: RootDocCandidate,
  b: RootDocCandidate
): number {
  const depth = countSlashes(a.pathname) - countSlashes(b.pathname)
  if (depth !== 0) return depth
  const mainA = MAIN_DOC_NAME.test(a.pathname)
  const mainB = MAIN_DOC_NAME.test(b.pathname)
  if (mainA !== mainB) return mainA ? -1 : 1
  if (a.length !== b.length) return a.length - b.length
  return a.pathname.localeCompare(b.pathname)
}

function countSlashes(pathname: string): number {
  let count = 0
  for (const character of pathname) {
    if (character === '/') count++
  }
  return count
}

export {
  chooseRootDoc,
  chooseRootDocCandidate,
  rootDocCandidate,
  setMainPathnameOperations,
  setMainBibliographyPathnameOperations,
}
