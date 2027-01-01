import { FC } from 'react'
import { ToolbarButton } from '@/features/source-editor/components/toolbar/toolbar-button'
import type { EditorView } from '@codemirror/view'
import { useTranslation } from 'react-i18next'

export const ToggleSearchButton: FC<{
  command: (view: EditorView) => void
  active: boolean
  shortcut?: string
  focusEditorAfterCommand?: boolean
}> = ({ command, active, shortcut, focusEditorAfterCommand = true }) => {
  const { t } = useTranslation()

  return (
    <ToolbarButton
      id="toolbar-toggle-search"
      label={t('toolbar_search_file')}
      command={command}
      active={active}
      focusEditorAfterCommand={focusEditorAfterCommand}
      icon="search"
      shortcut={shortcut}
    />
  )
}
