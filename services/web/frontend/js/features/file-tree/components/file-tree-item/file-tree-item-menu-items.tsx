import { useCallback, useState, type ElementType } from 'react'
import importOverleafModules from '../../../../../macros/import-overleaf-module.macro'
import { useTranslation } from 'react-i18next'
import * as eventTracking from '../../../../infrastructure/event-tracking'
import { useProjectContext } from '@/shared/context/project-context'
import getMeta from '@/utils/meta'

import {
  OLDropdownDivider,
  OLDropdownItem,
} from '@/shared/components/ol/ol-dropdown-menu'
import { useFileTreeActionable } from '../../contexts/file-tree-actionable'
import useIsNetworkStalled from '@/features/ide-react/hooks/use-is-network-stalled'
import useIsFileTreeWriteStalled from '../../hooks/use-is-file-tree-write-stalled'
import useIsUploadStalled from '@/features/file-tree/hooks/use-is-upload-stalled'
import { useEditorManagerContext } from '@/features/ide-react/context/editor-manager-context'
import { downloadFileFromUrl } from '@/utils/download-file'
import { useFileTreePathContext } from '../../contexts/file-tree-path'
import { debugConsole } from '@/utils/debugging'
import { duplicateFile } from '../../util/duplicate-file'
import {
  showFileDuplicated,
  showFileDuplicateError,
} from '../file-tree-duplicate-toasts'

// How long to give the ops the client is holding before downloading anyway: the
// same as a compile waits for them. A download of what the server has is worth
// more than no download at all.
const PENDING_OP_MAX_WAIT = 10000

const fileTreeContextMenuItems = importOverleafModules(
  'fileTreeContextMenuItems'
) as {
  import: { default: ElementType }
  path: string
}[]

function FileTreeItemMenuItems() {
  const { t } = useTranslation()

  const {
    canRename,
    canDelete,
    canCreate,
    startRenaming,
    startDeleting,
    startCreatingFolder,
    startCreatingDocOrFile,
    startUploadingDocOrFile,
    downloadPath,
    downloadFromSnapshot,
    downloadFromSnapshotNeedsNetwork,
    selectedEntity,
    parentFolderId,
    isDuplicate,
    canSetRootDocId,
    setRootDocId,
  } = useFileTreeActionable()
  const selectedFileName = selectedEntity?.entity.name

  const { pathInFolder } = useFileTreePathContext()

  const { projectId, project } = useProjectContext()
  const projectOwner = project?.owner?._id
  const { openDocs } = useEditorManagerContext()

  const downloadWithAnalytics = useCallback(() => {
    // we are only interested in downloads of bib files WRT analytics, for the purposes of promoting the tpr integrations
    if (selectedFileName?.endsWith('.bib')) {
      eventTracking.sendMB('download-bib-file', { projectOwner })
    }
  }, [selectedFileName, projectOwner])

  /**
   * Download what the server serves once this session's held-back edits have
   * been sent, so the file that arrives is the file on screen.
   */
  const downloadOnceSaved = useCallback(
    (event: React.MouseEvent<HTMLElement>) => {
      downloadWithAnalytics()
      if (!openDocs.hasUnsavedChanges()) return

      // Read before yielding: the event says nothing about its target afterwards.
      const link = event.currentTarget as HTMLAnchorElement
      const { href, download } = link
      event.preventDefault()

      openDocs
        .awaitBufferedOps(AbortSignal.timeout(PENDING_OP_MAX_WAIT))
        .then(() => downloadFileFromUrl(href, download))
    },
    [downloadWithAnalytics, openDocs]
  )

  const copyPath = useCallback(() => {
    if (!selectedEntity) return
    const path = pathInFolder(selectedEntity.entity._id)
    if (!path) return
    navigator.clipboard.writeText(path).catch(debugConsole.error)
  }, [pathInFolder, selectedEntity])

  // Duplicate is offered for real file content: binary file refs and
  // ordinary text documents (LaTeX / .bib, ...). Excluded: folders, and
  // linked-file documents whose content is owned by an external provider
  // (Zotero / Mendeley / linked project files) — copying their cached
  // content is not meaningful.
  const selectedDocEntity =
    selectedEntity?.type === 'doc' ? selectedEntity.entity : null
  const isLinkedFileDoc = !!(
    (selectedDocEntity as { linkedFileData?: { provider?: string } })
      ?.linkedFileData?.provider
  )

  const canDuplicate =
    canCreate &&
    (selectedEntity?.type === 'fileRef' ||
      (selectedEntity?.type === 'doc' && !isLinkedFileDoc)) &&
    !!downloadPath &&
    !!selectedFileName

  const [duplicating, setDuplicating] = useState(false)
  const duplicate = useCallback(() => {
    if (duplicating || !downloadPath || !selectedFileName) {
      return
    }
    setDuplicating(true)
    duplicateFile({
      projectId,
      downloadPath,
      folderId: parentFolderId ?? '',
      sourceName: selectedFileName,
      exists: name => isDuplicate(parentFolderId ?? '', name),
      csrfToken: (getMeta('ol-csrfToken') as string) || '',
    })
      .then(result => {
        if (result.ok) {
          showFileDuplicated(result.name)
        } else {
          showFileDuplicateError(result.error)
        }
      })
      .finally(() => setDuplicating(false))
  }, [
    duplicating,
    downloadPath,
    selectedFileName,
    projectId,
    parentFolderId,
    isDuplicate,
  ])

  const createWithAnalytics = useCallback(() => {
    eventTracking.sendMB('new-file-click', { location: 'file-menu' })
    startCreatingDocOrFile()
  }, [startCreatingDocOrFile])

  const uploadWithAnalytics = useCallback(() => {
    eventTracking.sendMB('upload-click', { location: 'file-menu' })
    startUploadingDocOrFile()
  }, [startUploadingDocOrFile])

  const downloadFromSnapshotWithAnalytics = useCallback(() => {
    downloadWithAnalytics()
    downloadFromSnapshot?.()
  }, [downloadFromSnapshot, downloadWithAnalytics])

  // A download needs the server there and then; the other actions are changes, which a
  // file tree in history keeps until it can send them.
  const isDisabledDueToNetworkStall = useIsNetworkStalled()
  const isWriteDisabledDueToNetworkStall = useIsFileTreeWriteStalled()
  const isUploadDisabledDueToNetworkStall = useIsUploadStalled()

  return (
    <>
      {canRename ? (
        <li role="none">
          <OLDropdownItem
            onClick={startRenaming}
            disabled={isWriteDisabledDueToNetworkStall}
          >
            {t('rename')}
          </OLDropdownItem>
        </li>
      ) : null}
      {selectedEntity ? (
        <li role="none">
          <OLDropdownItem onClick={copyPath}>{t('copy_path')}</OLDropdownItem>
        </li>
      ) : null}
      {downloadPath ? (
        <li role="none">
          <OLDropdownItem
            href={downloadPath}
            onClick={downloadOnceSaved}
            download={selectedFileName}
            disabled={isDisabledDueToNetworkStall}
          >
            {t('download')}
          </OLDropdownItem>
        </li>
      ) : downloadFromSnapshot ? (
        <li role="none">
          {/* No link: the item writes the file itself rather than sending the browser
              to a server that has nothing to serve. */}
          <OLDropdownItem
            onClick={downloadFromSnapshotWithAnalytics}
            disabled={
              downloadFromSnapshotNeedsNetwork && isDisabledDueToNetworkStall
            }
          >
            {t('download')}
          </OLDropdownItem>
        </li>
      ) : null}
      {canDuplicate ? (
        <li role="none">
          <OLDropdownItem
            onClick={duplicate}
            disabled={isWriteDisabledDueToNetworkStall || duplicating}
          >
            {t('duplicate')}
          </OLDropdownItem>
        </li>
      ) : null}
      {canSetRootDocId ? (
        <>
          <OLDropdownDivider />
          <li role="none">
            <OLDropdownItem
              onClick={setRootDocId}
              disabled={isWriteDisabledDueToNetworkStall}
            >
              {t('set_as_main_document')}
            </OLDropdownItem>
          </li>
        </>
      ) : null}
      {canDelete ? (
        <>
          <OLDropdownDivider />
          <li role="none">
            <OLDropdownItem
              onClick={startDeleting}
              disabled={isWriteDisabledDueToNetworkStall}
            >
              {t('delete')}
            </OLDropdownItem>
          </li>
        </>
      ) : null}
      {canCreate ? (
        <>
          <OLDropdownDivider />
          <li role="none">
            <OLDropdownItem
              onClick={createWithAnalytics}
              disabled={isWriteDisabledDueToNetworkStall}
            >
              {t('new_file')}
            </OLDropdownItem>
          </li>
          <li role="none">
            <OLDropdownItem
              onClick={startCreatingFolder}
              disabled={isWriteDisabledDueToNetworkStall}
            >
              {t('new_folder')}
            </OLDropdownItem>
          </li>
          <li role="none">
            <OLDropdownItem
              onClick={uploadWithAnalytics}
              disabled={isUploadDisabledDueToNetworkStall}
            >
              {t('upload')}
            </OLDropdownItem>
          </li>
        </>
      ) : null}
      {fileTreeContextMenuItems.map(
        ({ import: { default: ContextMenuItem }, path }) => (
          <ContextMenuItem
            key={path}
            fileName={selectedFileName ?? null}
            downloadPath={downloadPath}
            parentFolderId={parentFolderId ?? ''}
            isDuplicate={(name: string) =>
              isDuplicate(parentFolderId ?? '', name)
            }
          />
        )
      )}
    </>
  )
}

export default FileTreeItemMenuItems
