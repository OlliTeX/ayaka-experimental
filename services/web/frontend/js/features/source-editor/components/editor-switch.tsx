import { ChangeEvent, FC, memo, useCallback, useId } from 'react'
import OLTooltip from '@/shared/components/ol/ol-tooltip'
import { sendMB } from '../../../infrastructure/event-tracking'
import { useTranslation } from 'react-i18next'
import { useEditorOpenDocContext } from '@/features/ide-react/context/editor-open-doc-context'
import { useEditorPropertiesContext } from '@/features/ide-react/context/editor-properties-context'
import SplitTestBadge from '@/shared/components/split-test-badge'
import { getFileExtension, isMarkdownFile } from '../utils/file'
import { isVisualEditorAvailable } from '../utils/visual-editor'
import { useReviewPanelOverridesVisualEditor } from '../hooks/use-review-panel-overrides-visual-editor'
import { useRailContext } from '@/features/ide-react/context/rail-context'

function EditorSwitch() {
  const { t } = useTranslation()
  const { showVisual: visual, setShowVisual: setVisual } =
    useEditorPropertiesContext()
  const { openDocName } = useEditorOpenDocContext()
  const inputId = useId()

  const richTextAvailable = openDocName
    ? isVisualEditorAvailable(openDocName)
    : false
  const reviewPanelOverridesVisualEditor = useReviewPanelOverridesVisualEditor()
  const { setIsOpen: setRailIsOpen } = useRailContext()
  const extension = getFileExtension(openDocName || '') ?? ''

  const handleChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const editorType = event.target.value

      switch (editorType) {
        case 'cm6':
          setVisual(false)
          break

        case 'rich-text':
          setVisual(true)
          if (reviewPanelOverridesVisualEditor) {
            setRailIsOpen(false)
          }
          break
      }

      sendMB('editor-switch-change', { editorType, extension })
    },
    [extension, setVisual, reviewPanelOverridesVisualEditor, setRailIsOpen]
  )

  const showVisualChecked =
    richTextAvailable && visual && !reviewPanelOverridesVisualEditor

  return (
    <div
      className="editor-toggle-switch"
      aria-label={t('toolbar_code_visual_editor_switch')}
    >
      <form>
        <fieldset className="toggle-switch">
          <legend className="visually-hidden">Editor mode.</legend>

          <input
            type="radio"
            name="editor"
            value="cm6"
            id={inputId}
            className="toggle-switch-input"
            checked={!showVisualChecked}
            onChange={handleChange}
          />
          <label htmlFor={inputId} className="toggle-switch-label">
            <span>{t('code')}</span>
          </label>

          <RichTextToggle
            checked={showVisualChecked}
            disabled={!richTextAvailable}
            handleChange={handleChange}
          />
        </fieldset>
      </form>
      {isMarkdownFile(openDocName || '') && (
        <SplitTestBadge
          splitTestName="markdown-visual"
          displayOnVariants={['enabled']}
        />
      )}
    </div>
  )
}

const RichTextToggle: FC<{
  checked: boolean
  disabled: boolean
  handleChange: (event: ChangeEvent<HTMLInputElement>) => void
}> = ({ checked, disabled, handleChange }) => {
  const { t } = useTranslation()
  const inputId = useId()

  const toggle = (
    <span>
      <input
        type="radio"
        name="editor"
        value="rich-text"
        id={inputId}
        className="toggle-switch-input"
        checked={checked}
        onChange={handleChange}
        disabled={disabled}
      />
      <label htmlFor={inputId} className="toggle-switch-label">
        <span>{t('visual')}</span>
      </label>
    </span>
  )

  if (disabled) {
    return (
      <OLTooltip
        description={t('visual_editor_does_not_support_this_file_type')}
        id="rich-text-toggle-tooltip"
        overlayProps={{ placement: 'bottom' }}
        tooltipProps={{ className: 'tooltip-wide' }}
      >
        {toggle}
      </OLTooltip>
    )
  }

  return (
    <OLTooltip
      id="rich-text-toggle-tooltip"
      description={t('toolbar_change_editor_mode')}
      overlayProps={{ placement: 'bottom' }}
      tooltipProps={{ className: 'tooltip-wide' }}
    >
      {toggle}
    </OLTooltip>
  )
}

export default memo(EditorSwitch)
