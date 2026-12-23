import getMeta from '@/utils/meta'
import { useRailSwitcherEntries } from '@/shared/components/sidebar/rail-switcher-entries'

export default function GalleryPopularTags() {
  const { templateLinks } = getMeta('ol-ExposedSettings') || []

  // owner review 2026-12-22 r9 (A): the categories live in the context
  // sensitive navbar now; the bulky grid icons are gone from the content
  const links = templateLinks?.filter(link => link.url.split('/').pop() !== 'all') ?? []
  useRailSwitcherEntries(
    links.map(link => ({
      id: link.url,
      label: link.name,
      // owner review 2026-12-23 r10 (P): category descriptions live in the
      // rail hover tooltips now, not in the content zone
      title: link.description,
    })),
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
