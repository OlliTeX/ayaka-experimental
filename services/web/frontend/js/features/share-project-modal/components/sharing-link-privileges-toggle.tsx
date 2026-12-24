import { forwardRef } from 'react'
import MaterialIcon from '@/shared/components/material-icon'
import { OLDropdownToggle } from '@/shared/components/ol/ol-dropdown-menu'
import OLTooltip from '@/shared/components/ol/ol-tooltip'
import MemberPrivileges from '@/features/share-project-modal/components/member-privileges'
import { SharingLinkPrivileges } from '../utils/api'
import { ExcludeStrict } from '@ol-types/utils'

type SharingLinkPrivilegesToggleProps = {
  privileges: ExcludeStrict<SharingLinkPrivileges, false>
  linkMembersOverLimit: boolean
  linkViewOnlyMessage: string
}

const SharingLinkPrivilegesToggle = forwardRef<
  HTMLButtonElement,
  SharingLinkPrivilegesToggleProps
>(({ privileges, linkMembersOverLimit, linkViewOnlyMessage }, ref) => {
  if (linkMembersOverLimit) {
    return (
      <OLTooltip id="link-sharing-over-limit" description={linkViewOnlyMessage}>
        <span className="d-inline-flex">
          <OLDropdownToggle
            ref={ref}
            variant="ghost"
            className="d-flex align-items-center gap-2 no-default-caret"
          >
            <MaterialIcon
              type="warning"
              className="sharing-link-warning-icon"
            />
            <MemberPrivileges privileges={privileges} />
            <MaterialIcon type="keyboard_arrow_down" />
          </OLDropdownToggle>
        </span>
      </OLTooltip>
    )
  }

  return (
    <OLDropdownToggle
      ref={ref}
      variant="ghost"
      className="d-flex align-items-center gap-2 no-default-caret"
    >
      <MemberPrivileges privileges={privileges} />
      <MaterialIcon type="keyboard_arrow_down" />
    </OLDropdownToggle>
  )
})

SharingLinkPrivilegesToggle.displayName = 'SharingLinkPrivilegesToggle'

export default SharingLinkPrivilegesToggle
