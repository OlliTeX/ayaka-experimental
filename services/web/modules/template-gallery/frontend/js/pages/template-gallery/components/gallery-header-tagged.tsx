import getMeta from '@/utils/meta'
import MaterialIcon from '@/shared/components/material-icon'
import OLCol from '@/shared/components/ol/ol-col'
import OLRow from '@/shared/components/ol/ol-row'
import { GallerySearchRow, GallerySortRow } from './gallery-search-sort-header'

export default function GalleryHeaderTagged({ category }) {
  const title = getMeta('og:title')
  const { templateLinks } = getMeta('ol-ExposedSettings') || []

  const description = templateLinks?.find(link => link.url.split("/").pop() === category)?.description
  const gotoAllLink = (category !== 'all')
  
  return (
    <div className="tagged-header-container">
      { category && (
        <>
          <OLRow>
            <OLCol xs={12} className="text-center">
              <h1 className="gallery-title">
                <MaterialIcon type="library_books" aria-hidden="true" />
                {title}
              </h1>
            </OLCol>
          </OLRow>
          <OLRow>
            <OLCol xs={12} className="text-center">
              <p className="gallery-summary">{description}</p>
            </OLCol>
          </OLRow>
        </>
      )}
      <GallerySearchRow />
      <GallerySortRow gotoAllLink={gotoAllLink} />
    </div>
  )
}
