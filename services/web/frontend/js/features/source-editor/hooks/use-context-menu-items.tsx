import {
  useCodeMirrorStateContext,
  useCodeMirrorViewContext,
} from '@/features/source-editor/components/codemirror-context'
import { usePermissionsContext } from '@/features/ide-react/context/permissions-context'
import { useEditorPropertiesContext } from '@/features/ide-react/context/editor-properties-context'
import { useProjectContext } from '@/shared/context/project-context'
import useSynctex from '@/features/pdf-preview/hooks/use-synctex'
import { useDetachCompileContext } from '@/shared/context/detach-compile-context'
import { useLayoutContext } from '@/shared/context/layout-context'
import { useFeatureFlag } from '@/shared/context/split-test-context'
import { useTranslation } from 'react-i18next'
import { ReactNode, useCallback, useEffect, useRef } from 'react'
import importOverleafModules from '../../../../macros/import-overleaf-module.macro'
import {
  formatShortcut,
  useCommandRegistry,
} from '@/features/ide-react/context/command-registry-context'
import { closeContextMenuEffect } from '../extensions/context-menu'
import { useEditorManagerContext } from '@/features/ide-react/context/editor-manager-context'
import { useFileTreePathContext } from '@/features/file-tree/contexts/file-tree-path'
import { useContextMenuCommandDefinition } from './use-command-definitions'
import * as commands from '../extensions/toolbar/commands'
import {
  cutSelection,
  copySelection,
  pasteWithoutFormatting,
  pasteWithFormatting,
} from '../commands/clipboard'
import { showClipboardPasteErrorToast } from '../components/clipboard-toasts'
import { isVisual } from '../extensions/visual/visual'
import { useEditorContext } from '@/shared/context/editor-context'
import { useTrackingChangesMode } from '@/shared/hooks/use-tracking-changes-mode'
import {
  sendContextMenuEvent,
  ContextMenuItemSegmentation,
} from '../utils/context-menu-analytics'
import { isCursorOnEmptyLine } from '../utils/is-cursor-on-empty-line'
import { selectAll } from '@codemirror/commands'
import { useTrackedChangesActions } from '@/features/review-panel/hooks/use-tracked-changes-actions'
export type EditorContextMenuItem = {
  label: string
  handler: () => void | Promise<void>
  disabled: boolean
  show: boolean
  shortcut: string | undefined
  separatorAbove?: boolean
  leadingIcon?: ReactNode
}

// Menu items provided by modules define a segmentation key and a raw command;
// the consumer wraps the command with the analytics/close-menu handler.
// Items in the 'navigation' group go at the end of the "Jump to…" items; the
// others go at the end of the menu.
export type ModuleContextMenuItem = Omit<EditorContextMenuItem, 'handler'> & {
  key: ContextMenuItemSegmentation
  command: () => Promise<boolean> | boolean
  group?: 'navigation'
}

const contextMenuItemModules = importOverleafModules(
  'editorContextMenuItems'
) as {
  import: {
    default: () => ModuleContextMenuItem
  }
}[]

export const useContextMenuItems = (): {
  closeMenu: () => void
  onToggle: (show: boolean) => void
  menuItems: EditorContextMenuItem[]
} => {
  const view = useCodeMirrorViewContext()
  const state = useCodeMirrorStateContext()
  const permissions = usePermissionsContext()
  const { wantTrackChanges } = useEditorPropertiesContext()
  const { syncToPdf, syncToPdfInFlight, canSyncToPdf } = useSynctex()
  const { pdfUrl, pdfViewer } = useDetachCompileContext()
  const {
    detachRole,
    changeLayout,
    pdfLayout,
    view: ideView,
    focusMode,
  } = useLayoutContext()
  const visualPreviewEnabled = useFeatureFlag('visual-preview')
  const { t } = useTranslation()
  const { shortcuts } = useCommandRegistry()
  const { features } = useProjectContext()
  const requestedPdfSyncRef = useRef(false)
  const { setUpgradeTrackChangesModal } = useEditorContext()
  const trackingChangesMode = useTrackingChangesMode()
  const isReview = trackingChangesMode === 'review'
  const { changesInSelection, acceptChangesHandler, rejectChangesHandler } =
    useTrackedChangesActions()
  const { openDocWithId } = useEditorManagerContext()
  const { findEntityByPath } = useFileTreePathContext()
  const { commandName, commandDefinition } = useContextMenuCommandDefinition()

  const closeMenu = useCallback(() => {
    view.dispatch({ effects: closeContextMenuEffect.of(null) })
    view.focus()
  }, [view])

  // Handle closing the menu when it loses focus, e.g. click outside the editor
  const onToggle = (show: boolean) => {
    if (!show) {
      // Skip closing if a sync to PDF is in flight
      if (requestedPdfSyncRef.current) {
        return
      }

      closeMenu()
    }
  }

  // Wait for syncToPdf to finish before closing the menu
  useEffect(() => {
    if (requestedPdfSyncRef.current && !syncToPdfInFlight) {
      closeMenu()
      // Clear the synchronous flag when the close completes
      requestedPdfSyncRef.current = false
    }
  }, [syncToPdfInFlight, closeMenu])

  const hasSelection = !state.selection.main.empty
  const canEdit = permissions.write || permissions.trackedWrite

  // Determine layout states for PDF sync functionality
  const isPdfDetached = detachRole === 'detacher'
  const isEditorOnly =
    pdfLayout === 'flat' && ideView === 'editor' && !isPdfDetached

  const jumpToLocationInPdfEnabled = Boolean(
    pdfUrl && pdfViewer !== 'native' && !visualPreviewEnabled && canSyncToPdf
  )

  const wrapForContextMenu = useCallback(
    (
      item: ContextMenuItemSegmentation,
      command: () => Promise<boolean> | boolean
    ) =>
      async () => {
        sendContextMenuEvent('menu-click', {
          location: 'editor-context-menu',
          item,
        })
        const result = await command()
        if (result !== false) {
          view.focus()
          closeMenu()
        }
      },
    [view, closeMenu]
  )

  const getShortcut = useCallback(
    (id: string) => {
      const shortcut = shortcuts[id]?.[0]
      return shortcut ? formatShortcut(shortcut) : undefined
    },
    [shortcuts]
  )

  const inVisualMode = isVisual(view)

  // In the visual editor, pasting without formatting has its own shortcut. In
  // the code editor, pasting with formatting has no alternative shortcut, so
  // fall back to the regular paste shortcut.
  const pasteSpecialShortcut = inVisualMode
    ? getShortcut('paste-special')
    : undefined

  const handleCut = wrapForContextMenu('cut', () => cutSelection(view))
  const handleCopy = wrapForContextMenu('copy', () => copySelection(view))
  const handlePaste = wrapForContextMenu('paste', async () => {
    const result = await (inVisualMode
      ? pasteWithFormatting(view)
      : pasteWithoutFormatting(view))
    if (result === false) {
      showClipboardPasteErrorToast(getShortcut('paste'))
    }
    return result
  })
  const handlePasteSpecial = wrapForContextMenu(
    inVisualMode ? 'paste-without-formatting' : 'paste-with-formatting',
    async () => {
      const result = await (inVisualMode
        ? pasteWithoutFormatting(view)
        : pasteWithFormatting(view))
      if (result === false) {
        showClipboardPasteErrorToast(
          pasteSpecialShortcut ?? getShortcut('paste')
        )
      }
      return result
    }
  )
  const handleSelectAll = wrapForContextMenu('select-all', () =>
    selectAll(view)
  )
  const handleDelete = wrapForContextMenu('delete', () =>
    commands.deleteSelection(view)
  )

  const navigationModuleMenuItems: EditorContextMenuItem[] = []
  const moduleMenuItems: EditorContextMenuItem[] = []
  for (const {
    import: { default: useMenuItem },
  } of contextMenuItemModules) {
    // eslint-disable-next-line react-hooks/rules-of-hooks
    const { key, command, group, ...item } = useMenuItem()
    const menuItem = { ...item, handler: wrapForContextMenu(key, command) }
    if (group === 'navigation') {
      navigationModuleMenuItems.push(menuItem)
    } else {
      moduleMenuItems.push(menuItem)
    }
  }

  const handleToggleTrackChanges = wrapForContextMenu(
    wantTrackChanges ? 'back-to-editing' : 'suggest-edits',
    () => {
      // Matching the logic in review toggle to ensure consistency for server pro
      if (!features.trackChanges && !isReview) {
        setUpgradeTrackChangesModal({
          show: true,
          location: 'editor-context-menu',
        })
        return true
      }
      window.dispatchEvent(new Event('toggle-track-changes'))
      return true
    }
  )

  const handleComment = wrapForContextMenu('comment', () => {
    commands.addComment('editor-context-menu')
    return true
  })

  const handleAcceptChanges = wrapForContextMenu('accept-changes', () => {
    acceptChangesHandler()
    return true
  })

  const handleRejectChanges = wrapForContextMenu('reject-changes', () => {
    rejectChangesHandler()
    return true
  })

  const handleJumpToDefinition = wrapForContextMenu(
    'jump-to-definition',
    () => {
      if (!commandDefinition) {
        return true
      }
      const result = findEntityByPath(commandDefinition.path)
      if (result?.type === 'doc') {
        openDocWithId(result.entity._id, { gotoOffset: commandDefinition.pos })
      }
      return true
    }
  )

  // Sync-to-PDF is special: it needs to wait for async completion before closing
  const handleSyncToPdf = useCallback(() => {
    // Switch to split view only when in editor-only mode with non-detached PDF
    if (isEditorOnly) {
      changeLayout('sideBySide')
    }

    sendContextMenuEvent('menu-click', {
      location: 'editor-context-menu',
      item: 'jump-to-location-in-pdf',
    })
    sendContextMenuEvent('jump-to-location', {
      method: 'editor-context-menu',
      direction: 'code-location-in-pdf',
    })

    if (syncToPdf()) {
      requestedPdfSyncRef.current = true
      view.focus()
    } else {
      closeMenu()
    }
  }, [syncToPdf, view, changeLayout, isEditorOnly, closeMenu])

  // The first item shown in this group separates it from the clipboard items
  const navigationMenuItems: EditorContextMenuItem[] = [
    {
      label: t('jump_to_location_in_pdf'),
      handler: handleSyncToPdf,
      disabled: syncToPdfInFlight,
      show: jumpToLocationInPdfEnabled,
      shortcut: undefined,
      leadingIcon: 'picture_as_pdf',
    },
    {
      label: t('jump_to_command_definition'),
      handler: handleJumpToDefinition,
      disabled: !commandDefinition,
      show: Boolean(commandName),
      shortcut: undefined,
    },
    ...navigationModuleMenuItems,
  ]
    .filter(item => item.show)
    .map((item, index) => ({ ...item, separatorAbove: index === 0 }))

  return {
    closeMenu,
    onToggle,
    menuItems: [
      {
        label: t('cut'),
        handler: handleCut,
        disabled: false,
        show: canEdit,
        shortcut: getShortcut('cut'),
      },
      {
        label: t('copy'),
        handler: handleCopy,
        disabled: false,
        show: true,
        shortcut: getShortcut('copy'),
      },
      {
        label: t('paste'),
        handler: handlePaste,
        disabled: false,
        show: canEdit,
        shortcut: getShortcut('paste'),
      },
      {
        label: inVisualMode
          ? t('paste_without_formatting')
          : t('paste_with_formatting'),
        handler: handlePasteSpecial,
        disabled: false,
        show: canEdit,
        shortcut: pasteSpecialShortcut,
      },
      {
        label: t('select_all'),
        handler: handleSelectAll,
        disabled: false,
        show: true,
        shortcut: getShortcut('select-all'),
      },
      {
        label: t('delete'),
        handler: handleDelete,
        disabled: !hasSelection,
        show: canEdit,
        shortcut: undefined,
      },
      ...navigationMenuItems,
      {
        label: wantTrackChanges ? t('back_to_editing') : t('suggest_edits'),
        handler: handleToggleTrackChanges,
        disabled: false,
        separatorAbove: true,
        show: Boolean(canEdit && features.trackChangesVisible),
        shortcut: getShortcut('toggle-track-changes'),
      },
      {
        label: t('comment'),
        handler: handleComment,
        disabled: isCursorOnEmptyLine(state),
        show: permissions.comment && !focusMode,
        shortcut: getShortcut('insert-comment'),
      },
      {
        label: t('accept_selected_changes'),
        handler: handleAcceptChanges,
        disabled: false,
        show: permissions.write && changesInSelection.length > 0,
        shortcut: undefined,
      },
      {
        label: t('reject_selected_changes'),
        handler: handleRejectChanges,
        disabled: false,
        show: permissions.write && changesInSelection.length > 0,
        shortcut: undefined,
      },
      ...moduleMenuItems,
    ].filter(item => item.show),
  }
}
