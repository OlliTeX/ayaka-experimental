import moment from 'moment'
import _ from 'lodash'
// @ts-ignore — legacy untyped module
// import SubscriptionLocator from './SubscriptionLocator.mjs'
// @ts-ignore — legacy untyped module
import FeaturesUpdater from './FeaturesUpdater.mjs'
import OError from '@overleaf/o-error'
import logger from '@overleaf/logger'
import { absurd } from '../../util/types.mts'
import { Subscription } from '../../models/Subscription.mjs'
import { ensureSubscription } from './ManagedUsersHelper.mts'
import type {
  MongoSubscription,
  MongoSubscriptionId,
} from './ManagedUsersHelper.mts'
import type { LifecycleState } from '../../../../types/subscription/lifecycle.mts'

/**
 * Subscription lifecycle state machine.
 *
 * ```mermaid
 * stateDiagram-v2
 *   [*] --> active
 *   active      --> restricted    : toRestricted
 *   active      --> lapsed        : toLapsed
 *   restricted  --> active        : toActive
 *   restricted  --> lapsed        : toLapsed
 *   lapsed      --> active        : toActive
 *   lapsed      --> restricted    : toRestricted
 * ```
 *
 * - active:       normal paying subscription; features enabled.
 * - restricted:   payment in trouble (e.g. Stripe past_due); features
 *                 disabled, no deletion countdown. Reversible the moment
 *                 payment recovers.
 * - lapsed:       expired without recovery; features disabled and a
 *                 soft-deletion deadline is scheduled. Admin still has a
 *                 grace window to extract data / release users.
 *                 Once the deadline passes, the deletion workflow removes the
 *                 subscription and moves it to DeletedSubscription.
 */

const SOFT_DELETION_GRACE_PERIOD_DAYS = 60
/**
 * Parses a loose mongo subscription lifecycle object into a strict LifecycleState type.
 * This removes any ambiguity around empty fields being null | undefined
 * and throws an exception if the lifecycle data is missing required fields for a given state.
 */
export function getLifecycle(subscription: MongoSubscription): LifecycleState {
  const lifecycle = subscription.lifecycle || {
    state: 'active',
  }

  switch (lifecycle.state) {
    case 'active':
      return { state: 'active' }
    case 'restricted':
      return { state: 'restricted' }
    case 'lapsed':
      if (!lifecycle.lapsedAt) {
        // This should never happen as lapsedAt is required when lifecycle is lapsed, but we need to satisfy the type checker.
        throw new OError('lapsed subscription is missing lapsedAt date', {
          subscriptionId: subscription._id,
        })
      }
      return {
        state: 'lapsed',
        lapsedAt: lifecycle.lapsedAt,
        scheduledForSoftDeletionAt:
          lifecycle.scheduledForSoftDeletionAt || null,
        emailsSent: {
          initialNotification:
            lifecycle.emailsSent?.initialNotification ?? null,
          day45DeletionWarning:
            lifecycle.emailsSent?.day45DeletionWarning ?? null,
          day30DeletionWarning:
            lifecycle.emailsSent?.day30DeletionWarning ?? null,
          day14DeletionWarning:
            lifecycle.emailsSent?.day14DeletionWarning ?? null,
          day7DeletionWarning:
            lifecycle.emailsSent?.day7DeletionWarning ?? null,
          day1DeletionWarning:
            lifecycle.emailsSent?.day1DeletionWarning ?? null,
        },
      }
    default: {
      return absurd(lifecycle.state)
    }
  }
}

function setState(
  subscription: MongoSubscription,
  lifecycle: LifecycleState
): void {
  switch (lifecycle.state) {
    case 'active':
      subscription.lifecycle = lifecycle
      subscription.userFeaturesDisabled = false
      break
    case 'restricted':
      subscription.lifecycle = lifecycle
      subscription.userFeaturesDisabled = true
      break
    case 'lapsed':
      subscription.lifecycle = lifecycle
      subscription.userFeaturesDisabled = true
      break
    default: {
      return absurd(lifecycle)
    }
  }
}

export async function toActive(
  subscriptionOrId: MongoSubscription | MongoSubscriptionId,
  { save = true }: { save?: boolean } = {}
): Promise<MongoSubscription> {
  const subscription: MongoSubscription =
    await ensureSubscription(subscriptionOrId)

  const lifecycle = getLifecycle(subscription)

  if (
    lifecycle.state === 'active' &&
    // userFeaturesDisabled clause is to handle legacy subscriptions that just have userFeaturesDisabled set to true
    // without lifecycle states set to restricted or lapsed. it can be removed when those subscriptions have been migrated or gone away
    !subscription.userFeaturesDisabled
  ) {
    // Any other state may transition to active but if we're already active, no changes are needed.
    return subscription
  }

  setState(subscription, { state: 'active' })

  if (save) {
    await saveAndRefreshFeatures(subscription, lifecycle.state)

    logger.info(
      { subscriptionId: subscription._id },
      'subscription entered active lifecycle state'
    )
  }

  return subscription
}

export async function toRestricted(
  subscriptionOrId: MongoSubscription | MongoSubscriptionId,
  { save = true }: { save?: boolean } = {}
): Promise<MongoSubscription> {
  const subscription: MongoSubscription =
    await ensureSubscription(subscriptionOrId)
  const lifecycle = getLifecycle(subscription)

  if (lifecycle.state === 'restricted') {
    // if we're already restricted, no changes are needed.
    return subscription
  }

  setState(subscription, { state: 'restricted' })

  if (save) {
    await saveAndRefreshFeatures(subscription, lifecycle.state)

    logger.info(
      { subscriptionId: subscription._id },
      'subscription entered restricted lifecycle state'
    )
  }

  return subscription
}

export async function toLapsed(
  subscriptionOrId: MongoSubscription | MongoSubscriptionId,
  { at = new Date(), save = true }: { at?: Date; save?: boolean } = {}
): Promise<MongoSubscription> {
  const subscription: MongoSubscription =
    await ensureSubscription(subscriptionOrId)
  const lifecycle = getLifecycle(subscription)

  if (lifecycle.state === 'lapsed') {
    // if we're already lapsed, no changes are needed.
    return subscription
  }

  if (!_.includes(['active', 'restricted'], lifecycle.state)) {
    // Only active or restricted may transition to lapsed.
    throw new OError(
      'only active or restricted subscriptions may transition to lapsed',
      {
        subscriptionId: subscription._id,
        currentLifecycleState: lifecycle,
      }
    )
  }

  const scheduledForSoftDeletionAt = moment(at)
    .add(SOFT_DELETION_GRACE_PERIOD_DAYS, 'days')
    .toDate()

  setState(subscription, {
    state: 'lapsed',
    lapsedAt: at,
    scheduledForSoftDeletionAt,
    emailsSent: {
      initialNotification: null,
      day45DeletionWarning: null,
      day30DeletionWarning: null,
      day14DeletionWarning: null,
      day7DeletionWarning: null,
      day1DeletionWarning: null,
    },
  })

  if (save) {
    await saveAndRefreshFeatures(subscription, lifecycle.state)

    logger.info(
      { subscriptionId: subscription._id },
      'subscription entered lapsed lifecycle state'
    )
  }

  return subscription
}

async function saveAndRefreshFeatures(
  subscription: MongoSubscription,
  expectedState: LifecycleState['state']
): Promise<void> {
  const expectedStateFilter =
    expectedState === 'active'
      ? {
          $or: [
            { 'lifecycle.state': 'active' },
            { 'lifecycle.state': { $exists: false } },
          ],
        }
      : { 'lifecycle.state': expectedState }
  const result = await Subscription.updateOne(
    {
      _id: subscription._id,
      ...expectedStateFilter,
    },
    {
      $set: {
        lifecycle: subscription.lifecycle,
        userFeaturesDisabled: subscription.userFeaturesDisabled,
      },
    }
  ).exec()

  if (result.matchedCount !== 1) {
    throw new OError('subscription lifecycle changed before update', {
      subscriptionId: subscription._id,
      expectedState,
    })
  }

  await FeaturesUpdater.promises.scheduleRefreshFeaturesForSubscription(
    subscription,
    'subscription-lifecycle'
  )
}

export default {
  getLifecycle,
  toLapsed,
  toActive,
  toRestricted,
}
