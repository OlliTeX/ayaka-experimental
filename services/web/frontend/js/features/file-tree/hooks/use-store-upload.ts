import { useCallback, useEffect, useRef } from 'react'
import {
  AddFileOperation,
  prepareUpload,
  safePathname,
  uploadOperations,
  type Snapshot,
} from '@overleaf/editor-core'
import { usePermissionsContext } from '@/features/ide-react/context/permissions-context'
import { useEditorSession } from '@/features/ide-react/context/editor-session-context'
import { useSnapshotContext } from '@/features/ide-react/context/snapshot-context'
import { useEditorPropertiesContext } from '@/features/ide-react/context/editor-properties-context'
import getMeta from '@/utils/meta'
import { NoRoomToHoldError } from '@/infrastructure/offline-mode'
import { debugConsole } from '@/utils/debugging'
import { StoreUploadError } from '../util/history-upload'
import { MAX_NAME_LENGTH } from '../util/store-upload-message'
import { isBlockedFilename, isCleanFilename } from '../util/safe-path'

function isTakenPathname(pathname: string) {
  const names = pathname.split('/')
  return (
    safePathname.isClean(pathname) &&
    names.every(isCleanFilename) &&
    !isBlockedFilename(pathname) &&
    names[names.length - 1].length <= MAX_NAME_LENGTH
  )
}

// Not `signal.throwIfAborted()`, which Safari only has from 15.4.
function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw signal.reason
}

function clashesWithFolder(snapshot: Snapshot, pathname: string) {
  return snapshot
    .getFilePathnames()
    .some(
      other =>
        other.startsWith(`${pathname}/`) || pathname.startsWith(`${other}/`)
    )
}

export function useStoreUpload() {
  const { write } = usePermissionsContext()
  const editorSession = useEditorSession()
  const { snapshot, applyHistoryOtChange, historyOtDocs } = useSnapshotContext()
  const { wantTrackChanges } = useEditorPropertiesContext()

  // Uppy keeps the uploader it was first given.
  const current = useRef({
    write,
    snapshot,
    applyHistoryOtChange,
    wantTrackChanges,
  })
  useEffect(() => {
    current.current = {
      write,
      snapshot,
      applyHistoryOtChange,
      wantTrackChanges,
    }
  }, [write, snapshot, applyHistoryOtChange, wantTrackChanges])

  const store = useCallback(
    async (pathname: string, data: Blob, signal?: AbortSignal) => {
      // Not a 403, which the dialogs read as a lost session, to log in again.
      if (!current.current.write) {
        throw new StoreUploadError('not_allowed')
      }
      if (!isTakenPathname(pathname)) {
        throw new StoreUploadError('invalid_filename')
      }
      if (!current.current.snapshot) {
        throw new Error('history-ot snapshot is unavailable')
      }
      if (clashesWithFolder(current.current.snapshot, pathname)) {
        throw new StoreUploadError('duplicate_file_name')
      }

      const { textExtensions, editableFilenames } =
        getMeta('ol-ExposedSettings')
      const userId = getMeta('ol-user_id')
      const trackAs =
        current.current.wantTrackChanges && userId
          ? { userId, ts: new Date() }
          : undefined
      const upload = await prepareUpload(
        new Uint8Array(await data.arrayBuffer()),
        { pathname, tracking: trackAs },
        {
          textExtensions,
          editableFilenames,
          maxDocLength: getMeta('ol-maxDocLength'),
        }
      )
      if (
        upload.text != null &&
        current.current.snapshot?.getFile(pathname)?.isEditable()
      ) {
        try {
          await historyOtDocs.readDoc(pathname)
        } catch (error) {
          debugConsole.error(error)
          throw new StoreUploadError('file_not_available_offline')
        }
      }

      throwIfAborted(signal)

      const importedAt = new Date()
      const operations = () =>
        uploadOperations(
          current.current.snapshot?.getFile(pathname),
          pathname,
          upload,
          { importedAt, tracking: trackAs }
        )
      let built = operations()
      if (built.some(op => op instanceof AddFileOperation)) {
        try {
          await editorSession.blobs.hold(
            upload.contents.map(({ blob, bytes }) => ({
              hash: blob.getHash(),
              bytes,
            }))
          )
        } catch (error) {
          if (error instanceof NoRoomToHoldError) {
            throw new StoreUploadError('no_room_to_keep_upload')
          }
          throw error
        }
        // NOTE: too late to cancel once the content is held, as content no change
        // names is never sent or let go of. The tree can change meanwhile.
        built = operations()
      }
      current.current.applyHistoryOtChange(built)
    },
    [editorSession, historyOtDocs]
  )
  return editorSession.durable && editorSession.blobs.holdsUploads
    ? store
    : null
}
