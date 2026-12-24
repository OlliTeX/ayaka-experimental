import mongoose from '../infrastructure/Mongoose.mjs'
const { Schema } = mongoose

export const RECAPTCHA_CONFIG_SINGLETON_ID = 'recaptcha-admin-state'

export const RecaptchaConfigSchema = new Schema(
  {
    _id: { type: String, default: RECAPTCHA_CONFIG_SINGLETON_ID },
    disabled: {
      login: { type: Boolean, default: false },
      passwordReset: { type: Boolean, default: false },
      register: { type: Boolean, default: false },
      addEmail: { type: Boolean, default: false },
    },
  },
  {
    collection: 'recaptchaConfigs',
    minimize: false,
  }
)

export const RecaptchaConfig = mongoose.model(
  'RecaptchaConfig',
  RecaptchaConfigSchema
)
