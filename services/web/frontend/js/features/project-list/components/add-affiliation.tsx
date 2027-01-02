import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useProjectListContext } from '../context/project-list-context'
import getMeta from '../../../utils/meta'
import classNames from 'classnames'
import OLButton from '@/shared/components/ol/ol-button'
import {
  useSendProjectListMB,
  type AddAffiliationLocation,
} from '@/features/project-list/components/project-list-events'

export function useAddAffiliation() {
  const { totalProjectsCount } = useProjectListContext()
  const { isOverleaf } = getMeta('ol-ExposedSettings')
  const userAffiliations = getMeta('ol-userAffiliations') || []

  return {
    show: isOverleaf && totalProjectsCount > 0 && !userAffiliations.length,
  }
}

type AddAffiliationProps = {
  location: AddAffiliationLocation
  className?: string
}

function AddAffiliation({ location, className }: AddAffiliationProps) {
  const { t } = useTranslation()
  const { show } = useAddAffiliation()
  const sendProjectListMB = useSendProjectListMB()
  const containerRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const element = containerRef.current
    if (!element) {
      return
    }

    // a zero intersection ratio also covers the widget being hidden by CSS at
    // the current breakpoint, which is how the new project menu placement behaves
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) {
        return
      }
      observer.disconnect()
      sendProjectListMB('affiliation-widget-view', { location })
    })

    observer.observe(element)

    return () => observer.disconnect()
  }, [show, location, sendProjectListMB])

  if (!show) {
    return null
  }

  const classes = classNames(
    'add-affiliation',
    { 'text-center': location !== 'dashboard' },
    className
  )

  return (
    <div className={classes} ref={containerRef}>
      <p>
        {location === 'dashboard'
          ? t('are_you_at_an_institution')
          : t('are_you_affiliated_with_an_institution')}
      </p>
      <OLButton
        variant={location === 'dashboard' ? 'link' : 'secondary'}
        href="/user/settings"
        onClick={() =>
          sendProjectListMB('affiliation-widget-click', { location })
        }
      >
        {t('add_affiliation')}
      </OLButton>
    </div>
  )
}

export default AddAffiliation
