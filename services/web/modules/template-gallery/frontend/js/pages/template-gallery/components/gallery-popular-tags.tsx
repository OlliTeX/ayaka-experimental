import getMeta from '@/utils/meta'
import { useTranslation } from 'react-i18next'
import { useRailSwitcherEntries } from '@/shared/components/sidebar/rail-switcher-entries'

export default function GalleryPopularTags() {
  const { t } = useTranslation()
  const { templateLinks } = getMeta('ol-ExposedSettings') || []

  // owner review 2026-12-22 r9 (A): the categories live in the context
  // sensitive navbar now; the bulky grid icons are gone from the content
  const links = templateLinks?.filter(link => link.url.split('/').pop() !== 'all') ?? []
  // owner r12 (B): on /templates/<category> the current category is active
  const category = getMeta('ol-templateCategory')
  const activeLink = links.find(link => link.url.split('/').pop() === category)
  // owner r14 (A2): an "All Templates" entry leads the list and links back to
  // the unfiltered gallery
  const allEntry = {
    id: '/templates',
    label: t('all_templates', 'All Templates'),
    title: t('all_templates_desc', 'Show every template from all categories.'),
    active: !activeLink,
  }
  useRailSwitcherEntries(
    [allEntry, ...links.map(link => ({
      id: link.url,
      label: link.name,
      // owner review 2026-12-23 r10 (P): category descriptions live in the
      // rail hover tooltips now, not in the content zone
      title: link.description,
      active: activeLink ? activeLink.url === link.url : false,
    })),
  ],
    '',
    id => {
      window.location.href = id
    }
  )

  if(!templateLinks || templateLinks.length < 2) return null

  // owner review 2026-12-23 r11 (A): the content-zone grid is gone entirely;
  // the rail switcher carries the categories (descriptions as tooltips)
  return null
}
