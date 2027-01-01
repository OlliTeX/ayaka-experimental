import { useCallback, useEffect, useState } from 'react'
import { Ranges } from '../context/ranges-context'
import { useProjectContext } from '@/shared/context/project-context'
import { getJSON } from '@/infrastructure/fetch-json'
import useSocketListener from '@/features/ide-react/hooks/use-socket-listener'
import { useConnectionContext } from '@/features/ide-react/context/connection-context'
import getMeta from '@/utils/meta'
import {
  buildProjectRangesFromLiveSnapshot,
  buildProjectRangesFromSnapshot,
} from '@/features/review-panel/utils/snapshot-ranges'
import { HISTORY_DOC_STAGE } from '@/features/ide-react/editor/ot-migration-stages'
import { useSnapshotContext } from '@/features/ide-react/context/snapshot-context'
import { MainDocument } from '../../../../../types/project-settings'
import { debugConsole } from '@/utils/debugging'

/**
 * Whether the project's ranges come from its history rather than from the
 * endpoint that serves them out of mongo.
 */
function rangesFromHistory() {
  return getMeta('ol-otMigrationStage') >= HISTORY_DOC_STAGE
}

/**
 * The key a doc's ranges are stored under in the map below: its pathname once they
 * come from history, which is how the snapshot addresses a file, and its mongo doc
 * id while they come from the ranges endpoint.
 */
export function projectRangesKey(doc: MainDocument) {
  return rangesFromHistory() ? doc.path : doc.doc.id
}

export default function useProjectRanges() {
  const { projectId } = useProjectContext()
  const [error, setError] = useState<Error>()
  const [projectRanges, setProjectRanges] = useState<Map<string, Ranges>>()
  const [loading, setLoading] = useState(true)
  const { socket } = useConnectionContext()
  const fromHistory = rangesFromHistory()
  const { projectSnapshot } = useProjectContext()

  const {
    historyOt,
    snapshot: liveSnapshot,
    snapshotRevision,
    docContentRevision,
    commentRevision,
  } = useSnapshotContext()

  // Surface a failed refresh and stop loading either way, or the panel spins
  // for the rest of the session.
  const refreshHistoryOTRanges = useCallback(() => {
    projectSnapshot
      .refresh()
      .then(() => {
        setProjectRanges(buildProjectRangesFromSnapshot(projectSnapshot))
        setError(undefined)
      })
      .catch(error => {
        debugConsole.error(error)
        setError(error)
      })
      .finally(() => setLoading(false))
  }, [projectSnapshot])

  useEffect(() => {
    if (historyOt) {
      if (!liveSnapshot) return // still loading
      setProjectRanges(buildProjectRangesFromLiveSnapshot(liveSnapshot))
      setLoading(false)
    } else if (fromHistory) {
      refreshHistoryOTRanges()
    } else {
      setLoading(true)
      getJSON<{ id: string; ranges: Ranges }[]>(`/project/${projectId}/ranges`)
        .then(data => {
          setProjectRanges(
            new Map(
              data.map(item => [
                item.id,
                {
                  docId: item.id,
                  changes: item.ranges.changes ?? [],
                  comments: item.ranges.comments ?? [],
                },
              ])
            )
          )
        })
        .catch(error => setError(error))
        .finally(() => setLoading(false))
    }
    // The snapshot is mutated in place, so the revisions are what signal that
    // its files, or their content, changed.
  }, [
    projectId,
    fromHistory,
    historyOt,
    refreshHistoryOTRanges,
    liveSnapshot,
    snapshotRevision,
    docContentRevision,
    commentRevision,
  ])

  useSocketListener(
    socket,
    'accept-changes',
    useCallback((docId: string, entryIds: string[]) => {
      setProjectRanges(prevProjectRanges => {
        if (!prevProjectRanges) {
          return prevProjectRanges
        }

        const ranges = prevProjectRanges.get(docId)
        if (!ranges) {
          return prevProjectRanges
        }
        const updatedProjectRanges = new Map(prevProjectRanges)

        updatedProjectRanges.set(docId, {
          ...ranges,
          changes: ranges.changes.filter(
            change => !entryIds.includes(change.id)
          ),
        })

        return updatedProjectRanges
      })
    }, [])
  )

  return { projectRanges, error, loading }
}
