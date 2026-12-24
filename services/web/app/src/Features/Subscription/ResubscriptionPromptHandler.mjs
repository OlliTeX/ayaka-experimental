// @ts-check
import SubscriptionLocator from './SubscriptionLocator.mjs'
import UserGetter from '../User/UserGetter.mjs'
import { isStandaloneAiAddOnPlanCode } from './AiHelper.mjs'

const DAY_MS = 24 * 60 * 60 * 1000
const EXPIRED_FOR_DAYS = 30
const PROMPT_FOR_DAYS = 30
const TUTORIAL_KEY = 'resubscription-prompt'
const TRIAL_SUFFIX = '_free_trial_7_days'
// Plan codes we can send straight to checkout. Anything else (eg. a legacy
// plan) goes to the interstitial instead.
const CHECKOUT_PLAN_CODES = [
  'collaborator',
  'collaborator-annual',
  'professional',
  'professional-annual',
  'student',
  'student-annual',
]

/**
 * @typedef {{ planCode: string | null, alreadyShown: boolean }} ResubscriptionPrompt
 * @typedef {{ bestSubscription?: { type: string }, memberGroupSubscriptions?: any[], managedGroupSubscriptions?: any[] }} SubscriptionDetails
 */

/**
 * Finds the user's most recently deleted individual subscription, if it was
 * deleted more than a month ago
 *
 * @param {string} userId
 */
async function _getLapsedSubscription(userId) {
  const deletedSubscriptions =
    await SubscriptionLocator.promises.getUserDeletedSubscriptions(userId)
  /** @type {{ subscription: any, deletedAt: Date } | undefined} */
  let latest
  for (const { subscription, deleterData } of deletedSubscriptions) {
    const deletedAt = deleterData?.deletedAt
    if (
      !subscription ||
      subscription.groupPlan ||
      isStandaloneAiAddOnPlanCode(subscription.planCode) ||
      !deletedAt
    ) {
      continue
    }
    if (!latest || deletedAt > latest.deletedAt) {
      latest = { subscription, deletedAt }
    }
  }
  if (
    !latest ||
    Date.now() - latest.deletedAt.getTime() <= EXPIRED_FOR_DAYS * DAY_MS
  ) {
    return null
  }
  return latest
}

/**
 * @param {string | null | undefined} planCode
 * @returns {string | null}
 */
function _getCheckoutPlanCode(planCode) {
  const checkoutPlanCode = planCode?.replace(TRIAL_SUFFIX, '')
  return checkoutPlanCode && CHECKOUT_PLAN_CODES.includes(checkoutPlanCode)
    ? checkoutPlanCode
    : null
}

/**
 * Returns the details for the sidebar prompt shown to users whose last
 * individual subscription (including trials) ended more than a month ago, for
 * a month after they first see it, or null if the prompt shouldn't be shown.
 *
 * @param {string} userId
 * @param {SubscriptionDetails} subscriptionDetails
 * @returns {Promise<ResubscriptionPrompt | null>}
 */
async function getResubscriptionPrompt(userId, subscriptionDetails) {
  const {
    bestSubscription,
    memberGroupSubscriptions = [],
    managedGroupSubscriptions = [],
  } = subscriptionDetails
  if (
    bestSubscription?.type !== 'free' ||
    memberGroupSubscriptions.length > 0 ||
    managedGroupSubscriptions.length > 0
  ) {
    return null
  }

  const lapsed = await _getLapsedSubscription(userId)
  if (!lapsed) {
    return null
  }

  // The frontend completes the tutorial when the prompt first comes into view.
  // A record from before the subscription was deleted is from an earlier lapse.
  const user = await UserGetter.promises.getUser(userId, {
    completedTutorials: 1,
  })
  const firstShownAt = user?.completedTutorials?.[TUTORIAL_KEY]?.updatedAt
  const shownForLapse = firstShownAt != null && firstShownAt > lapsed.deletedAt
  if (
    shownForLapse &&
    Date.now() - firstShownAt.getTime() > PROMPT_FOR_DAYS * DAY_MS
  ) {
    return null
  }

  return {
    planCode: _getCheckoutPlanCode(lapsed.subscription.planCode),
    alreadyShown: shownForLapse,
  }
}

export default {
  promises: {
    getResubscriptionPrompt,
  },
}
