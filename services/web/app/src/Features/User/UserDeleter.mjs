import { callbackify } from 'node:util'
import logger from '@overleaf/logger'
import Settings from '@overleaf/settings'
import { User } from '../../models/User.mjs'
import { DeletedUser } from '../../models/DeletedUser.mjs'
import { UserAuditLogEntry } from '../../models/UserAuditLogEntry.mjs'
import ProjectDeleter from '../Project/ProjectDeleter.mjs'
import SubscriptionHandler from '../Subscription/SubscriptionHandler.mjs'
import SubscriptionUpdater from '../Subscription/SubscriptionUpdater.mjs'
import SubscriptionLocator from '../Subscription/SubscriptionLocator.mjs'
import UserMembershipsHandler from '../UserMembership/UserMembershipsHandler.mjs'
import UserSessionsManager from './UserSessionsManager.mjs'
import UserAuditLogHandler from './UserAuditLogHandler.mjs'
import InstitutionsAPI from '../Institutions/InstitutionsAPI.mjs'
import Modules from '../../infrastructure/Modules.mjs'
import mongoose from '../../infrastructure/Mongoose.mjs'
import Errors from '../Errors/Errors.js'
import OnboardingDataCollectionManager from '../OnboardingDataCollection/OnboardingDataCollectionManager.mjs'
import EmailHandler from '../Email/EmailHandler.mjs'
import Features from '../../infrastructure/Features.mjs'

export default {
  deleteUser: callbackify(deleteUser),
  deleteMongoUser: callbackify(deleteMongoUser),
  expireDeletedUser: callbackify(expireDeletedUser),
  ensureCanDeleteUser: callbackify(ensureCanDeleteUser),
  expireDeletedUsersAfterDuration: callbackify(expireDeletedUsersAfterDuration),

  promises: {
    deleteUser,
    deleteMongoUser,
    expireDeletedUser,
    ensureCanDeleteUser,
    expireDeletedUsersAfterDuration,
    expireVerifyDeletedUsers,
    expireDeletedUsers,
  },
}

async function deleteUser(userId, options) {
  if (!userId) {
    logger.warn('user_id is null when trying to delete user')
    throw new Error('no user_id')
  }

  try {
    const user = await User.findById(userId).exec()
    logger.info({ userId }, 'deleting user')
    await ensureCanDeleteUser(user, options)

    // add audit log entry before _cleanUpUser removes any group subscriptions
    logger.info({ userId }, 'adding delete-account audit log entry')
    await UserAuditLogHandler.promises.addEntry(
      userId,
      'delete-account',
      options.deleterUser ? options.deleterUser._id : userId,
      options.ipAddress,
      {}
    )

    logger.info({ userId }, 'cleaning up user')
    await _cleanupUser(user, options)

    // Managed users torn down with their lapsed subscription (verify_delete)
    // lose their workspace projects along with everything else.
    if (!options.verify_delete) {
      logger.info({ userId }, 'transferring workspace projects to group admins')
      await Modules.promises.hooks.fire(
        'transferWorkspaceProjectsOfDeletedUser',
        userId,
        {
          initiatorId: options.deleterUser ? options.deleterUser._id : userId,
          ipAddress: options.ipAddress,
        }
      )
    }

    logger.info({ userId }, 'firing deleteUser hook')
    await Modules.promises.hooks.fire('deleteUser', userId.toString())

    logger.info({ userId }, 'creating deleted user record')
    await _createDeletedUser(user, options)
    logger.info({ userId }, 'deleting user projects')
    await ProjectDeleter.promises.deleteUsersProjects(user._id, {
      verify_delete: options.verify_delete,
      subscriptionId: options.subscriptionId,
      deletionBatchId: options.deletionBatchId,
    })
    if (options.skipEmail) {
      logger.info({ userId }, 'skipping sending deletion email to user')
    } else {
      logger.info({ userId }, 'sending deletion email to user')
      await _sendDeleteEmail(user, options.force)
    }
    logger.info({ userId }, 'deleting user record')
    const managed = options.verify_delete && options.subscriptionId
    if (managed) {
      const session = await mongoose.startSession()
      try {
        await session.withTransaction(async () => {
          const result = await User.deleteOne(
            { _id: user._id },
            { session }
          ).exec()
          if (result.deletedCount === 0) return
          await Modules.promises.hooks.fire(
            'addGroupAuditLogEntry',
            {
              groupId: options.subscriptionId,
              operation: 'managed-user-soft-deleted',
              timestamp: new Date(),
              info: {
                entityId: user._id,
                ...(options.deletionBatchId && {
                  deletionBatchId: options.deletionBatchId,
                }),
              },
            },
            session
          )
        })
      } finally {
        await session.endSession()
      }
    } else {
      await deleteMongoUser(user._id)
    }
    logger.info({ userId }, 'user deletion complete')
  } catch (error) {
    logger.warn({ error, userId }, 'something went wrong deleting the user')
    throw error
  }
}

/**
 * delete a user document only
 */
async function deleteMongoUser(userId) {
  if (!userId) {
    throw new Error('no user_id')
  }

  await User.deleteOne({ _id: userId }).exec()
}

async function expireDeletedUsers(now = new Date()) {
  logger.info({}, 'starting deleted users expiration process')

  // First expire users after normal duration (without verify_delete flag)
  await expireDeletedUsersAfterDuration()

  // Then expire and verify users marked for managed subscription deletion
  const { hadErrors } = await expireVerifyDeletedUsers(now)

  logger.info({}, 'completed deleted users expiration process')
  return { hadErrors }
}

async function expireVerifyDeletedUsers(now = new Date()) {
  const deletedUsers = await DeletedUser.find(
    {
      'deleterData.verify_delete': true,
      'deleterData.expiresAt': { $lte: now },
      'deleterData.expiredAt': null,
      user: { $type: 'object' },
    },
    {
      'deleterData.deletedUserId': 1,
      'deleterData.subscriptionId': 1,
      user: 1,
    }
  )
    .sort({ 'deleterData.subscriptionId': 1 })
    .exec()

  if (deletedUsers.length === 0) {
    logger.info({}, 'no verified deleted users found for hard deletion')
    return { hadErrors: false }
  }

  logger.info(
    { userCount: deletedUsers.length },
    'processing verified deleted users for hard deletion'
  )

  let hadErrors = false
  let currentSubscriptionId = null
  let usersForCurrentSub = []

  // Process sorted results, creating batch when subscriptionId changes
  for (const deletedUser of deletedUsers) {
    const subscriptionId = deletedUser.deleterData?.subscriptionId
    if (!subscriptionId) {
      logger.warn(
        { userId: deletedUser.deleterData.deletedUserId },
        'verified deleted user missing subscriptionId, skipping'
      )
      hadErrors = true
      continue
    }

    // Flush previous batch when subscriptionId changes
    if (
      currentSubscriptionId !== null &&
      subscriptionId.toString() !== currentSubscriptionId.toString()
    ) {
      const result = await _expireVerifyUserBatch(
        currentSubscriptionId,
        usersForCurrentSub
      )
      if (result.hadErrors) hadErrors = true
      usersForCurrentSub = []
    }

    currentSubscriptionId = subscriptionId
    usersForCurrentSub.push(deletedUser)
  }

  // Process final batch
  if (currentSubscriptionId !== null && usersForCurrentSub.length > 0) {
    const result = await _expireVerifyUserBatch(
      currentSubscriptionId,
      usersForCurrentSub
    )
    if (result.hadErrors) hadErrors = true
  }

  return { hadErrors }
}

async function _expireVerifyUserBatch(subscriptionId, usersForSub) {
  const initialCount = usersForSub.length
  let deletedCount = 0
  let failureCount = 0

  logger.info(
    { subscriptionId, initialCount },
    'expiring and verifying deleted users for subscription'
  )

  for (const deletedUser of usersForSub) {
    const userId = deletedUser.deleterData.deletedUserId
    try {
      const expired = await expireDeletedUser(userId)
      if (expired !== false) deletedCount++
    } catch (err) {
      logger.warn(
        { userId, subscriptionId, err },
        'failed to expire user during managed deletion'
      )
      failureCount++
    }
  }

  const remaining = initialCount - deletedCount
  logger.info(
    {
      subscriptionId,
      initialCount,
      deleted: deletedCount,
      remaining,
      failures: failureCount,
    },
    'completed expiration and verification batch for subscription'
  )

  return { hadErrors: failureCount > 0 }
}

async function expireDeletedUser(userId) {
  logger.info({ userId }, 'expiring deleted user')
  try {
    const deletedUser = await DeletedUser.findOne({
      'deleterData.deletedUserId': userId,
    }).exec()
    const managed =
      deletedUser.deleterData.verify_delete &&
      deletedUser.deleterData.subscriptionId
    if (managed) {
      if (!deletedUser.user || deletedUser.deleterData.expiredAt) return false
      if (await User.exists({ _id: userId }).exec()) {
        throw new Error('cannot expire a deleted user while the user is active')
      }
    }
    logger.info({ userId }, 'firing expireDeletedUser hook')
    await Modules.promises.hooks.fire('expireDeletedUser', userId.toString())
    logger.info({ userId }, 'removing deleted user onboarding data')
    await OnboardingDataCollectionManager.deleteOnboardingDataCollection(userId)
    logger.info({ userId }, 'redacting PII from the deleted user record')
    if (managed) {
      await UserAuditLogEntry.deleteMany({ userId }).exec()
      const session = await mongoose.startSession()
      try {
        return await session.withTransaction(async () => {
          const timestamp = new Date()
          const result = await DeletedUser.updateOne(
            {
              _id: deletedUser._id,
              'deleterData.expiredAt': null,
              user: { $type: 'object' },
            },
            {
              $unset: { user: '', 'deleterData.deleterIpAddress': '' },
              $set: { 'deleterData.expiredAt': timestamp },
            },
            { session }
          ).exec()
          if (result.matchedCount === 0) return false
          await Modules.promises.hooks.fire(
            'addGroupAuditLogEntry',
            {
              groupId: deletedUser.deleterData.subscriptionId,
              operation: 'managed-user-hard-deleted',
              timestamp,
              info: { entityId: userId },
            },
            session
          )
          return true
        })
      } finally {
        await session.endSession()
      }
    } else {
      deletedUser.user = undefined
      deletedUser.deleterData.deleterIpAddress = undefined
      deletedUser.deleterData.expiredAt = new Date()
      await deletedUser.save()
    }
    logger.info({ userId }, 'deleted user expiry complete')
  } catch (error) {
    logger.warn(
      { error, userId },
      'something went wrong expiring the deleted user'
    )
    throw error
  }
}

async function expireDeletedUsersAfterDuration() {
  const deletedUsers = await DeletedUser.find({
    'deleterData.deletedAt': {
      $lt: new Date(Date.now() - Settings.userHardDeletionDelay),
    },
    'deleterData.verify_delete': { $ne: true },
    user: { $type: 'object' },
  }).exec()

  if (deletedUsers.length === 0) {
    return
  }
  logger.info(
    {
      deletedUsers: deletedUsers.length,
      retentionPeriodInDays:
        Settings.userHardDeletionDelay / (1000 * 60 * 60 * 24),
    },
    'expiring batch of deleted users older than retention period'
  )
  try {
    for (let i = 0; i < deletedUsers.length; i++) {
      const deletedUserId = deletedUsers[i].deleterData.deletedUserId
      await expireDeletedUser(deletedUserId)
      logger.info({ deletedUserId }, 'removing deleted user audit log entries')
      await UserAuditLogEntry.deleteMany({ userId: deletedUserId }).exec()
      if (Settings.shuttingDown) {
        logger.warn(
          { userCount: deletedUsers.length, processedCount: i + 1 },
          'graceful shutdown in progress, stopping batch of deleted users early'
        )
        return
      }
    }
    logger.info(
      { deletedUsers: deletedUsers.length },
      'batch of deleted users expired successfully'
    )
  } catch (error) {
    logger.warn(
      { error },
      'something went wrong expiring batch of deleted users'
    )
    throw error
  }
}

async function ensureCanDeleteUser(user, options = {}) {
  if (!Features.hasFeature('saas')) return
  const subscription =
    await SubscriptionLocator.promises.getUsersSubscription(user)
  if (!subscription) return

  // allows managed users to be deleted before the subscription is deleted.
  // which means any failures in the deletion process can be retried.
  if (
    options.subscriptionId &&
    subscription._id.toString() === options.subscriptionId.toString()
  )
    return

  throw new Errors.SubscriptionAdminDeletionError({})
}

async function _sendDeleteEmail(user, force) {
  const emailOptions = {
    to: user.email,
    action: 'account deleted',
    actionDescribed: 'your Overleaf account was deleted',
  }
  try {
    await EmailHandler.promises.sendEmail('securityAlert', emailOptions)
  } catch (error) {
    if (force) {
      logger.error(
        { error },
        'error sending account deletion email notification'
      )
    } else {
      throw error
    }
  }
}

async function _createDeletedUser(user, options) {
  await DeletedUser.updateOne(
    { 'deleterData.deletedUserId': user._id },
    {
      user,
      deleterData: {
        deletedAt: new Date(),
        deleterId: options.deleterUser ? options.deleterUser._id : undefined,
        deleterIpAddress: options.ipAddress,
        deletedUserId: user._id,
        deletedUserLastLoggedIn: user.lastLoggedIn,
        deletedUserSignUpDate: user.signUpDate,
        deletedUserLoginCount: user.loginCount,
        deletedUserReferralId: user.referal_id,
        deletedUserReferredUsers: user.refered_users,
        deletedUserReferredUserCount: user.refered_user_count,
        deletedUserOverleafId: user.overleaf ? user.overleaf.id : undefined,
        // Only set when deleting on behalf of a managed subscription teardown:
        // the record is kept until expiresAt so the deletion can be verified.
        ...(options.verify_delete && {
          verify_delete: options.verify_delete,
          subscriptionId: options.subscriptionId,
          expiresAt: new Date(Date.now() + Settings.userHardDeletionDelay),
        }),
      },
    },
    { upsert: true }
  )
}

async function _cleanupUser(user, options = {}) {
  const userId = user._id

  logger.info({ userId }, '[cleanupUser] removing user sessions from Redis')
  await UserSessionsManager.promises.removeSessionsFromRedis(user)
  if (Features.hasFeature('saas')) {
    // allows managed users to be deleted while their subscription still exists.
    // the subscription lapsed long ago, so the payment provider rejects
    // cancelling it again, and the cancellation email would go to a user we are
    // about to delete.
    if (options.skipSubscriptionCancellation) {
      logger.info(
        { userId },
        '[cleanupUser] skipping subscription cancellation'
      )
    } else {
      logger.info({ userId }, '[cleanupUser] cancelling subscription')
      await SubscriptionHandler.promises.cancelSubscription(user)
    }
    logger.info({ userId }, '[cleanupUser] deleting affiliations')
    await InstitutionsAPI.promises.deleteAffiliations(userId)
    logger.info({ userId }, '[cleanupUser] removing user from groups')
    await SubscriptionUpdater.promises.removeUserFromAllGroups(userId, {
      skipWorkspaceProjectTransfer: true,
    })
    logger.info({ userId }, '[cleanupUser] removing user from memberships')
    await UserMembershipsHandler.promises.removeUserFromAllEntities(userId)
  }
  logger.info({ userId }, '[cleanupUser] removing personal access tokens')
  await Modules.promises.hooks.fire('cleanupPersonalAccessTokens', userId, [
    'collabratec',
    'git_bridge',
  ])
}
