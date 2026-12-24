// Recurly-Stripe migration: billing remediation notices.
// TODO: Delete when migration renewals have all been processed.
export const BILLING_ADDRESS_PENDING = 'notification_billing_address_pending'
export const PAYMENT_METHOD_PENDING = 'notification_payment_method_pending'
export const BILLING_ADDRESS_SUBSCRIPTION_ENDED =
  'notification_billing_address_subscription_ended'
// Shown before migration, while the subscription is still in Recurly.
export const BILLING_ADDRESS_PENDING_RECURLY =
  'notification_billing_address_pending_recurly'

export const BILLING_REMEDIATION_TEMPLATE_KEYS = [
  BILLING_ADDRESS_PENDING,
  PAYMENT_METHOD_PENDING,
  BILLING_ADDRESS_SUBSCRIPTION_ENDED,
  BILLING_ADDRESS_PENDING_RECURLY,
]
