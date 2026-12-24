// Project-list notice for US/Canada Recurly subscriptions whose billing info
// has no postal code, which the migration uses as its sign of an incomplete
// address. Stripe needs a postal code to tax them, so the migration holds
// them back; adding it here lets them migrate as ordinary subscriptions.
//
// Temporary: remove with the Recurly migration's remediation notices.
import logger from '@overleaf/logger'
import OError from '@overleaf/o-error'
import NotificationsBuilder from '../Notifications/NotificationsBuilder.mjs'
import NotificationsHandler from '../Notifications/NotificationsHandler.mjs'
import { BILLING_ADDRESS_PENDING_RECURLY } from '../Notifications/BillingRemediationTemplateKeys.mjs'
import RecurlyClient from './RecurlyClient.mjs'
import SubscriptionLocator from './SubscriptionLocator.mjs'

/**
 * @import { PaymentProviderSubscription } from './PaymentProviderEntities.mjs'
 */

const ONE_DAY_MS = 24 * 60 * 60 * 1000
// Outlives the migration, so the record stays a candidate for the daily
// reconcile across renewals; the reconcile marks it read once it no longer
// applies.
const NOTICE_TTL_DAYS = 365

const POSTAL_CODE_PATTERNS = {
  US: /^\d{5}(-?\d{4})?$/,
  CA: /^[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z] ?\d[ABCEGHJ-NPRSTV-Z]\d$/i,
}

// ISO 3166-2 codes, as in the form's list; Recurly and Stripe take these.
export const REGION_CODES = {
  US: [
    'AL',
    'AK',
    'AZ',
    'AR',
    'CA',
    'CO',
    'CT',
    'DE',
    'DC',
    'FL',
    'GA',
    'HI',
    'ID',
    'IL',
    'IN',
    'IA',
    'KS',
    'KY',
    'LA',
    'ME',
    'MD',
    'MA',
    'MI',
    'MN',
    'MS',
    'MO',
    'MT',
    'NE',
    'NV',
    'NH',
    'NJ',
    'NM',
    'NY',
    'NC',
    'ND',
    'OH',
    'OK',
    'OR',
    'PA',
    'RI',
    'SC',
    'SD',
    'TN',
    'TX',
    'UT',
    'VT',
    'VA',
    'WA',
    'WV',
    'WI',
    'WY',
    'AS',
    'GU',
    'MP',
    'PR',
    'VI',
    'AA',
    'AE',
    'AP',
  ],
  CA: [
    'AB',
    'BC',
    'MB',
    'NB',
    'NL',
    'NS',
    'NT',
    'NU',
    'ON',
    'PE',
    'QC',
    'SK',
    'YT',
  ],
}
const ANNUAL_MIN_DAYS = 40

/**
 * 'annual' or 'monthly', from the length of the current period.
 *
 * @param {PaymentProviderSubscription} subscription
 */
export function cadenceOf(subscription) {
  const days =
    (new Date(subscription.periodEnd).getTime() -
      new Date(subscription.periodStart).getTime()) /
    ONE_DAY_MS
  return days > ANNUAL_MIN_DAYS ? 'annual' : 'monthly'
}

export class AddressNotPendingError extends OError {}
export class InvalidPostalCodeError extends OError {}
export class InvalidRegionError extends OError {}

/**
 * The postal code in the form Stripe Tax accepts, or null if it is not one.
 *
 * @param {string} country
 * @param {string} postalCode
 * @return {string | null}
 */
export function normalizePostalCode(country, postalCode) {
  const pattern = POSTAL_CODE_PATTERNS[country]
  const value = (postalCode ?? '').trim()
  if (!pattern || !pattern.test(value)) {
    return null
  }
  if (country === 'CA') {
    const compact = value.replace(' ', '').toUpperCase()
    return `${compact.slice(0, 3)} ${compact.slice(3)}`
  }
  // ZIP+4 as Stripe Tax expects it
  return value.length === 9 ? `${value.slice(0, 5)}-${value.slice(5)}` : value
}

/**
 * @typedef {{ country?: string | null, street1?: string | null,
 *   city?: string | null, postalCode?: string | null }} BillingAddress
 */

/**
 * US/CA billing info without a valid postal code: all Stripe Tax needs to
 * locate them, and what the pipeline checks. The form still asks for the full
 * address, but the Recurly hosted page has no city field, so a fix made there
 * must clear the notice too.
 *
 * @param {BillingAddress | null} address
 */
export function isIncompleteAddress(address) {
  if (address == null) {
    return false
  }
  const country = (address.country ?? '').toUpperCase()
  return (
    country in POSTAL_CODE_PATTERNS &&
    normalizePostalCode(country, address.postalCode) == null
  )
}

/**
 * Cancelling and manually collected subscriptions are left alone, as in the
 * Stripe-side reconcile.
 *
 * @param {PaymentProviderSubscription | null} subscription
 * @param {BillingAddress | null} address
 */
export function needsNotice(subscription, address) {
  return (
    subscription != null &&
    subscription.state === 'active' &&
    subscription.collectionMethod === 'automatic' &&
    isIncompleteAddress(address)
  )
}

/**
 * Whether the subscription has moved to Stripe. The cutover postpones the
 * Recurly subscription rather than cancelling it, so only Mongo shows this:
 * true unless the user's Mongo subscription still points at this Recurly
 * subscription, so also true for a user with no subscription record at all.
 *
 * @param {string} userId
 * @param {PaymentProviderSubscription} subscription
 */
export async function isMigrated(userId, subscription) {
  const mongoSubscription =
    await SubscriptionLocator.promises.getUsersSubscription(userId)
  return mongoSubscription?.recurlySubscription_id !== subscription.id
}

/**
 * The user's Recurly subscription and billing address, with the subscription
 * null once it has migrated.
 *
 * @param {string} userId
 */
async function getRecurlyState(userId) {
  const [subscription, address] = await Promise.all([
    RecurlyClient.promises.getSubscriptionForUser(userId),
    RecurlyClient.promises.getBillingAddress(userId),
  ])
  const migrated =
    subscription != null && (await isMigrated(userId, subscription))
  return { subscription: migrated ? null : subscription, address, migrated }
}

/**
 * The user's unread Recurly-era address notices. Fails rather than treating
 * a notifications outage as no notices, so a reconcile never reports a notice
 * cleared that it could not see.
 *
 * @param {string} userId
 */
async function getNotices(userId) {
  const notifications =
    await NotificationsHandler.promises.getUserNotifications(userId, {
      throwOnRequestFailure: true,
    })
  return notifications.filter(
    n => n.templateKey === BILLING_ADDRESS_PENDING_RECURLY
  )
}

/**
 * Shows the notice while the subscription needs an address, and marks read
 * every Recurly-era notice that no longer applies: the current one once the
 * address is complete, and any for an earlier subscription. Creating an
 * existing notice is a no-op, so this is safe to call on every check.
 *
 * @param {string} userId
 * @param {PaymentProviderSubscription | null} subscription the user's active
 *   Recurly subscription, or null once there is none to show a notice for
 * @param {BillingAddress | null} address
 * @param {{ key: string }[]} [notices] the user's notices, if already fetched
 * @return {Promise<'notified' | 'cleared'>}
 */
async function reconcile(userId, subscription, address, notices) {
  let currentKey = null
  if (needsNotice(subscription, address)) {
    const notice = NotificationsBuilder.promises.billingAddressPendingRecurly(
      userId,
      subscription.id
    )
    await notice.create({}, new Date(Date.now() + NOTICE_TTL_DAYS * ONE_DAY_MS))
    currentKey = notice.key
  }
  for (const notice of notices ?? (await getNotices(userId))) {
    if (notice.key === currentKey) continue
    await NotificationsHandler.promises.markAsReadWithKey(userId, notice.key, {
      throwOnRequestFailure: true,
    })
  }
  return currentKey ? 'notified' : 'cleared'
}

/**
 * Re-checks the user's unread notices against Recurly. Cheap to call on every
 * billing info update: it only reaches Recurly for users who have a notice.
 * Leaves a migrated subscription's notice to the daily reconcile, which marks
 * it read once the Stripe-side notice has taken over.
 *
 * @param {string} userId
 * @return {Promise<'notified' | 'cleared' | 'no-notice' | 'migrated'>}
 */
async function heal(userId) {
  const notices = await getNotices(userId)
  if (notices.length === 0) {
    return 'no-notice'
  }
  const { subscription, address, migrated } = await getRecurlyState(userId)
  if (migrated) {
    return 'migrated'
  }
  return await reconcile(userId, subscription, address, notices)
}

/**
 * The current billing address, for prefilling the form, or null if the user
 * has no Recurly subscription waiting on one.
 *
 * @param {string} userId
 */
async function getPendingAddress(userId) {
  const { subscription, address } = await getRecurlyState(userId)
  if (!needsNotice(subscription, address)) {
    return null
  }
  return {
    country: address.country.toUpperCase(),
    street1: address.street1 ?? '',
    street2: address.street2 ?? '',
    city: address.city ?? '',
    region: address.region ?? '',
  }
}

/**
 * Saves the full address to the Recurly billing info without touching the
 * payment method, then clears the notice.
 *
 * The country is the one already on file: the form shows it but cannot
 * change it.
 *
 * @param {string} userId
 * @param {{ postalCode: string, street1: string, street2?: string,
 *   city: string, region: string }} input
 */
async function updatePendingAddress(userId, input) {
  const { subscription, address: current } = await getRecurlyState(userId)
  if (!needsNotice(subscription, current)) {
    throw new AddressNotPendingError('billing address is not pending', {
      userId,
    })
  }
  const country = current.country.toUpperCase()
  const postalCode = normalizePostalCode(country, input.postalCode)
  if (postalCode == null) {
    throw new InvalidPostalCodeError('invalid postal code', { country })
  }
  if (!REGION_CODES[country]?.includes(input.region)) {
    throw new InvalidRegionError('invalid region', {
      country,
      region: input.region,
    })
  }
  const address = {
    phone: current.phone ?? undefined,
    street1: input.street1.trim(),
    street2: input.street2?.trim() || undefined,
    city: input.city.trim(),
    region: input.region,
    country,
    postalCode,
  }
  const updated = await RecurlyClient.promises.updateBillingAddress(
    userId,
    address
  )
  logger.debug(
    { userId, subscriptionId: subscription.id },
    'added full address to Recurly billing info'
  )
  try {
    await reconcile(userId, subscription, updated)
  } catch (err) {
    // The address is saved; the daily reconcile will clear the notice.
    logger.warn(
      { err, userId },
      'failed to clear Recurly address-pending notification'
    )
  }
}

/**
 * Never lets a notifications or Recurly failure fail the caller.
 *
 * @param {string} userId
 */
async function healSafely(userId) {
  try {
    return await heal(userId)
  } catch (err) {
    logger.warn(
      { err, userId },
      'failed to heal Recurly address-pending notifications'
    )
    return null
  }
}

export default {
  reconcile,
  heal,
  healSafely,
  getPendingAddress,
  updatePendingAddress,
}
