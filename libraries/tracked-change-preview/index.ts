/**
 * Builds sparse previews of an accept/reject tracked-change batch. A batch can
 * cover changes spread across the whole document, so the changes are first
 * clustered by proximity: each cluster becomes one preview, with its own
 * section path, start line and bounded slice of surrounding text. Web
 * assembles the diff, before/after context and truncation from that.
 *
 * MERGE_MAX_GAP is shared with
 * services/web/modules/notifications/app/src/emails/changeBlock.mjs, which
 * groups pending (not yet resolved) changes the same way.
 */

// Matches LaTeX sectioning commands: command name (1), short title (2), full
// title (3). Handles starred variants and one level of nested braces.
const SECTION_HEADER_PATTERN =
  /^\s*\\(part|chapter|section|subsection|subsubsection|paragraph|subparagraph)\*?(?:\[([^\]]*)\])?\{((?:[^{}]|\{[^{}]*\})*)\}/

const SECTION_LEVELS: Record<string, number> = {
  part: 0,
  chapter: 1,
  section: 2,
  subsection: 3,
  subsubsection: 4,
  paragraph: 5,
  subparagraph: 6,
}

const CONTEXT_PADDING_CHARS = 500

// Maximum gap, in characters, between two changes that still read as one
// preview.
export const MERGE_MAX_GAP = 50

export type ChangeOp = { i?: string; d?: string; p: number }

export type Change = {
  id?: string
  op: ChangeOp
  metadata?: { user_id?: string }
}

export type SparseChangePreview = {
  sectionPath: string[]
  startLine: number
  changes: ChangeOp[]
  /**
   * bounded doc slice around the changes, as the doc stood before the
   * accept/reject. Tracked-delete text is not in here: the delete already
   * removed it, so `d` is only recoverable from the change record.
   */
  slice: string
  /** absolute char offset of slice[0] in the full doc */
  sliceStart: number
  /**
   * authors of the changes in this cluster; used to address the notification,
   * not to render it
   */
  userIds: string[]
}

type SectionHeader = { lineIndex: number; level: number; title: string }

/**
 * Length a change occupies in document-content coordinate space. Inserts are
 * present in the document; deletes are zero-width (their text is no longer
 * there, so it doesn't shift later offsets). See ranges-tracker/index.cjs.
 */
export function contentLength(op: { i?: string }): number {
  return op.i?.length || 0
}

// Indexed lookups: one pass over the whole document, then cheap lookups. Use for many positions in the same lines.

/**
 * Character offset of the first character of each line, so position lookups
 * don't re-walk the document for every cluster.
 */
function buildLineStarts(lines: string[]): number[] {
  const starts: number[] = new Array(lines.length)
  let offset = 0
  for (let i = 0; i < lines.length; i++) {
    starts[i] = offset
    offset += lines[i].length + 1 // +1 for \n
  }
  return starts
}

/**
 * @returns 0-based line index
 */
function charPositionToLineIndex(
  lineStarts: number[],
  charPosition: number
): number {
  let low = 0
  let high = lineStarts.length - 1
  while (low < high) {
    const mid = Math.ceil((low + high) / 2)
    if (lineStarts[mid] > charPosition) {
      high = mid - 1
    } else {
      low = mid
    }
  }
  return low
}

/**
 * Collects every sectioning header in one pass, so per-cluster section lookup
 * doesn't rescan the document body.
 */
function collectSectionHeaders(lines: string[]): SectionHeader[] {
  const headers: SectionHeader[] = []
  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(SECTION_HEADER_PATTERN)
    if (!match) {
      continue
    }
    headers.push({
      lineIndex: i,
      level: SECTION_LEVELS[match[1]],
      title: match[2] || match[3],
    })
  }
  return headers
}

function sectionPathAtLine(
  headers: SectionHeader[],
  lineIndex: number
): string[] {
  const ancestors: string[] = []
  let maxLevel = Infinity
  for (let i = headers.length - 1; i >= 0; i--) {
    const header = headers[i]
    if (header.lineIndex > lineIndex) {
      continue
    }
    if (header.level >= maxLevel) {
      continue
    }
    ancestors.push(header.title)
    maxLevel = header.level
    if (header.level === 0) {
      break
    }
  }
  return ancestors.reverse()
}

// Scan lookups: no setup, cost grows with the position. Use for a single position; do not swap for the indexed lookups.

/**
 * @returns 1-based line number
 */
export function charPositionToLine(
  lines: string[],
  charPosition: number
): number {
  let offset = 0
  for (let i = 0; i < lines.length; i++) {
    // +1 accounts for the \n separator between lines, since charPosition is
    // calculated from the full doc string, which includes the \n characters
    const lineLength = lines[i].length + 1
    if (offset + lineLength > charPosition) {
      return i + 1 // +1 accounts for the line numbers in the editor being 1-indexed
    }
    offset += lineLength
  }
  return lines.length
}

export function findSectionPath(
  lines: string[],
  charPosition: number
): string[] | null {
  const lineIndex = charPositionToLine(lines, charPosition) - 1

  const ancestors: string[] = []
  let maxLevel = Infinity

  for (let i = lineIndex; i >= 0; i--) {
    const match = lines[i].match(SECTION_HEADER_PATTERN)
    if (!match) {
      continue
    }
    const level = SECTION_LEVELS[match[1]]
    if (level >= maxLevel) {
      continue
    }
    const shortTitle = match[2]
    const fullTitle = match[3]
    ancestors.push(shortTitle || fullTitle)
    maxLevel = level
    if (level === 0) {
      break
    }
  }

  if (ancestors.length === 0) {
    return null
  }
  return ancestors.reverse()
}

/**
 * Groups changes that sit close enough together to read as one preview.
 */
function clusterChanges(changes: Change[]): Change[][] {
  const sorted = [...changes].sort((a, b) => a.op.p - b.op.p)
  const clusters = [[sorted[0]]]
  for (let i = 1; i < sorted.length; i++) {
    const change = sorted[i]
    const cluster = clusters[clusters.length - 1]
    const previous = cluster[cluster.length - 1]
    const previousEnd = previous.op.p + contentLength(previous.op)
    if (change.op.p - previousEnd <= MERGE_MAX_GAP) {
      cluster.push(change)
    } else {
      clusters.push([change])
    }
  }
  return clusters
}

/**
 * Builds the sparse change previews that web hydrates into stored previews,
 * one per cluster of nearby changes.
 *
 * @param opts.changes - ranges-format change records
 * @param opts.lines - pre-change doc lines snapshot
 */
export function buildSparseChangePreviews({
  changes,
  lines,
}: {
  changes: Change[] | null | undefined
  lines: string[] | null | undefined
}): SparseChangePreview[] {
  if (!changes || !changes.length || !lines || !lines.length) {
    return []
  }

  const lineStarts = buildLineStarts(lines)
  const headers = collectSectionHeaders(lines)

  return clusterChanges(changes).map(cluster => {
    const firstPos = cluster[0].op.p
    const lastChange = cluster[cluster.length - 1]
    const lastEnd = lastChange.op.p + contentLength(lastChange.op)
    const lineIndex = charPositionToLineIndex(lineStarts, firstPos)

    const windowStart = Math.max(0, firstPos - CONTEXT_PADDING_CHARS)
    const windowEnd = lastEnd + CONTEXT_PADDING_CHARS

    const userIds = [
      ...new Set(
        cluster.flatMap(change =>
          change.metadata?.user_id ? [change.metadata.user_id] : []
        )
      ),
    ]

    return {
      sectionPath: sectionPathAtLine(headers, lineIndex),
      startLine: lineIndex + 1,
      changes: cluster.map(change => ({
        i: change.op.i,
        d: change.op.d,
        p: change.op.p,
      })),
      slice: extractWindow(lines, lineStarts, windowStart, windowEnd),
      sliceStart: windowStart,
      userIds,
    }
  })
}

/**
 * Extracts `lines.join('\n').slice(windowStart, windowEnd)` without
 * materializing the full joined text.
 */
function extractWindow(
  lines: string[],
  lineStarts: number[],
  windowStart: number,
  windowEnd: number
): string {
  let out = ''
  const firstLine = charPositionToLineIndex(lineStarts, windowStart)
  for (let i = firstLine; i < lines.length; i++) {
    const line = lines[i]
    const lineStart = lineStarts[i]
    const lineEnd = lineStart + line.length
    if (lineStart >= windowEnd) {
      break
    }
    if (lineEnd > windowStart) {
      const from = Math.max(0, windowStart - lineStart)
      const to = Math.min(line.length, windowEnd - lineStart)
      out += line.slice(from, to)
    }
    const hasTrailingNewline = i < lines.length - 1
    if (hasTrailingNewline && lineEnd >= windowStart && lineEnd < windowEnd) {
      out += '\n'
    }
  }
  return out
}
