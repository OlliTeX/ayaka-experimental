import { useTranslation } from 'react-i18next'
import useWaitForI18n from '@/shared/hooks/use-wait-for-i18n'
import OLPageContentCard from '@/shared/components/ol/ol-page-content-card'
import KeyBindingsCard from './key-bindings-card'

/**
 * Standalone user settings page for key bindings (`/user/keybind`).
 *
 * Wraps the shared KeyBindingsCard (mode selector + "Customize key bindings…"
 * manager) in the standard account-page layout. The card provides its own
 * UserSettingsProvider, reads the `ol-userSettings` meta, and persists changes
 * through the standard `saveUserSettings()` endpoint.
 */
function KeybindingsPageRoot() {
  const { isReady } = useWaitForI18n()
  const { t } = useTranslation()
  return (
    <div className="container">
          {isReady ? (
            <>
            <div className="page-header">
              <h1 className="ds-page-header-title"><span className="material-symbols" aria-hidden="true">keyboard</span>{t('keybindings')}</h1>
              <p className="ds-page-header-desc">{t('keybind_page_desc')}</p>
            </div>
            <OLPageContentCard>
              <KeyBindingsCard />
            </OLPageContentCard>
            </>
          ) : null}
    </div>
  )
}

export default KeybindingsPageRoot
