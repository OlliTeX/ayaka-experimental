import mongoose from '../infrastructure/Mongoose.mjs'

const { Schema } = mongoose

// Stored under a fixed id so concurrent saves update the one document rather
// than inserting another.
export const CONTACT_FORM_NOTIFICATION_ID = 'contactFormNotification'

const ContactFormNotificationSchema = new Schema(
  {
    _id: { type: String, required: true },
    content: { type: String, default: '' },
    enabled: { type: Boolean, default: false },
  },
  {
    collection: 'contactFormNotifications',
    minimize: false,
  }
)

export const ContactFormNotification = mongoose.model(
  'ContactFormNotification',
  ContactFormNotificationSchema
)
