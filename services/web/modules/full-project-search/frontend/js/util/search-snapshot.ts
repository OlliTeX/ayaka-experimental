import { Text } from '@codemirror/state'
import { RegExpCursor, SearchCursor, SearchQuery } from '@codemirror/search'
import { Snapshot } from '@overleaf/editor-core'
import { categorizer, regexpWordTest, stringWordTest } from './search'
import { sendSearchEvent } from '@/features/event-tracking/search-events'
import { populateEditorRedesignSegmentation } from '@/shared/hooks/use-editor-analytics'

export type Hit = {
  lineIndex: number
  matchIndex: number
  length: number
}

export type MatchedFile = {
  path: string
  lines: string[]
  hits: Hit[]
}

/**
 * The docs of a project, as a search reads them.
 */
export type SearchableDocs = {
  getDocPaths(): string[]
  getDocContents(path: string): string | null
}

/**
 * The editable docs of the snapshot the editor works on, including changes
 * history has not stored yet, so a search needs nothing flushed or fetched. A
 * doc the session never loaded has no content here; loading it is
 * `HistoryOtDocs.preloadDocs`'s job.
 */
export function historySnapshotDocs(snapshot: Snapshot): SearchableDocs {
  return {
    getDocPaths: () =>
      snapshot
        .getFilePathnames()
        .filter(path => snapshot.getFile(path)?.isEditable()),
    getDocContents: path =>
      snapshot.getFile(path)?.getContent({ filterTrackedDeletes: true }) ??
      null,
  }
}

const toLowerCase = (string: string) => string.toLowerCase()

export const searchSnapshot = async (
  docs: SearchableDocs,
  searchQuery: SearchQuery
) => {
  if (!searchQuery.search.trim().length) {
    return
  }

  const matchedFiles = new Map<string, MatchedFile>()

  const createCursor = (text: Text) => {
    if (searchQuery.regexp) {
      return new RegExpCursor(text, searchQuery.search, {
        ignoreCase: !searchQuery.caseSensitive,
        test: searchQuery.wholeWord ? regexpWordTest(categorizer) : undefined,
      })
    }

    return new SearchCursor(
      text,
      searchQuery.search,
      undefined,
      undefined,
      searchQuery.caseSensitive ? undefined : toLowerCase,
      searchQuery.wholeWord ? stringWordTest(text, categorizer) : undefined
    )
  }

  const docPaths = docs.getDocPaths()

  for (const path of docPaths) {
    const content = docs.getDocContents(path)
    if (content) {
      const lines = content.split('\n')
      const text = Text.of(lines)

      const cursor = createCursor(text)

      while (!cursor.next().done) {
        const { from, to } = cursor.value

        const matchedFile: MatchedFile = matchedFiles.get(path) ?? {
          path,
          lines,
          hits: [],
        }

        const line = text.lineAt(from)

        matchedFile.hits.push({
          lineIndex: line.number - 1,
          matchIndex: from - line.from,
          length: to - from,
        })

        matchedFiles.set(path, matchedFile)
      }
    }
  }

  const results = [...matchedFiles.values()].sort((a, b) =>
    a.path.localeCompare(b.path)
  )

  sendSearchEvent(
    'search-execute',
    populateEditorRedesignSegmentation({
      searchType: 'full-project',
      totalDocs: docPaths.length,
      totalResults: results.flatMap(file => file.hits).length,
    })
  )

  return results
}
