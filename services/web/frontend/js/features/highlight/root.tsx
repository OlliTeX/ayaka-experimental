import { useTranslation } from 'react-i18next'
import useWaitForI18n from '@/shared/hooks/use-wait-for-i18n'
import OLPageContentCard from '@/shared/components/ol/ol-page-content-card'
import getMeta from '@/utils/meta'
import { defaultSettings } from '@/shared/context/user-settings-context'
import HighlightForm from './highlight-form'

function HighlightContent() {
  const { t } = useTranslation()
  const initialTags = getMeta('ol-highlightTags') ?? defaultSettings.highlight

  return (
    <>
    <div className="page-header">
      <h1 className="ds-page-header-title"><span className="material-symbols" aria-hidden="true">brush</span>{t('highlight')}</h1>
      <p className="ds-page-header-desc">{t('highlight_page_description')}</p>
    </div>
    <OLPageContentCard>
      <HighlightForm initialTags={initialTags} />
    </OLPageContentCard>
    </>
  )
}

function HighlightRoot() {
  const { isReady } = useWaitForI18n()

  return (
    <div className="container highlight-page">
          {isReady ? <HighlightContent /> : null}
    </div>
  )
}

export default HighlightRoot
