import _ from 'lodash'
import type { Types } from 'mongoose'
import type { ObjectId } from 'mongodb'
import { Subscription } from '../../models/Subscription.mjs'
import OError from '@overleaf/o-error'
import { User } from '../../models/User.mjs'
import SubscriptionLocator from './SubscriptionLocator.mjs'

export type MongoSubscription = InstanceType<typeof Subscription>
export type MongoSubscriptionId = Types.ObjectId | string

export function isMongoSubscription(
  subscriptionOrId: MongoSubscription | MongoSubscriptionId
): subscriptionOrId is MongoSubscription {
  // we could do instanceOf Subscription here instead but tests don't get a real Subscription instance
  return typeof subscriptionOrId === 'object' && 'save' in subscriptionOrId
}

export async function ensureSubscription(
  subscriptionOrId: MongoSubscription | MongoSubscriptionId
): Promise<MongoSubscription> {
  if (isMongoSubscription(subscriptionOrId)) {
    return subscriptionOrId
  } else {
    const found: MongoSubscription | null =
      await SubscriptionLocator.promises.getSubscription(subscriptionOrId)
    if (!found) {
      throw new OError('subscription not found', {
        subscriptionId: subscriptionOrId,
      })
    }
    return found
  }
}

/**
 * Returns users enrolled as managed users of a subscription, limited to its
 * unique admin and member IDs. The ID lookup is deliberately bounded because
 * enrollment.managedBy is not indexed.
 */
export async function findManagedUserIds(
  subscriptionOrId: MongoSubscription | MongoSubscriptionId
): Promise<Array<ObjectId>> {
  const subscription = await ensureSubscription(subscriptionOrId)

  const userIds = _.uniq(
    [subscription.admin_id?.toString()].concat(
      subscription.member_ids?.map(id => id.toString()) ?? []
    )
  )

  const filter = {
    _id: { $in: userIds },
    'enrollment.managedBy': subscription._id,
  }

  const managedUsers = await User.find(filter, { _id: 1 }).exec()
  return managedUsers.map((user: { _id: ObjectId }) => user._id)
}
