import getMeta from '@/utils/meta'
import type { ProjectAccessType } from '@/features/share-project-modal/components/share-project-modal'

/**
 * Which link audiences the project owner's group sharing policy allows. The
 * policy only limits new sharing: a project already on a disallowed audience
 * keeps it, but nobody new can join through the link.
 */
export function getLinkSharingPolicy() {
  const policy = getMeta('ol-sharingPolicy')
  const byLinkSharing = policy?.byLinkSharing ?? 'anyone'
  return {
    isGroupLinkAllowed: (subscriptionId: string) =>
      byLinkSharing === 'anyone' ||
      (byLinkSharing === 'anyone_in_x' &&
        Boolean(policy?.linkSubscriptionIds.includes(subscriptionId))),
    anyoneLinkAllowed: byLinkSharing === 'anyone',
  }
}

export function isLinkAccessAllowed(access: ProjectAccessType | undefined) {
  const { isGroupLinkAllowed, anyoneLinkAllowed } = getLinkSharingPolicy()
  if (
    !access ||
    access === 'onlyInvitedPeople' ||
    access === 'legacyLinkSharing'
  ) {
    return true
  }
  if (access.startsWith('anyoneInXyzWithTheLink')) {
    return isGroupLinkAllowed(access.split('.')[1])
  }
  return anyoneLinkAllowed
}

// The policy is only sent for projects whose owner has sharing policies enabled
export function isSharingPolicyEnabled() {
  return getMeta('ol-sharingPolicy') !== undefined
}

export function isEmailInviteRestricted() {
  return getMeta('ol-sharingPolicy')?.byEmail === 'anyone_in_x'
}

// More than one of the owner's groups limits invites to its own members
export function hasConflictingEmailInvitePolicy() {
  const policy = getMeta('ol-sharingPolicy')
  return (
    policy?.byEmail === 'anyone_in_x' && policy.emailSubscriptionIds.length > 1
  )
}
