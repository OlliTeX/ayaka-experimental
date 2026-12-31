import ToggleSetting from '../toggle-setting'
import getMeta from '../../../../utils/meta'
import { useTranslation } from 'react-i18next'
import { useProjectSettingsContext } from '@/features/ide-settings/context/project-settings-context'
import { usePermissionsContext } from '@/features/ide-react/context/permissions-context'
import { useSetCompilationSettingWithEvent } from '@/features/ide-settings/hooks/use-set-compilation-setting'

export default function OptimizeCompilesSetting() {
  const { t } = useTranslation()
  const optimizedCompilesEnabled = Boolean(
    getMeta('ol-canUseOptimizedCompiles')
  )
  const png2pdfEnabled = Boolean(getMeta('ol-canUsePng2Pdf'))
  const {
    optimizedCompiles,
    setOptimizedCompiles,
    png2pdf,
    setPng2pdf,
  } = useProjectSettingsContext()
  const { write } = usePermissionsContext()
  const changeOptimizedCompiles = useSetCompilationSettingWithEvent(
    'optimize-compiles',
    (value: boolean) => {
      if (optimizedCompilesEnabled) {
        setOptimizedCompiles(value)
      } else {
        setPng2pdf(value)
      }
    }
  )

  return optimizedCompilesEnabled || png2pdfEnabled ? (
    <ToggleSetting
      id="optimizeCompiles"
      label={t('optimise_images_recommended')}
      description={t('speed_up_compiles_by_reusing_images')}
      disabled={!write}
      checked={optimizedCompiles ?? png2pdf}
      onChange={changeOptimizedCompiles}
    />
  ) : null
}
