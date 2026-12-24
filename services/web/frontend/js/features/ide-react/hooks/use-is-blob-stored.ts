import { useCallback, useSyncExternalStore } from 'react'
import { useEditorSession } from '@/features/ide-react/context/editor-session-context'

export default function useIsBlobStored(hash: string | undefined): boolean {
  const { blobs } = useEditorSession()
  const getSnapshot = useCallback(
    () => (hash ? blobs.isStored(hash) : false),
    [blobs, hash]
  )
  return useSyncExternalStore(blobs.onStoredChanged, getSnapshot)
}
