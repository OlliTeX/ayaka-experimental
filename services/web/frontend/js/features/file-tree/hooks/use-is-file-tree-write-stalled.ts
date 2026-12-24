import useIsNetworkStalled from '@/features/ide-react/hooks/use-is-network-stalled'
import { useSnapshotContext } from '@/features/ide-react/context/snapshot-context'

/**
 * Whether a change to the file tree must be refused because the network is
 * stalled.
 *
 * Never where history owns the file tree: the history-OT client holds such a
 * change, in session storage, until real-time takes it. Actions that need the
 * server there and then (download, linked-file import) gate on
 * `useIsNetworkStalled` instead, and an upload on `useIsUploadStalled`.
 */
export default function useIsFileTreeWriteStalled(): boolean {
  const { historyOt } = useSnapshotContext()
  const isNetworkStalled = useIsNetworkStalled()
  return isNetworkStalled && !historyOt
}
