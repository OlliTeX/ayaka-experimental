import useIsNetworkStalled from '@/features/ide-react/hooks/use-is-network-stalled'
import { useEditorSession } from '@/features/ide-react/context/editor-session-context'
import useIsFileTreeWriteStalled from './use-is-file-tree-write-stalled'

export default function useIsUploadStalled(): boolean {
  const { durable, blobs } = useEditorSession()
  const isNetworkStalled = useIsNetworkStalled()
  const isWriteStalled = useIsFileTreeWriteStalled()
  return durable && blobs.holdsUploads ? isWriteStalled : isNetworkStalled
}
