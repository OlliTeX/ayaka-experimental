import {
  ContactFormNotification,
  CONTACT_FORM_NOTIFICATION_ID,
} from '../../models/ContactFormNotification.mjs'
import { addRequiredCleanupHandlerBeforeDrainingConnections } from '../../infrastructure/GracefulShutdown.mjs'
import logger from '@overleaf/logger'

const ContactFormNotificationManager = {
  _cachedNotification: null,

  // Read on every page render, so serve it from the cache rather than the
  // database. Other pods pick up a change on their next refresh.
  getNotification() {
    const notification = this._cachedNotification
    if (!notification?.enabled) return null
    // whitespace-only content would render as an empty notification
    return notification.content?.trim() || null
  },

  async getNotificationFromDB() {
    return await ContactFormNotification.findOne({
      _id: CONTACT_FORM_NOTIFICATION_ID,
    }).exec()
  },

  async setNotification({ content, enabled }) {
    await ContactFormNotification.updateOne(
      { _id: CONTACT_FORM_NOTIFICATION_ID },
      { content, enabled },
      { upsert: true }
    ).exec()
    await this.refreshCache()
  },

  async refreshCache() {
    this._cachedNotification = await this.getNotificationFromDB()
  },

  refreshCacheInBackground() {
    this.refreshCache().catch(err => {
      logger.warn({ err }, 'failed to refresh contact form notification cache')
    })
  },
}

const CACHE_TIMEOUT = 10 * 1000 * (Math.random() + 2) // 20-30 seconds
ContactFormNotificationManager.refreshCacheInBackground()
const intervalHandle = setInterval(
  () => ContactFormNotificationManager.refreshCacheInBackground(),
  CACHE_TIMEOUT
)

addRequiredCleanupHandlerBeforeDrainingConnections(
  'update contact form notification',
  () => {
    clearInterval(intervalHandle)
  }
)

export default {
  getNotification: ContactFormNotificationManager.getNotification.bind(
    ContactFormNotificationManager
  ),
  promises: ContactFormNotificationManager,
}
