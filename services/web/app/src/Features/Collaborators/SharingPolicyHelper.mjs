import Modules from '../../infrastructure/Modules.mjs'
import SubscriptionLocator from '../Subscription/SubscriptionLocator.mjs'
import PrivilegeLevels from '../Authorization/PrivilegeLevels.mjs'

/** @import { SharingPolicy } from '../../../../modules/sharing-permissions/app/src/types' */

/** @type {SharingPolicy} */
const NO_RESTRICTIONS = {
  byEmail: 'anyone',
  byLinkSharing: 'anyone',
  emailSubscriptionIds: [],
  linkSubscriptionIds: [],
}

/**
 * The sharing policy that group admins set for the owner's projects. It limits
 * what the owner can share from now on: existing members keep their access.
 *
 * @param {any} ownerId
 * @return {Promise<SharingPolicy>}
 */
async function getSharingPolicy(ownerId) {
  return (await findSharingPolicy(ownerId)) ?? NO_RESTRICTIONS
}

/**
 * The owner's sharing policy, or undefined when sharing policies are not
 * enabled for the owner.
 *
 * @param {any} ownerId
 * @return {Promise<SharingPolicy | undefined>}
 */
async function findSharingPolicy(ownerId) {
  const [policy] = await Modules.promises.hooks.fire(
    'getSharingPolicy',
    ownerId
  )
  return policy ?? undefined
}

/**
 * Whether the policy lets new people join through a sharing link. Turning the
 * link off is always allowed.
 *
 * @param {SharingPolicy} policy
 * @param {{ privileges: any, subscriptionId?: any }} sharingLink
 * @return {boolean}
 */
function isSharingLinkAllowed(policy, { privileges, subscriptionId }) {
  if (privileges === PrivilegeLevels.NONE) {
    return true
  }
  switch (policy.byLinkSharing) {
    case 'no_one':
      return false
    case 'anyone_in_x':
      return policy.linkSubscriptionIds.includes(String(subscriptionId))
    default:
      return true
  }
}

/**
 * Whether the policy lets this user be invited by email: they must belong to
 * every group that limits invites. A null user is an email address with no
 * Overleaf account, which cannot be in any group.
 *
 * @param {SharingPolicy} policy
 * @param {any} userId
 * @return {Promise<boolean>}
 */
async function isInviteeAllowed(policy, userId) {
  if (policy.byEmail === 'anyone') {
    return true
  }
  if (!userId) {
    return false
  }
  const subscriptions =
    await SubscriptionLocator.promises.getUserActiveProfessionalGroupSubscriptions(
      userId,
      { _id: 1 }
    )
  const inviteeSubscriptionIds = subscriptions.map(subscription =>
    subscription._id.toString()
  )
  return policy.emailSubscriptionIds.every(id =>
    inviteeSubscriptionIds.includes(id)
  )
}

export default {
  promises: {
    getSharingPolicy,
    findSharingPolicy,
    isInviteeAllowed,
  },
  isSharingLinkAllowed,
}
