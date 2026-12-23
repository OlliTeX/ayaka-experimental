// @ts-check

import { db, ObjectId } from '../../../../app/src/infrastructure/mongodb.mjs'
import { callbackifyAll } from '@overleaf/promise-utils'
import ProjectGetter from '../../../../app/src/Features/Project/ProjectGetter.mjs'
import Errors from '../../../../app/src/Features/Errors/Errors.js'
import {
  normalizeProjectPreferences,
  normalizeGlobalPreferences,
} from './PreferenceNormalizer.mjs'
import {
  listChannelTypes,
  getChannel,
  maskChannelValues,
} from './ChannelCatalog.mjs'

/**
 * Notification preference storage.
 *
 * Collection `notificationsPreferences` (migration 20251110151140):
 * - per project: { user_id, project_id, <12 preference keys> }
 * - global:      { user_id, project_id: null, muteAllNotifications, ... }
 *
 * Both variants share the unique index `user_id_1_project_id_1`
 * (project_id: null for the global doc).
 */

/**
 * @param {any} project
 * @param {any} userId
 */
function _hasProjectAccess(project, userId) {
  if (!project) return false
  const userIdString = new ObjectId(userId).toString()

  if (project.owner_ref?.toString() === userIdString) {
    return true
  }

  const ids = [
    ...(project.collaberator_refs || []),
    ...(project.readOnly_refs || []),
    ...(project.tokenAccessReadAndWrite_refs || []),
    ...(project.tokenAccessReadOnly_refs || []),
  ]

  return ids.some(id => id?.toString() === userIdString)
}

/**
 * @param {string} projectId
 * @param {string} userId
 */
async function _ensureProjectMembership(userId, projectId) {
  const project = await ProjectGetter.promises.getProject(projectId, {
    owner_ref: 1,
    collaberator_refs: 1,
    readOnly_refs: 1,
    tokenAccessReadAndWrite_refs: 1,
    tokenAccessReadOnly_refs: 1,
  })

  if (!project) {
    throw new Errors.NotFoundError(`project ${projectId} not found`)
  }

  if (!_hasProjectAccess(project, userId)) {
    throw new Errors.ForbiddenError(
      `user ${userId} is not allowed to access project ${projectId}`
    )
  }
}

/**
 * @param {string} projectId
 * @param {string} userId
 */
async function getProjectPreferences(userId, projectId) {
  await _ensureProjectMembership(userId, projectId)

  const [preference, globalPreference] = await Promise.all([
    db.notificationsPreferences.findOne({
      user_id: new ObjectId(userId),
      project_id: new ObjectId(projectId),
    }),
    db.notificationsPreferences.findOne({
      user_id: new ObjectId(userId),
      project_id: null,
    }),
  ])

  const preferences = /** @type {any} */ (preference
    ? normalizeProjectPreferences(preference)
    : normalizeProjectPreferences({}))

  // Contract: the frontend hook (use-project-notification-preferences.ts)
  // reads `muteAllNotifications` from this response to render the
  // "globally muted" state, so the global flag is merged in here.
  preferences.muteAllNotifications =
    normalizeGlobalPreferences(globalPreference).muteAllNotifications

  return preferences
}

/**
 * @param {any} userId
 * @param {any} projectId
 * @param {any} preferences
 */
async function saveProjectPreferences(userId, projectId, preferences) {
  await _ensureProjectMembership(userId, projectId)

  const normalizedPreferences = normalizeProjectPreferences(preferences)

  await db.notificationsPreferences.updateOne(
    {
      user_id: new ObjectId(userId),
      project_id: new ObjectId(projectId),
    },
    { $set: normalizedPreferences },
    { upsert: true }
  )

  return normalizedPreferences
}

/**
 * @param {string} userId
 */
async function getGlobalPreferences(userId) {
  const preference = await db.notificationsPreferences.findOne({
    user_id: new ObjectId(userId),
    project_id: null,
  })

  return preference
    ? normalizeGlobalPreferences(preference)
    : normalizeGlobalPreferences({})
}

/**
 * @param {any} userId
 * @param {any} preferences
 */
/**
 * @param {any} userId
 * @param {any} preferences
 */
async function saveGlobalPreferences(userId, preferences) {
  const normalizedPreferences = normalizeGlobalPreferences(preferences)

  await db.notificationsPreferences.updateOne(
    {
      user_id: new ObjectId(userId),
      project_id: null,
    },
    { $set: normalizedPreferences },
    { upsert: true }
  )

  return normalizedPreferences
}

/**
 * Channel configuration storage (same global doc as the other settings).
 *
 * `channels.browserPush.subscription` — the user's PushSubscription, stored
 * when they enable browser notifications on the settings page.
 *
 * Browser-push stores the raw subscription object (it is not a display
 * secret — the browser owns it). Email needs no stored configuration: it
 * goes to the account email by default.
 */
/**
 * @param {any} userId
 */
async function saveChannelConfiguration(userId, { channels = {} }) {
  /** @type {Record<string, any>} */
  const set = {}
  for (const [type, values] of Object.entries(channels)) {
    const channel = getChannel(type)
    if (!channel?.browserPush || !values || typeof values !== 'object') continue
    if (values.subscription) {
      // The dispatcher POSTs to this endpoint server-side; only accept
      // well-formed https endpoints (the ServiceWorker API guarantees
      // https for real subscriptions).
      const endpoint = values.subscription.endpoint
      if (
        typeof endpoint !== 'string' ||
        !endpoint.startsWith('https://')
      ) {
        throw new Error('push subscription endpoint must be an https URL')
      }
      set[`channels.${type}.subscription`] = values.subscription
    }
  }

  if (Object.keys(set).length === 0) return { saved: false }

  await db.notificationsPreferences.updateOne(
    { user_id: new ObjectId(userId), project_id: null },
    { $set: set },
    { upsert: true }
  )

  return { saved: true }
}

/**
 * Read the user's channel configuration for the settings page: per-type
 * value presence and the masked values (browser push reports subscription
 * presence instead of values).
 */
/**
 * @param {any} userId
 */
async function getChannelConfiguration(userId) {
  const doc = await db.notificationsPreferences.findOne({
    user_id: new ObjectId(userId),
    project_id: null,
  })

  /** @type {Record<string, any>} */
  const channels = {}
  for (const type of listChannelTypes()) {
    const channel = getChannel(type)
    const values = doc?.channels?.[type] || {}
    channels[type] = {
      label: channel.label,
      browserPush: Boolean(channel.browserPush),
      configured: Object.values(values).some(v => v !== undefined && v !== null),
      values: maskChannelValues(type, values),
    }
  }

  return { channels }
}

/** Clear the user's stored browser-push subscription. Email delivery is
 * unaffected (it goes to the account email). */
/**
 * @param {any} userId
 */
async function deletePushSubscription(userId) {
  await db.notificationsPreferences.updateOne(
    { user_id: new ObjectId(userId), project_id: null },
    { $unset: { 'channels.browserPush.subscription': '' } }
  )
  return { removed: true }
}

const NotificationsPreferencesHandler = {
  getProjectPreferences,
  saveProjectPreferences,
  getGlobalPreferences,
  saveGlobalPreferences,
  saveChannelConfiguration,
  getChannelConfiguration,
  deletePushSubscription,
}

export default {
  ...callbackifyAll(NotificationsPreferencesHandler),
  promises: NotificationsPreferencesHandler,
}
