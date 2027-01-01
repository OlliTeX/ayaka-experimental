import { useEffect, useState } from 'react'
import { useProjectContext } from '@/shared/context/project-context'
import { useSnapshotContext } from '@/features/ide-react/context/snapshot-context'
import { useFileTreePathContext } from '@/features/file-tree/contexts/file-tree-path'
import { debugConsole } from '@/utils/debugging'
import { BinaryFile } from '@/features/file-view/types/binary-file'

export default function useFileBlobUrl(file: BinaryFile): string | undefined {
  const { projectId } = useProjectContext()
  const { historyOt, liveFiles } = useSnapshotContext()
  const { pathInFolder } = useFileTreePathContext()

  const serverUrl = `/project/${projectId}/blob/${file.hash}`
  const path = historyOt ? pathInFolder(file.id) : null
  const readsFromBlobStore = Boolean(liveFiles && path)

  const [resolved, setResolved] = useState<{
    path: string
    hash: string
    url: string
    objectUrl?: string
  }>()

  useEffect(() => {
    if (!liveFiles || !path) return
    const hash = file.hash

    let cancelled = false
    liveFiles
      .getFileBytes(path)
      .then(bytes => {
        if (cancelled) return
        if (!bytes) {
          setResolved({ path, hash, url: serverUrl })
          return
        }
        const objectUrl = URL.createObjectURL(new Blob([bytes as BlobPart]))
        setResolved({ path, hash, url: objectUrl, objectUrl })
      })
      .catch(err => {
        debugConsole.error(err)
        if (!cancelled) setResolved({ path, hash, url: serverUrl })
      })

    return () => {
      cancelled = true
    }
  }, [liveFiles, path, file.hash, serverUrl])

  // Released once something has replaced it, not when the read that made it is torn
  // down: an effect re-run that lands on the same file goes on rendering this url
  // until the next one arrives, and a preview still loading from a revoked url fails.
  useEffect(() => {
    const objectUrl = resolved?.objectUrl
    if (!objectUrl) return
    return () => URL.revokeObjectURL(objectUrl)
  }, [resolved])

  if (!readsFromBlobStore) return serverUrl
  return resolved?.path === path && resolved.hash === file.hash
    ? resolved.url
    : undefined
}
