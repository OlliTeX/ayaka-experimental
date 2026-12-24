import { useSnapshotContext } from '@/features/ide-react/context/snapshot-context'
import useIsBlobStored from './use-is-blob-stored'

/**
 * Whether an entity opens with no connection.
 *
 * Where history owns the file tree there is no doc to join: a doc is opened by reading
 * it out of the project snapshot, and a file that is not editable by reading the blob
 * kept on the device. What the client does not hold — a doc whose content has not
 * arrived, a file nobody has opened — needs the connection as much as joining a doc
 * does. See `DocumentContainer.openFromSnapshot` and `HistoryOtDocs.preloadDocsSoon`.
 *
 * Read on every render rather than remembered: content arrives without the snapshot
 * being replaced, and `docContentRevision` is what renders this again when it does.
 */
export default function useOpensFromTheSnapshot(pathname: string): boolean {
  const { historyOt, historyOtDocs, snapshot } = useSnapshotContext()

  const file = historyOt ? snapshot?.getFile(pathname) : undefined
  const fileHash =
    file && !file.isEditable() ? (file.getHash() ?? undefined) : undefined
  const fileIsStored = useIsBlobStored(fileHash)

  return Boolean(
    historyOt && (historyOtDocs.hasContentFor(pathname) || fileIsStored)
  )
}
