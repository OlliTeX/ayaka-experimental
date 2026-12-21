import useSetOverallTheme from '@/features/ide-settings/hooks/use-set-overall-theme'
import MaterialIcon from '@/shared/components/material-icon'
import OLTooltip from '@/shared/components/ol/ol-tooltip'
import { useUserSettingsContext } from '@/shared/context/user-settings-context'
import getMeta from '@/utils/meta'
import { OverallThemeMeta } from '@ol-types/project-settings'
import { useTranslation } from 'react-i18next'

const getIcon = (theme: OverallThemeMeta) => {
  switch (theme.val) {
    case 'light-':
      return 'light_mode'
    case 'system':
      return 'computer'
    default:
      return 'dark_mode'
  }
}

// Mirror useThemedPage's body attribute write synchronously on click, so the
// page theme switches immediately without waiting for a reload: context
// propagation reaches hooks mounted under the user-settings provider, but the
// body attribute is a document-level side effect this control owns.
const applyBodyTheme = (val: OverallThemeMeta) => {
  const isDark =
    val === '' || (val === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
  document.body.dataset.theme = isDark ? 'default' : 'light'
  delete document.body.dataset.initialTheme
}

export default function ThemeToggle() {
  const {
    userSettings: { overallTheme },
  } = useUserSettingsContext()
  const setOverallTheme = useSetOverallTheme()
  const overallThemes = getMeta('ol-overallThemes')
  const { t } = useTranslation()

  return (
    <fieldset className="dropdown-item theme-toggle">
      <legend>{t('theme')}</legend>
      <div className="theme-toggle-radios">
        {overallThemes.map(theme => (
          <OLTooltip
            key={theme.val}
            description={theme.name}
            id={`theme-switch-${theme.name}-tooltip`}
          >
            <div className="theme-toggle-radio">
              <input
                id={`theme-switch-${theme.name}`}
                type="radio"
                value={theme.val}
                checked={overallTheme === theme.val}
                onChange={() => {
                  setOverallTheme(theme.val)
                  applyBodyTheme(theme.val)
                }}
              />
              <label
                htmlFor={`theme-switch-${theme.name}`}
                aria-label={theme.name}
              >
                <MaterialIcon type={getIcon(theme)} />
              </label>
            </div>
          </OLTooltip>
        ))}
      </div>
    </fieldset>
  )
}
