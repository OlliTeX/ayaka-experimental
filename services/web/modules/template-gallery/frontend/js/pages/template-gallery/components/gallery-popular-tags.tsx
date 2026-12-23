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

  return (
    <div className="popular-tags">
      {/* owner review 2026-12-23 r10 (P): the "Categories" h1 is gone; the
          rail carries the category names (with descriptions as tooltips) */}
      <div className="row popular-tags-list">
        {templateLinks?.filter(link => link.url.split("/").pop() !== "all").map((link, index) => (
          <div key={index} className="gallery-thumbnail col-12 col-md-6 col-lg-4">
            <a href={link.url}>
              <span className="caption-title">{link.name}</span>
            </a>
          </div>
        ))}
      </div>
    </div>
  )
}
