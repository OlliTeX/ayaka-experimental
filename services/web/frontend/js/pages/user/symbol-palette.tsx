import { renderInReactLayout } from '@/react'
import { useTranslation } from 'react-i18next'
import '@/utils/meta'
import '@/utils/webpack-public-path'
import '@/infrastructure/error-reporter'
import '@/i18n'
import { SplitTestProvider } from '@/shared/context/split-test-context'
import { SymbolPaletteConfigProvider } from '../../../../modules/symbol-palette/frontend/js/context/symbol-palette-context'
import SymbolPaletteSettings from '../../../../modules/symbol-palette/frontend/js/components/symbol-palette-settings'

function SymbolPaletteSettingsPage() {
  const { t } = useTranslation()
  return (
    <div className="sp-page">
      <h1 className="ds-page-header-title sp-page-title"><span className="material-symbols" aria-hidden="true">palette</span>{t('symbol_palette')}</h1>
        <p className="ds-page-header-desc">{t('symbol_palette_page_desc')}</p>
      <SymbolPaletteConfigProvider>
        <div className="page-content-card card">
          <div className="card-body">
            <SymbolPaletteSettings />
          </div>
        </div>
      </SymbolPaletteConfigProvider>
    </div>
  )
}

renderInReactLayout('symbol-palette-page-root', () => (
  <SplitTestProvider>
    <SymbolPaletteSettingsPage />
  </SplitTestProvider>
))
