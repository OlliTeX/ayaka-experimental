import getMeta from '@/utils/meta'
import { DsNavOverleafLogo } from '@/shared/components/sidebar/ds-nav-overleaf-logo'

/**
 * Top of the left sidebar on ds-nav-restructure pages: brand logo + site
 * title (the ol-navbar `title` meta, i.e. nav.title). Replaces ad-hoc
 * logo-only blocks (e.g. the /project sidebar showed the logo only for the
 * library/trash views) so every restructured page opens its sidebar the same
 * way, directly above the unified sidebar-lower nav.
 */
export function SidebarHeader() {
  const { title } = getMeta('ol-navbar')

  return (
    <div className="ds-nav-sidebar-header">
      <DsNavOverleafLogo />
      {title ? <div className="ds-nav-sidebar-title">{title}</div> : null}
    </div>
  )
}

export default SidebarHeader