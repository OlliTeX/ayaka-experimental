import { TemplateGalleryProvider } from '../context/template-gallery-context'
import { useTranslation } from 'react-i18next'
import { SplitTestProvider } from '@/shared/context/split-test-context'
import { UserSettingsProvider } from '@/shared/context/user-settings-context'
import useWaitForI18n from '@/shared/hooks/use-wait-for-i18n'
import withErrorBoundary from '@/infrastructure/error-boundary'
import { GenericErrorBoundaryFallback } from '@/shared/components/generic-error-boundary-fallback'
import getMeta from '@/utils/meta'
import DefaultNavbar from '@/shared/components/navbar/default-navbar'
import { DsNavPageShell } from '@/shared/components/sidebar/ds-nav-page-shell'
import useThemedPage from '@/shared/hooks/use-themed-page'
import GalleryHeaderTagged from './gallery-header-tagged'
import GalleryHeaderAll from './gallery-header-all'
import TemplateGallery from './template-gallery'
import { GallerySearchRow, GallerySortRow } from './gallery-search-sort-header'
import OLPageContentCard from '@/shared/components/ol/ol-page-content-card'
import GalleryPopularTags from './gallery-popular-tags'

function TemplateGalleryRoot() {
  const { isReady } = useWaitForI18n()
  if (!isReady) {
    return null
  }
  return (
    <TemplateGalleryProvider>
      {/* useThemedPage (below) consumes SplitTestProvider context; provide it
          above the page content so hooks called in TemplateGalleryPageContent
          resolve (the shell provides it again for its own subtree). */}
      <SplitTestProvider>
        <UserSettingsProvider>
          <TemplateGalleryPageContent />
        </UserSettingsProvider>
      </SplitTestProvider>
    </TemplateGalleryProvider>
  )
}

function TemplateGalleryPageContent() {
  const { t } = useTranslation()
  useThemedPage()
  const navbarProps = getMeta('ol-navbar')
  const category = getMeta('ol-templateCategory')

  return (
    <DsNavPageShell header={<DefaultNavbar {...navbarProps} />}>
      <main id="main-content"
        className={`content content-page gallery ${category ? 'gallery-tagged' : ''}`}
      >
        <div className="container">
          {/* owner r12 (B): the rail switcher carries the categories on the
              tagged subpages too, not just on /templates */}
          <GalleryPopularTags />
          {category ? (
            <>
              <GalleryHeaderTagged category={category} />
              <TemplateGallery />
            </>
          ) : (
            <>
              <GalleryHeaderAll />
              <hr className="w-full border-muted mb-5" />
              {/* owner r20: the search bar stays page-level; everything below
              it (sort row, heading, grid) lives in a card */}
              <GallerySearchRow />
              <OLPageContentCard className="gallery-below-search-card">
                <GallerySortRow />
                <h2>{t('all_templates')}</h2>
                <TemplateGallery />
              </OLPageContentCard>
            </>
          )}
        </div>
      </main>
    </DsNavPageShell>
  )
}

export default withErrorBoundary(TemplateGalleryRoot, GenericErrorBoundaryFallback)
