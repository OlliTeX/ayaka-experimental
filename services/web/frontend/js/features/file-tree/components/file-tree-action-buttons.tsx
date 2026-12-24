import { useTranslation } from 'react-i18next'
import * as eventTracking from '../../../infrastructure/event-tracking'
import { useFileTreeActionable } from '@/features/file-tree/contexts/file-tree-actionable'
import { useFileTreeData } from '@/shared/context/file-tree-data-context'
import React from 'react'
import { useCommandProvider } from '@/features/ide-react/hooks/use-command-provider'
import { Command } from '@/features/ide-react/context/command-registry-context'
import { usePermissionsContext } from '@/features/ide-react/context/permissions-context'
import FileTreeActionButton from './file-tree-action-button'
import FileTreeAddButton from './file-tree-add-button'
import FileTreeSortButton from './file-tree-sort-button'
import { useRailContext } from '../../ide-react/context/rail-context'
import useIsFileTreeWriteStalled from '../hooks/use-is-file-tree-write-stalled'
import useIsUploadStalled from '@/features/file-tree/hooks/use-is-upload-stalled'

export default function FileTreeActionButtons({
  fileTreeExpanded,
}: {
  fileTreeExpanded: boolean
}) {
  const { t } = useTranslation()
  const { fileTreeReadOnly } = useFileTreeData()
  const { write } = usePermissionsContext()
  const { handlePaneCollapse } = useRailContext()
  const isWriteDisabledDueToNetworkStall = useIsFileTreeWriteStalled()
  const isUploadDisabledDueToNetworkStall = useIsUploadStalled()

  const {
    canCreate,
    canBulkDelete,
    startDeleting,
    startCreatingFolder,
    startCreatingDocOrFile,
    startUploadingDocOrFile,
  } = useFileTreeActionable()

  useCommandProvider(() => {
    if (!canCreate || fileTreeReadOnly || !write) return
    const commands: Command[] = [
      {
        label: t('new_file'),
        id: 'new_file',
        handler: ({ location }) => {
          eventTracking.sendMB('new-file-click', { location })
          startCreatingDocOrFile()
        },
        disabled: isWriteDisabledDueToNetworkStall,
      },
      {
        label: t('new_folder'),
        id: 'new_folder',
        handler: startCreatingFolder,
        disabled: isWriteDisabledDueToNetworkStall,
      },
    ]
    commands.push({
      label: t('upload_file'),
      id: 'upload_file',
      handler: ({ location }) => {
        eventTracking.sendMB('upload-click', { location })
        startUploadingDocOrFile()
      },
      disabled: isUploadDisabledDueToNetworkStall,
    })
    return commands
  }, [
    canCreate,
    fileTreeReadOnly,
    startCreatingDocOrFile,
    t,
    startCreatingFolder,
    startUploadingDocOrFile,
    write,
    isUploadDisabledDueToNetworkStall,
    isWriteDisabledDueToNetworkStall,
  ])

  // Sorting only changes how the tree is displayed for this user, so it stays
  // available to viewers, who get none of the actions that write.
  if (fileTreeReadOnly) {
    return (
      <div className="file-tree-toolbar-action-buttons">
        {fileTreeExpanded && <FileTreeSortButton />}
      </div>
    )
  }

  const createWithAnalytics = () => {
    eventTracking.sendMB('new-file-click', { location: 'toolbar' })
    startCreatingDocOrFile()
  }

  const uploadWithAnalytics = () => {
    eventTracking.sendMB('upload-click', { location: 'toolbar' })
    startUploadingDocOrFile()
  }

  return (
    <div className="file-tree-toolbar-action-buttons">
      {fileTreeExpanded && (
        <>
          {canCreate && (
            <FileTreeAddButton
              onNewFile={createWithAnalytics}
              onNewFolder={startCreatingFolder}
              onUpload={uploadWithAnalytics}
              createDisabled={isWriteDisabledDueToNetworkStall}
              uploadDisabled={isUploadDisabledDueToNetworkStall}
            />
          )}
          <FileTreeSortButton />
          {canBulkDelete && (
            <FileTreeActionButton
              id="delete"
              description={t('delete')}
              onClick={startDeleting}
              iconType="delete"
            />
          )}
        </>
      )}
      <FileTreeActionButton
        id="close"
        description={t('close')}
        onClick={handlePaneCollapse}
        iconType="close"
      />
    </div>
  )
}
