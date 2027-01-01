import { useState, useEffect } from 'react'
import { useProjectContext } from '../../../shared/context/project-context'
import { useSnapshotContext } from '@/features/ide-react/context/snapshot-context'
import { useFileTreePathContext } from '@/features/file-tree/contexts/file-tree-path'
import { debugConsole } from '@/utils/debugging'
import useAbortController from '../../../shared/hooks/use-abort-controller'
import { BinaryFile } from '@/features/file-view/types/binary-file'
import { useIsActiveEditorThemeDark } from '@/shared/hooks/use-active-editor-theme'
import classNames from 'classnames'

const MAX_FILE_SIZE = 2 * 1024 * 1024

export default function FileViewText({
  file,
  onLoad,
  onError,
}: {
  file: BinaryFile
  onLoad: () => void
  onError: () => void
}) {
  const { projectId } = useProjectContext()
  const { historyOt, liveFiles } = useSnapshotContext()
  const { pathInFolder } = useFileTreePathContext()
  const isDark = useIsActiveEditorThemeDark()

  const [textPreview, setTextPreview] = useState('')
  const [shouldShowDots, setShouldShowDots] = useState(false)
  const [inFlight, setInFlight] = useState(false)

  const fetchContentLengthController = useAbortController()
  const fetchDataController = useAbortController()

  const path = historyOt ? pathInFolder(file.id) : null
  const snapshotFiles = path ? liveFiles : undefined

  // The hash the snapshot could not serve, rather than a flag: content changes under
  // the same pathname -- a linked file refreshed, a collaborator replacing an upload --
  // and `FileView` is keyed by pathname, so this is not remounted for the new content.
  const [snapshotCannotServe, setSnapshotCannotServe] = useState<string>()
  const readFromSnapshot =
    Boolean(snapshotFiles) && snapshotCannotServe !== file.hash

  useEffect(() => {
    if (!snapshotFiles || !path) return

    const hash = file.hash
    let cancelled = false
    snapshotFiles
      .getFileText(path, { maxSize: MAX_FILE_SIZE })
      .then(content => {
        if (cancelled) return
        if (content == null) {
          setSnapshotCannotServe(hash)
          return
        }
        const byteLength = snapshotFiles.getFileByteLength(path)
        const truncated = byteLength != null && byteLength > MAX_FILE_SIZE
        setTextPreview(truncated ? content.replace(/\n.*$/, '') : content)
        setShouldShowDots(truncated)
        onLoad()
      })
      .catch(err => {
        debugConsole.error('Error reading file contents from the snapshot', err)
        if (!cancelled) setSnapshotCannotServe(hash)
      })

    return () => {
      cancelled = true
    }
    // `liveFiles` is memoised on the snapshot, which is mutated in place rather than
    // replaced, so the hash is what says the content has moved on.
  }, [snapshotFiles, path, file.hash, onLoad])

  useEffect(() => {
    if (readFromSnapshot) {
      return
    }
    if (inFlight) {
      return
    }
    const path = `/project/${projectId}/blob/${file.hash}`
    const fetchContentLengthTimeout = setTimeout(
      () => fetchContentLengthController.abort(),
      10000
    )
    let fetchDataTimeout: number | undefined
    fetch(path, { method: 'HEAD', signal: fetchContentLengthController.signal })
      .then(response => {
        if (!response.ok) throw new Error('HTTP Error Code: ' + response.status)
        return response.headers.get('Content-Length')
      })
      .then(fileSize => {
        let truncated = false
        const headers = new Headers()
        if (fileSize && Number(fileSize) > MAX_FILE_SIZE) {
          truncated = true
          headers.set('Range', `bytes=0-${MAX_FILE_SIZE}`)
        }
        fetchDataTimeout = window.setTimeout(
          () => fetchDataController.abort(),
          60000
        )
        const signal = fetchDataController.signal
        return fetch(path, { signal, headers }).then(response => {
          return response.text().then(text => {
            if (truncated) {
              text = text.replace(/\n.*$/, '')
            }

            setTextPreview(text)
            onLoad()
            setShouldShowDots(truncated)
          })
        })
      })
      .catch(err => {
        debugConsole.error('Error fetching file contents', err)
        onError()
      })
      .finally(() => {
        setInFlight(false)
        clearTimeout(fetchContentLengthTimeout)
        clearTimeout(fetchDataTimeout)
      })
  }, [
    readFromSnapshot,
    projectId,
    file.id,
    file.hash,
    onError,
    onLoad,
    inFlight,
    fetchContentLengthController,
    fetchDataController,
  ])
  return (
    Boolean(textPreview) && (
      <div
        className={classNames('text-preview', {
          'text-preview-dark': isDark,
        })}
      >
        <div className="scroll-container">
          <p>{textPreview}</p>
          {shouldShowDots && <p>...</p>}
        </div>
      </div>
    )
  )
}
