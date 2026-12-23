import getMeta from '@/utils/meta'
import { useRailSwitcherEntries } from '@/shared/components/sidebar/rail-switcher-entries'

export default function GalleryPopularTags() {
  const { templateLinks } = getMeta('ol-ExposedSettings') || []

  // owner review 2026-12-22 r9 (A): the categories live in the context
  // sensitive navbar now; the bulky grid icons are gone from the content
  const links = templateLinks?.filter(link => link.url.split('/').pop() !== 'all') ?? []
  // owner r12 (B): on /templates/<category> the current category is active
  const category = getMeta('ol-templateCategory')
  const activeLink = links.find(link => link.url.split('/').pop() === category)
  useRailSwitcherEntries(
    links.map(link => ({
      id: link.url,
      label: link.name,
      // owner review 2026-12-23 r10 (P): category descriptions live in the
      // rail hover tooltips now, not in the content zone
      title: link.description,
    })),
    activeLink ? activeLink.url : '',
    id => {
      window.location.href = id
    }
  )

  if(!templateLinks || templateLinks.length < 2) return null

  // owner review 2026-12-23 r11 (A): the content-zone grid is gone entirely;
  // the rail switcher carries the categories (descriptions as tooltips)
  return null
}
