import { useTranslation } from 'react-i18next'
import { useDetachCompileContext as useCompileContext } from '@/shared/context/detach-compile-context'
import { useCallback } from 'react'
import ToggleSetting from '../toggle-setting'
import { useEditorAnalytics } from '@/shared/hooks/use-editor-analytics'

export default function DraftSetting() {
  const { draft, setDraft } = useCompileContext()
  const { t } = useTranslation()
  const { sendEvent } = useEditorAnalytics()

  const changeMode = useCallback(
    (draftEnabled: boolean) => {
      sendEvent('recompile-setting-changed', {
        setting: 'compile-mode',
        settingVal: draftEnabled,
      })
      setDraft(draftEnabled)
    },
    [sendEvent, setDraft]
  )

  return (
    <ToggleSetting
      id="draft"
      label={t('skip_images_draft_mode')}
      description={t('leaves_images_out')}
      onChange={changeMode}
      checked={draft}
    />
  )
}
