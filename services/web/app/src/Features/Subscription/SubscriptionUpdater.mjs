import _ from 'lodash'
import Settings from '@overleaf/settings'
import { db, ObjectId } from '../../infrastructure/mongodb.mjs'
import { callbackify } from '@overleaf/promise-utils'
import { Subscription } from '../../models/Subscription.mjs'
import SubscriptionLocator from './SubscriptionLocator.mjs'
import PlansLocator from './PlansLocator.mjs'
import PlansHelper from './PlansHelper.mjs'
import FeaturesUpdater from './FeaturesUpdater.mjs'
import FeaturesHelper from './FeaturesHelper.mjs'
import AnalyticsManager from '../Analytics/AnalyticsManager.mjs'
import { DeletedSubscription } from '../../models/DeletedSubscription.mjs'
import logger from '@overleaf/logger'
import Features from '../../infrastructure/Features.mjs'
import UserAuditLogHandler from '../User/UserAuditLogHandler.mjs'
import UserUpdater from '../User/UserUpdater.mjs'
import UserGetter from '../User/UserGetter.mjs'
import AccountMappingHelper from '../Analytics/AccountMappingHelper.mjs'
import { SSOConfig } from '../../models/SSOConfig.mjs'
import { GroupPolicy } from '../../models/GroupPolicy.mjs'
import mongoose from '../../infrastructure/Mongoose.mjs'
import Modules from '../../infrastructure/Modules.mjs'
import CustomerIoPlanHelpers from './CustomerIoPlanHelpers.mjs'
import SubscriptionLifecycleManager from './SubscriptionLifecycleManager.mts'

/**
 * @typedef {import('../../../../types/subscription/dashboard/subscription').Subscription} Subscription
 * @typedef {import('../../../../types/subscription/dashboard/subscription').PaymentProvider} PaymentProvider
 * @typedef {import('../../../../types/group-management/group-audit-log').GroupAuditLog} GroupAuditLog
 * @typedef {InstanceType<Subscription>} MongoSubscription
 */

/**
 *
 * @param {GroupAuditLog} auditLog
 */
async function subscriptionUpdateWithAuditLog(dbFilter, dbUpdate, auditLog) {
  const session = await mongoose.startSession()

  try {
    await session.withTransaction(async () => {
      await Subscription.updateOne(dbFilter, dbUpdate, { session }).exec()

      await Modules.promises.hooks.fire(
        'addGroupAuditLogEntry',
        auditLog,
        session
      )
    })
  } finally {
    await session.endSession()
  }
}

/**
 * Change the admin of the given subscription.
 *
 * If the subscription is a group, add the new admin as manager while keeping
 * the old admin. Otherwise, replace the manager.
 *
 * Validation checks are assumed to have been made:
 *   * subscription exists
 *   * user exists
 *   * user does not have another subscription
 *   * subscription is not a Recurly subscription
 *
 * If the subscription is Recurly, we silently do nothing.
 */
async function updateAdmin(subscription, adminId) {
  const query = {
    _id: new ObjectId(subscription._id),
    customAccount: true,
  }
  const update = {
    $set: { admin_id: new ObjectId(adminId) },
  }
  if (subscription.groupPlan) {
    update.$addToSet = { manager_ids: new ObjectId(adminId) }
  } else {
    update.$set.manager_ids = [new ObjectId(adminId)]
  }
  await Subscription.updateOne(query, update).exec()
  if (subscription.groupPlan) {
    const previousAdminId = subscription.admin_id?.toString()
    if (previousAdminId && previousAdminId !== adminId.toString()) {
      await sendGroupRoleUserProperty(previousAdminId)
    }
    await sendGroupRoleUserProperty(adminId)
  }
}

async function syncSubscription(
  recurlySubscription,
  adminUserId,
  requesterData = {}
) {
  let subscription =
    await SubscriptionLocator.promises.getUsersSubscription(adminUserId)
  if (subscription == null) {
    subscription = await createNewSubscription(adminUserId)
  }
  await updateSubscriptionFromRecurly(
    recurlySubscription,
    subscription,
    requesterData
  )
}

/**
 * Set or clear the group's display name (`teamName`).
 *
 * @param {string} subscriptionId
 * @param {string} name already trimmed; empty clears the name
 * @param {GroupAuditLog} auditLog
 */
async function updateGroupName(subscriptionId, name, auditLog) {
  await subscriptionUpdateWithAuditLog(
    { _id: subscriptionId },
    name ? { $set: { teamName: name } } : { $unset: { teamName: 1 } },
    {
      initiatorId: auditLog?.initiatorId,
      ipAddress: auditLog?.ipAddress,
      groupId: subscriptionId,
      operation: 'group-name-updated',
      info: { name },
    }
  )
}

async function addUserToGroup(subscriptionId, userId, auditLog) {
  await UserAuditLogHandler.promises.addEntry(
    userId,
    'join-group-subscription',
    undefined,
    undefined,
    { subscriptionId }
  )

  await subscriptionUpdateWithAuditLog(
    { _id: subscriptionId },
    { $addToSet: { member_ids: userId } },
    {
      initiatorId: auditLog?.initiatorId,
      ipAddress: auditLog?.ipAddress,
      groupId: subscriptionId,
      operation: 'join-group',
    }
  )

  await FeaturesUpdater.promises.refreshFeatures(userId, 'add-to-group')
  await _sendUserGroupPlanCodeUserProperty(userId)
  await _sendSubscriptionEvent(
    userId,
    subscriptionId,
    'group-subscription-joined'
  )
}

async function removeUserFromGroup(subscriptionId, userId, auditLog) {
  await UserAuditLogHandler.promises.addEntry(
    userId,
    'leave-group-subscription',
    undefined,
    undefined,
    { subscriptionId }
  )

  await subscriptionUpdateWithAuditLog(
    { _id: subscriptionId },
    { $pull: { member_ids: userId } },
    {
      initiatorId: auditLog?.initiatorId,
      ipAddress: auditLog?.ipAddress,
      groupId: subscriptionId,
      operation: 'leave-group',
      info: { userIdRemoved: userId },
    }
  )

  await Subscription.updateOne(
    { _id: subscriptionId },
    { $pull: { member_ids: userId } }
  ).exec()

  await Modules.promises.hooks.fire(
    'handleWorkspaceMemberRemoved',
    subscriptionId,
    userId,
    {
      auditInfo: {
        initiatorId: auditLog?.initiatorId,
        ipAddress: auditLog?.ipAddress,
      },
    }
  )

  const subscription = await Subscription.findById(subscriptionId)
  if (subscription.managedUsersEnabled) {
    await UserUpdater.promises.updateUser(
      { _id: userId },
      {
        $unset: {
          'enrollment.managedBy': 1,
          'enrollment.enrolledAt': 1,
        },
      }
    )
  }

  await FeaturesUpdater.promises.refreshFeatures(
    userId,
    'remove-user-from-group'
  )
  await _sendUserGroupPlanCodeUserProperty(userId)
  await _sendSubscriptionEvent(
    userId,
    subscriptionId,
    'group-subscription-left'
  )
}

/**
 * @param {ObjectId | string} userId
 * @param {{ skipWorkspaceProjectTransfer?: boolean }} [options]
 */
async function removeUserFromAllGroups(userId, options = {}) {
  const subscriptions =
    await SubscriptionLocator.promises.getMemberSubscriptions(userId)
  if (subscriptions.length === 0) {
    return
  }
  const subscriptionIds = subscriptions.map(sub => sub._id)
  const removeOperation = { $pull: { member_ids: userId } }

  for (const subscriptionId of subscriptionIds) {
    await UserAuditLogHandler.promises.addEntry(
      userId,
      'leave-group-subscription',
      undefined,
      undefined,
      { subscriptionId }
    )
  }

  await Subscription.updateMany(
    { _id: subscriptionIds },
    removeOperation
  ).exec()
  for (const subscriptionId of subscriptionIds) {
    await Modules.promises.hooks.fire(
      'handleWorkspaceMemberRemoved',
      subscriptionId,
      userId,
      { skipProjectTransfer: Boolean(options.skipWorkspaceProjectTransfer) }
    )
  }
  await FeaturesUpdater.promises.refreshFeatures(
    userId,
    'remove-user-from-groups'
  )
  for (const subscriptionId of subscriptionIds) {
    await _sendSubscriptionEvent(
      userId,
      subscriptionId,
      'group-subscription-left'
    )
  }
  await _sendUserGroupPlanCodeUserProperty(userId)
}

async function deleteWithV1Id(v1TeamId) {
  await Subscription.deleteOne({ 'overleaf.id': v1TeamId }).exec()
}

async function deleteSubscription(subscription, deleterData) {
  // Look up surviving users before deletion so a failed lookup can be retried.
  const userIds = _.uniqBy(
    [subscription.admin_id].concat(subscription.member_ids || []),
    String
  ).filter(Boolean)
  const users = await UserGetter.promises.getUsers(userIds, { _id: 1 })

  // persist the shared-workspace disable flag on the group policy first, so
  // a subsequent restoreSubscription does not silently re-enable it. Do this
  // before createDeletedSubscription so the snapshot captures the (possibly
  // newly created) groupPolicy reference.
  await disableSharedWorkspaceOnGroupPolicy(subscription)

  await createDeletedSubscription(subscription, deleterData)

  // notify analytics that members left the subscription
  await _sendSubscriptionEventForAllMembers(
    subscription._id,
    'group-subscription-left'
  )

  // 4. drop any shared workspace attached to the subscription
  await Modules.promises.hooks.fire('deleteWorkspaces', subscription._id, {
    auditInfo: { initiatorId: deleterData?.id, ipAddress: deleterData?.ip },
  })

  // 5. remove subscription
  await Subscription.deleteOne({ _id: subscription._id }).exec()

  for (const user of users) {
    await FeaturesUpdater.promises.scheduleRefreshFeatures(
      user._id,
      'subscription-updater'
    )
  }
}

async function disableSharedWorkspaceOnGroupPolicy(subscription) {
  if (subscription.groupPolicy) {
    await GroupPolicy.updateOne(
      { _id: subscription.groupPolicy },
      { $set: { userCannotUseSharedWorkspace: true } }
    ).exec()
    return
  }
  if (!subscription.groupPlan) return
  const policy = await GroupPolicy.create({
    userCannotUseSharedWorkspace: true,
  })
  subscription.groupPolicy = policy._id
}

async function restoreSubscription(subscriptionId) {
  const deletedSubscription =
    await SubscriptionLocator.promises.getDeletedSubscription(subscriptionId)
  const subscription = deletedSubscription.subscription

  // 1. upsert subscription
  await db.subscriptions.updateOne(
    { _id: subscription._id },
    { $set: subscription },
    { upsert: true }
  )

  // 2. refresh users features. Do this before removing the
  //    subscription so the restore can be retried if this fails
  await refreshUsersFeatures(subscription)

  // 3. remove deleted subscription
  await DeletedSubscription.deleteOne({
    'subscription._id': subscription._id,
  }).exec()

  // 4. notify analytics that members rejoined the subscription
  await _sendSubscriptionEventForAllMembers(
    subscriptionId,
    'group-subscription-joined'
  )
}

async function refreshUsersFeatures(subscription) {
  const userIds = [subscription.admin_id].concat(subscription.member_ids || [])
  for (const userId of userIds) {
    await FeaturesUpdater.promises.refreshFeatures(
      userId,
      'subscription-updater'
    )
  }
}

async function createDeletedSubscription(subscription, deleterData) {
  subscription.teamInvites = []
  subscription.invited_emails = []
  const filter = { 'subscription._id': subscription._id }
  const data = {
    deleterData: {
      deleterId: deleterData.id,
      deleterIpAddress: deleterData.ip,
    },
    subscription,
  }
  const options = { upsert: true, new: true, setDefaultsOnInsert: true }
  await DeletedSubscription.findOneAndUpdate(filter, data, options).exec()
}

/**
 * Creates a new subscription for the given admin user.
 *
 * @param {string} adminUserId
 * @returns {Promise<Subscription>}
 */
async function createNewSubscription(adminUserId) {
  const subscription = new Subscription({
    admin_id: adminUserId,
    manager_ids: [adminUserId],
  })
  await subscription.save()
  return subscription
}

async function _deleteAndReplaceSubscriptionFromRecurly(
  recurlySubscription,
  subscription,
  requesterData
) {
  const adminUserId = subscription.admin_id
  await deleteSubscription(subscription, requesterData)
  const newSubscription = await createNewSubscription(adminUserId)
  await updateSubscriptionFromRecurly(
    recurlySubscription,
    newSubscription,
    requesterData
  )
}

async function updateSubscriptionFromRecurly(
  recurlySubscription,
  subscription,
  requesterData
) {
  if (
    subscription?.paymentProvider?.service &&
    subscription.paymentProvider.service.includes('stripe')
  ) {
    logger.warn(
      { subscriptionId: subscription._id },
      'attempted to update non-recurly subscription from Recurly data'
    )
    return
  }

  if (recurlySubscription.state === 'expired') {
    await handleExpiredSubscription(subscription, requesterData)
    return
  }
  const updatedPlanCode = recurlySubscription.plan.plan_code
  const plan = PlansLocator.findLocalPlanInSettings(updatedPlanCode)

  if (plan == null) {
    throw new Error(`plan code not found: ${updatedPlanCode}`)
  }
  if (!plan.groupPlan && subscription.groupPlan) {
    // If downgrading from group to individual plan, delete group sub and create a new one
    await _deleteAndReplaceSubscriptionFromRecurly(
      recurlySubscription,
      subscription,
      requesterData
    )
    return
  }

  const addOns = recurlySubscription?.subscription_add_ons?.map(addOn => {
    return {
      addOnCode: addOn.add_on_code,
      quantity: addOn.quantity,
      unitAmountInCents: addOn.unit_amount_in_cents,
    }
  })

  const wasProfessionalGroupPlan =
    PlansHelper.isProfessionalGroupPlan(subscription)

  subscription.recurlySubscription_id = recurlySubscription.uuid
  subscription.planCode = updatedPlanCode
  subscription.addOns = addOns || []
  subscription.recurlyStatus = {
    state: recurlySubscription.state,
    trialStartedAt: recurlySubscription.trial_started_at,
    trialEndsAt: recurlySubscription.trial_ends_at,
  }

  if (plan.groupPlan) {
    if (!subscription.groupPlan) {
      subscription.member_ids = subscription.member_ids || []
      subscription.member_ids.push(subscription.admin_id)
    }

    subscription.groupPlan = true
    subscription.membersLimit = plan.membersLimit

    // Some plans allow adding more seats than the base plan provides.
    // This is recorded as a subscription add on.
    if (
      plan.membersLimitAddOn &&
      Array.isArray(recurlySubscription.subscription_add_ons)
    ) {
      recurlySubscription.subscription_add_ons.forEach(addOn => {
        if (addOn.add_on_code === plan.membersLimitAddOn) {
          subscription.membersLimit += addOn.quantity
        }
      })
    }
  }

  if (
    wasProfessionalGroupPlan &&
    !PlansHelper.isProfessionalGroupPlan(subscription)
  ) {
    const deleteWorkspacesResults = await Modules.promises.hooks.fire(
      'deleteWorkspaces',
      subscription._id
    )
    await Modules.promises.hooks.fire('notifyWorkspaceDisabled', {
      subscription,
      cause: 'downgrade',
      hookResults: deleteWorkspacesResults,
    })
  }

  await subscription.save()

  const accountMapping =
    AccountMappingHelper.generateSubscriptionToRecurlyMapping(
      subscription._id,
      subscription.recurlySubscription_id
    )
  if (accountMapping) {
    AnalyticsManager.registerAccountMapping(accountMapping)
  }

  await FeaturesUpdater.promises.scheduleRefreshFeaturesForSubscription(
    subscription,
    'subscription-updater'
  )
}

async function _sendUserGroupPlanCodeUserProperty(userId) {
  try {
    const subscriptions =
      await SubscriptionLocator.promises.getMemberSubscriptions(userId)
    let bestPlanCode = null
    let bestFeatures = {}
    for (const subscription of subscriptions) {
      const plan = PlansLocator.findLocalPlanInSettings(subscription.planCode)
      if (
        plan &&
        FeaturesHelper.isFeatureSetBetter(plan.features, bestFeatures)
      ) {
        bestPlanCode = plan.planCode
        bestFeatures = plan.features
      }
    }
    AnalyticsManager.setUserPropertyForUserInBackground(
      userId,
      'group-subscription-plan-code',
      bestPlanCode
    )
  } catch (error) {
    logger.error(
      { err: error },
      `Failed to update group-subscription-plan-code property for user ${userId}`
    )
  }
}

async function sendGroupRoleUserProperty(userId) {
  try {
    const [memberSubscriptions, managedSubscriptions] = await Promise.all([
      SubscriptionLocator.promises.getMemberSubscriptions(userId),
      SubscriptionLocator.promises.getManagedGroupSubscriptions(userId),
    ])

    const groupRole = CustomerIoPlanHelpers.getGroupRole(
      memberSubscriptions,
      managedSubscriptions,
      userId
    )

    await Modules.promises.hooks.fire('setUserProperties', userId, {
      group_role: groupRole,
    })
  } catch (error) {
    logger.error(
      { err: error, userId },
      'Failed to update group_role user property in customer.io'
    )
  }
}

async function handleExpiredSubscription(subscription, requesterData) {
  logger.info(
    { subscriptionId: subscription._id },
    'handling expired subscription'
  )
  const hasManagedUsersFeature =
    Features.hasFeature('saas') && subscription?.managedUsersEnabled

  // Managed groups enter a suspended lifecycle state instead of being deleted,
  // so admins can extract data and release/delete users before final teardown.
  if (hasManagedUsersFeature) {
    if (Settings.enableManagedGroupSubscriptionLapsing) {
      await SubscriptionLifecycleManager.toLapsed(subscription, { save: true })
    }
  } else {
    let hasGroupSSOEnabled = false
    if (subscription?.ssoConfig) {
      const ssoConfig = await SSOConfig.findOne({
        _id: subscription.ssoConfig._id || subscription.ssoConfig,
      })
        .lean()
        .exec()
      if (ssoConfig.enabled) {
        hasGroupSSOEnabled = true
      }
    }

    if (hasGroupSSOEnabled) {
      logger.warn(
        { subscriptionId: subscription._id },
        'expired subscription has groupSSO feature enabled, skipping deletion'
      )
    } else {
      await deleteSubscription(subscription, requesterData)
      _setPreviousPlanTypeOnExpiry(subscription)
    }
  }
}

function _setPreviousPlanTypeOnExpiry(subscription) {
  const previousPlanType = CustomerIoPlanHelpers.normalizePlanType({
    plan: {
      planCode: subscription.planCode,
      groupPlan: subscription.groupPlan,
    },
  })
  if (!previousPlanType) {
    return
  }
  Modules.promises.hooks
    .fire('setUserProperties', subscription.admin_id, {
      previous_plan_type: previousPlanType,
    })
    .catch(err => {
      logger.warn(
        { err, userId: subscription.admin_id },
        'Failed to set previous_plan_type in customer.io'
      )
    })
}

async function _sendSubscriptionEvent(userId, subscriptionId, event) {
  const subscription = await Subscription.findOne(
    { _id: subscriptionId },
    { recurlySubscription_id: 1, groupPlan: 1 }
  )
  if (!subscription || !subscription.groupPlan) {
    return
  }
  AnalyticsManager.recordEventForUserInBackground(userId, event, {
    groupId: subscription._id.toString(),
    subscriptionId: subscription.recurlySubscription_id,
  })
}

async function _sendSubscriptionEventForAllMembers(subscriptionId, event) {
  const subscription = await Subscription.findOne(
    { _id: subscriptionId },
    {
      recurlySubscription_id: 1,
      member_ids: 1,
      groupPlan: 1,
    }
  )
  if (!subscription) {
    return
  }
  const userIds = (subscription.member_ids || []).filter(Boolean)
  for (const userId of userIds) {
    if (userId) {
      AnalyticsManager.recordEventForUserInBackground(userId, event, {
        groupId: subscription._id.toString(),
        subscriptionId: subscription.recurlySubscription_id,
      })
    }
  }
}

/**
 * Change the ownershiop of the given subscription.
 * @param {MongoSubscription} subscription
 * @param {string} adminId
 * @param {boolean} clearPreviousPaymentProvider whether to clear the previousPaymentProvider field or set it to the current paymentProvider
 */
async function transferSubscriptionOwnership(
  subscription,
  adminId,
  clearPreviousPaymentProvider
) {
  const query = {
    _id: new ObjectId(subscription._id),
  }

  const update = {
    $set: { admin_id: new ObjectId(adminId) },
  }
  if (subscription.groupPlan) {
    update.$addToSet = { manager_ids: new ObjectId(adminId) }
  } else {
    update.$set.manager_ids = [new ObjectId(adminId)]
  }

  if (clearPreviousPaymentProvider) {
    update.$unset = { previousPaymentProvider: 1 }
  } else {
    update.$set.previousPaymentProvider = subscription.paymentProvider
  }
  await Subscription.updateOne(query, update).exec()
  if (subscription.groupPlan) {
    const previousAdminId = subscription.admin_id?.toString()
    if (previousAdminId && previousAdminId !== adminId.toString()) {
      await sendGroupRoleUserProperty(previousAdminId)
    }
    await sendGroupRoleUserProperty(adminId)
  }
}

export default {
  updateAdmin: callbackify(updateAdmin),
  syncSubscription: callbackify(syncSubscription),
  createNewSubscription: callbackify(createNewSubscription),
  deleteSubscription: callbackify(deleteSubscription),
  createDeletedSubscription: callbackify(createDeletedSubscription),
  addUserToGroup: callbackify(addUserToGroup),
  updateGroupName: callbackify(updateGroupName),
  refreshUsersFeatures: callbackify(refreshUsersFeatures),
  removeUserFromGroup: callbackify(removeUserFromGroup),
  removeUserFromAllGroups: callbackify(removeUserFromAllGroups),
  deleteWithV1Id: callbackify(deleteWithV1Id),
  restoreSubscription: callbackify(restoreSubscription),
  updateSubscriptionFromRecurly: callbackify(updateSubscriptionFromRecurly),
  promises: {
    updateAdmin,
    syncSubscription,
    createNewSubscription,
    addUserToGroup,
    updateGroupName,
    refreshUsersFeatures,
    removeUserFromGroup,
    removeUserFromAllGroups,
    deleteSubscription,
    createDeletedSubscription,
    deleteWithV1Id,
    restoreSubscription,
    updateSubscriptionFromRecurly,
    handleExpiredSubscription,
    transferSubscriptionOwnership,
    sendGroupRoleUserProperty,
  },
}
