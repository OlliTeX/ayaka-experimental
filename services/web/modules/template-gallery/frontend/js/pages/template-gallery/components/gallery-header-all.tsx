import { useTranslation } from 'react-i18next'
import MaterialIcon from '@/shared/components/material-icon'
import OLCol from '@/shared/components/ol/ol-col'
import OLRow from '@/shared/components/ol/ol-row'

export default function GalleryHeaderAll() {
  const { t } = useTranslation()
  return (
    <>
    {/* owner r12 (A): the empty gallery-filters row is gone */}
    <div className="gallery-header">
      <OLRow>
        <OLCol md={12}>
          <h1 className="gallery-title">
                <MaterialIcon type="library_books" aria-hidden="true" />
            {/* owner review 2026-12-23 r10 (P): eyebrow decoration removed */}
            {t('latex_templates')}
          </h1>
        </OLCol>
      </OLRow>
      <div className="row">
        <div className="col-md-12">
          <p className="gallery-summary">{t('latex_templates_for_journal_articles')}
          </p>
        </div>
      </div>
    </div>
    </>
  )
}
