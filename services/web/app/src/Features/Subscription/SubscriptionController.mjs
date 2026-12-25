// @ts-check

import SessionManager from '../Authentication/SessionManager.mjs'
import SubscriptionHandler from './SubscriptionHandler.mjs'
import SubscriptionHelper from './SubscriptionHelper.mjs'
import SubscriptionViewModelBuilder from './SubscriptionViewModelBuilder.mjs'
import SubscriptionLocator from './SubscriptionLocator.mjs'
import LimitationsManager from './LimitationsManager.mjs'
import RecurlyWrapper from './RecurlyWrapper.mjs'
import Settings from '@overleaf/settings'
import logger from '@overleaf/logger'
import GeoIpLookup from '../../infrastructure/GeoIpLookup.mjs'
import FeaturesUpdater from './FeaturesUpdater.mjs'
import GroupPlansData from './GroupPlansData.mjs'
import V1SubscriptionManager from './V1SubscriptionManager.mjs'
import AnalyticsManager from '../Analytics/AnalyticsManager.mjs'
import RecurlyEventHandler from './RecurlyEventHandler.mjs'
import { expressify } from '@overleaf/promise-utils'
import OError from '@overleaf/o-error'
import Errors from './Errors.mjs'
import { SubscriptionNotFoundError } from '../Errors/Errors.js'
import SplitTestHandler from '../SplitTests/SplitTestHandler.mjs'
import AuthorizationManager from '../Authorization/AuthorizationManager.mjs'
import Modules from '../../infrastructure/Modules.mjs'
import async from 'async'
import HttpErrorHandler from '../Errors/HttpErrorHandler.mjs'
import { AI_ADD_ON_CODE } from './AiHelper.mjs'
import PlansLocator from './PlansLocator.mjs'
import {
  annualMonthsFree,
  DEFAULT_PRICE_VERSION,
  MIN_ANNUAL_MONTHS_FREE,
} from './PriceVersions.mjs'
import { User } from '../../models/User.mjs'
import UserGetter from '../User/UserGetter.mjs'
import { sanitizeSessionUserForFrontEnd } from '../../infrastructure/FrontEndUser.mjs'
import { z, zz, parseReq } from '../../infrastructure/Validation.mjs'
import { Subscription } from '../../models/Subscription.mjs'
import SubscriptionChangePreviewBuilder from './SubscriptionChangePreviewBuilder.mjs'
import RecurlyAddressPendingNotifications, {
  AddressNotPendingError,
  InvalidPostalCodeError,
  InvalidRegionError,
} from './RecurlyAddressPendingNotifications.mjs'

const { AddOnNotPresentError, MultiplePendingChangesError } = Errors

const {
  AddressPendingReactivationError,
  PaymentMethodPendingReactivationError,
} = Errors

const SUBSCRIPTION_PAUSED_REDIRECT_PATH =
  '/user/subscription?redirect-reason=subscription-paused'

const ANNUAL_SWITCH_PROMPT_PLAN_CODES = /** @type {Record<string, string>} */ ({
  student: 'student-annual',
  collaborator: 'collaborator-annual',
  professional: 'professional-annual',
})

/**
 * The annual plan to offer a monthly subscriber, with what switching saves
 * against `monthlyPaid`, the price they are billed today. Nothing is offered
 * when a price is unavailable, or the saving is under whole months: the bar the
 * headline is truthful at, which keeps the old prices out.
 *
 * @param {Pick<Plan, 'planCode' | 'name' | 'listPrice' | 'monthlyEquivalentListPrice'>[]} plans
 * @param {string | undefined} planCode - the plan the subscriber is on
 * @param {number | undefined} monthlyPaid
 * @returns {AnnualSwitchOffer | undefined}
 */
function getAnnualSwitchOffer(plans, planCode, monthlyPaid) {
  const annualPlan = plans.find(
    plan => plan.planCode === ANNUAL_SWITCH_PROMPT_PLAN_CODES[planCode ?? '']
  )
  const { listPrice, monthlyEquivalentListPrice } = annualPlan ?? {}
  if (
    !annualPlan ||
    !listPrice ||
    !monthlyEquivalentListPrice ||
    !monthlyPaid
  ) {
    return undefined
  }
  const monthsFree = annualMonthsFree(monthlyPaid, listPrice)
  if (monthsFree < MIN_ANNUAL_MONTHS_FREE) {
    return undefined
  }
  // Quoted against the monthly equivalent as displayed, the months against the
  // annual price itself
  const percentage = Math.floor(
    (1 - monthlyEquivalentListPrice / monthlyPaid) * 100
  )
  return {
    planCode: annualPlan.planCode,
    planName: annualPlan.name,
    monthlyEquivalentPrice: monthlyEquivalentListPrice,
    monthsFree,
    savingPercentage: percentage > 0 ? percentage : undefined,
  }
}

/**
 * The charges to itemise under "Payment details" on the confirmation page.
 * Credits take our own wording rather than the provider's and sort last, so the
 * refund for the plan being left reads directly above the total.
 *
 * @param {import('../../../../types/subscription/subscription-change-preview').ImmediateCharge} immediateCharge
 * @param {string} planName
 * @param {string} refundDescription
 * @returns {{ description: string, amount: number }[]}
 */
function getImmediateChargeLines(immediateCharge, planName, refundDescription) {
  if (immediateCharge.lineItems.length > 1) {
    return immediateCharge.lineItems
      .map(item => ({
        description: item.subtotal < 0 ? refundDescription : item.description,
        amount: item.subtotal,
      }))
      .sort((a, b) => Number(a.amount < 0) - Number(b.amount < 0))
  }

  return [{ description: planName, amount: immediateCharge.subtotal }]
}

/**
 * @typedef {import('../../../../types/subscription/currency').CurrencyCode} CurrencyCode
 * @typedef {import('../../../../types/subscription/plan').Plan} Plan
 * @typedef {import('../../../../types/subscription/plan').AnnualSwitchOffer} AnnualSwitchOffer
 * @typedef {import('express').Request} Request
 * @typedef {import('express').Response} Response
 * @typedef {import('express').NextFunction} NextFunction
 */

/**
 * Check if a Stripe subscription is currently paused
 * @param {Record<string, any>} subscription - The subscription object
 * @returns {Promise<boolean>}
 */
async function _checkStripeSubscriptionPauseStatus(subscription) {
  if (
    !subscription.paymentProvider?.service?.includes('stripe') ||
    !subscription.paymentProvider.subscriptionId
  ) {
    return false
  }

  const [paymentRecord] = await Modules.promises.hooks.fire(
    'getPaymentFromRecord',
    subscription
  )

  return !!(
    paymentRecord.subscription.remainingPauseCycles &&
    paymentRecord.subscription.remainingPauseCycles > 0
  )
}

/**
 * Check if a Recurly subscription is currently paused
 * @param {Record<string, any>} subscription - The subscription object
 * @returns {Promise<boolean>}
 */
async function _checkRecurlySubscriptionPauseStatus(subscription) {
  if (!subscription.recurlySubscription_id) {
    return false
  }

  if (subscription.recurlyStatus?.state === 'paused') {
    return true
  }

  // Get the recurly subscription as this may be a pending pause
  const recurlySubscription = await RecurlyWrapper.promises.getSubscription(
    subscription.recurlySubscription_id
  )

  return !!(
    recurlySubscription.remaining_pause_cycles &&
    recurlySubscription.remaining_pause_cycles > 0
  )
}

/**
 * Check if a user's subscription is currently paused
 * @param {Record<string, any>} user - The user object
 * @returns {Promise<{isPaused: boolean, redirectPath?: string}>}
 */
async function checkSubscriptionPauseStatus(user) {
  try {
    const { subscription } =
      await LimitationsManager.promises.userHasSubscription(user)

    if (!subscription) {
      return { isPaused: false }
    }

    const isStripePaused =
      await _checkStripeSubscriptionPauseStatus(subscription)
    if (isStripePaused) {
      return {
        isPaused: true,
        redirectPath: SUBSCRIPTION_PAUSED_REDIRECT_PATH,
      }
    }

    const isRecurlyPaused =
      await _checkRecurlySubscriptionPauseStatus(subscription)
    if (isRecurlyPaused) {
      return {
        isPaused: true,
        redirectPath: SUBSCRIPTION_PAUSED_REDIRECT_PATH,
      }
    }
  } catch (err) {
    logger.warn(
      { err, userId: user._id },
      'Failed to check user subscription for pause status'
    )
  }

  return { isPaused: false }
}

/**
 * @import { PaymentMethod } from './types'
 */

const groupPlanModalOptions = Settings.groupPlanModalOptions

function formatGroupPlansDataForDash() {
  return {
    plans: [...groupPlanModalOptions.plan_codes],
    sizes: [...groupPlanModalOptions.sizes],
    usages: [...groupPlanModalOptions.usages],
    priceByUsageTypeAndSize: JSON.parse(JSON.stringify(GroupPlansData)),
  }
}

const userSubscriptionPageSchema = z.object({
  query: z.object({
    // rendered verbatim into the subscription dashboard; not consumed as a
    // real error-code enum by this handler.
    errorCode: z.string().optional(),
    // not consumed
    hasSubscription: z.stringbool().optional(),
  }),
})

/**
 * @param {Request} req
 * @param {Response} res
 */
async function userSubscriptionPage(req, res) {
  const { query } = parseReq(req, userSubscriptionPageSchema, {
    logOnly: true,
  })
  const user = SessionManager.getSessionUser(req.session)
  const splitTests = [
    'sharing-updates-sharing-permissions',
    'pause-subscription',
    'combined-user-management',
    'shared-workspace',
  ]
  await Promise.all(
    splitTests.map(test =>
      SplitTestHandler.promises.getAssignment(req, res, test)
    )
  )

  const results =
    await SubscriptionViewModelBuilder.promises.buildUsersSubscriptionViewModel(
      user,
      req.i18n.language
    )
  const {
    personalSubscription,
    memberGroupSubscriptions,
    managedGroupSubscriptions,
    currentInstitutionsWithLicence,
    managedInstitutions,
    managedPublishers,
  } = results
  const { hasSubscription } =
    await LimitationsManager.promises.userHasSubscription(user)

  const userCanExtendTrial = (
    await Modules.promises.hooks.fire('userCanExtendTrial', req, res, user)
  )?.[0]
  const redirectedPaymentErrorCode = query.errorCode
  const isInTrial = SubscriptionHelper.isInTrial(
    personalSubscription?.payment?.trialEndsAt
  )
  // The change plan modal must quote prices from the same price version that the
  // plan change itself will be charged at, except for the user's current plan, which is shown at their current price
  const priceVersion =
    (
      await Modules.promises.hooks.fire('getPriceVersionForUser', user._id)
    )?.[0] ?? DEFAULT_PRICE_VERSION
  const plansData =
    await SubscriptionViewModelBuilder.buildPlansListForSubscriptionDash(
      personalSubscription?.plan,
      isInTrial,
      {
        currency: personalSubscription?.payment?.currency,
        priceVersion,
        subscriptionPlanCode: personalSubscription?.planCode,
        subscriptionPlanPrice: personalSubscription?.payment?.planPrice,
      }
    )

  // Keep in step with the same condition on the annual switch page, which
  // reads the provider record directly rather than this view model.
  const payment = personalSubscription?.payment

  const annualSwitchOffer =
    // Some legacy group subscriptions carry a personal plan code
    !personalSubscription?.groupPlan &&
    !personalSubscription?.pendingPlan &&
    !personalSubscription?.addOns?.length &&
    !payment?.addOns?.length &&
    payment?.state === 'active' &&
    // Recurly keeps a subscription 'active' while it is in dunning, so past due
    // invoices have to be excluded separately from the state check
    !payment?.hasPastDueInvoice &&
    // A pending pause also leaves the state 'active'
    !payment?.remainingPauseCycles &&
    !isInTrial
      ? getAnnualSwitchOffer(
          plansData.plans,
          personalSubscription?.planCode,
          payment?.planPrice
        )
      : undefined

  const host = req.headers.host
  const domain = host?.split('.')[0]

  AnalyticsManager.recordEventForSession(
    req.session,
    'subscription-page-view',
    {
      plan_code: personalSubscription?.planCode,
      billing_cycle: PlansLocator.getPlanCadence(personalSubscription),
      is_trial: isInTrial,
      currency: personalSubscription?.payment?.currency,
      domain,
    }
  )

  const groupPlansDataForDash = formatGroupPlansDataForDash()

  // display the Group settings button only to admins of group subscriptions with either/or the Managed Users or Group SSO feature available
  let groupSettingsEnabledFor
  try {
    const managedGroups = await async.filter(
      managedGroupSubscriptions || [],
      /** @param {any} subscription */
      async subscription => {
        const managedUsersResults = await Modules.promises.hooks.fire(
          'hasManagedUsersFeature',
          subscription
        )
        const groupSSOResults = await Modules.promises.hooks.fire(
          'hasGroupSSOFeature',
          subscription
        )
        const isGroupAdmin =
          (subscription.admin_id._id || subscription.admin_id).toString() ===
          user._id.toString()
        return (
          (managedUsersResults?.[0] === true ||
            groupSSOResults?.[0] === true) &&
          isGroupAdmin
        )
      }
    )
    groupSettingsEnabledFor = managedGroups.map(
      (/** @type {any} */ subscription) => subscription._id.toString()
    )
  } catch (error) {
    logger.error(
      { err: error },
      'Failed to list groups with group settings enabled'
    )
  }

  let groupSettingsAdvertisedFor
  try {
    const managedGroups = await async.filter(
      managedGroupSubscriptions || [],
      async (/** @type {any} */ subscription) => {
        const managedUsersResults = await Modules.promises.hooks.fire(
          'hasManagedUsersFeatureOnNonProfessionalPlan',
          subscription
        )
        const groupSSOResults = await Modules.promises.hooks.fire(
          'hasGroupSSOFeatureOnNonProfessionalPlan',
          subscription
        )
        const isGroupAdmin =
          (subscription.admin_id._id || subscription.admin_id).toString() ===
          user._id.toString()
        const plan = PlansLocator.findLocalPlanInSettings(subscription.planCode)
        return (
          (managedUsersResults?.[0] === true ||
            groupSSOResults?.[0] === true) &&
          isGroupAdmin &&
          plan?.canUseFlexibleLicensing
        )
      }
    )
    groupSettingsAdvertisedFor = managedGroups.map(
      (/** @type {any} */ subscription) => subscription._id.toString()
    )
  } catch (error) {
    logger.error(
      { err: error },
      'Failed to list groups with group settings enabled for advertising'
    )
  }
  const {
    isPremium: hasAiAssistViaWritefull,
    premiumSource: aiAssistViaWritefullSource,
  } = await UserGetter.promises.getWritefullData(user._id)

  let lapsedManagedGroupSubscription = null
  if (req.managedBy) {
     
    const enrolledSubscription = await Subscription.findById(
      req.managedBy
    ).exec()
    if (enrolledSubscription?.lifecycle?.state === 'lapsed') {
      const enrolledAdminId =
        enrolledSubscription.admin_id?._id || enrolledSubscription.admin_id
      lapsedManagedGroupSubscription = {
        groupId: enrolledSubscription._id,
        groupName: enrolledSubscription.teamName || null,
        isAdmin: enrolledAdminId?.toString() === user._id.toString(),
        scheduledForSoftDeletionAt:
          enrolledSubscription.lifecycle.scheduledForSoftDeletionAt?.toISOString() ||
          null,
      }
    }
  }

  const data = {
    title: 'your_subscriptions',
    plans: plansData?.plans,
    planCodesChangingAtTermEnd: plansData?.planCodesChangingAtTermEnd,
    user,
    hasSubscription,
    redirectedPaymentErrorCode,
    personalSubscription,
    userCanExtendTrial,
    memberGroupSubscriptions,
    managedGroupSubscriptions,
    managedInstitutions,
    managedPublishers,
    annualSwitchOffer,
    currentInstitutionsWithLicence,
    canUseFlexibleLicensing:
      personalSubscription?.plan?.canUseFlexibleLicensing,
    groupPlans: groupPlansDataForDash,
    groupSettingsAdvertisedFor,
    groupSettingsEnabledFor,
    isManagedAccount: !!req.managedBy,
    isManagedGroupAdmin: !!req.isManagedGroupAdmin,
    userRestrictions: Array.from(req.userRestrictions || []),
    hasAiAssistViaWritefull,
    aiAssistViaWritefullSource,
    lapsedManagedGroupSubscription,
  }
  res.render('subscriptions/dashboard-react', data)
}

const successfulSubscriptionSchema = z.object({
  query: z.object({
    // only ever sent as the literal 'true', or omitted entirely -- see
    // callers in modules/subscriptions/.../root.tsx.
    upgrade: z.stringbool().optional(),
    // set by PaymentController.completeStripeSubscription when an
    // asynchronous payment method (e.g. UPI) is still processing
    pendingPayment: z.stringbool().optional(),
    // forwarded alongside pendingPayment so the page can poll for the outcome
    serviceId: z.string().optional(),
    payment_intent: z.string().optional(),
    setupIntentId: z.string().optional(),
    planCode: z.string().optional(),
    currency: z.string().optional(),
    countryCode: z.string().optional(),
    itm_campaign: z.string().optional(),
    itm_content: z.string().optional(),
    itm_referrer: z.string().optional(),
  }),
})
// Rollout-temporary fallback (pre-refinement schema from main); delete
// when this route's REQ_VALIDATION_MODE instrumentation is removed.
// `query.upgrade` is compared against the literal boolean `true` below, so
// a raw passthrough still needs to produce a real boolean.
const successfulSubscriptionFallbackSchema = z.object({
  query: z.object({
    upgrade: z
      .unknown()
      .optional()
      .transform(v => v === 'true' || v === true),
    pendingPayment: z
      .unknown()
      .optional()
      .transform(v => v === 'true' || v === true),
    serviceId: z.string().optional(),
    payment_intent: z.string().optional(),
    setupIntentId: z.string().optional(),
    planCode: z.string().optional(),
    currency: z.string().optional(),
    countryCode: z.string().optional(),
    itm_campaign: z.string().optional(),
    itm_content: z.string().optional(),
    itm_referrer: z.string().optional(),
  }),
})

/**
 * @param {Request} req
 * @param {Response} res
 */
async function successfulSubscription(req, res) {
  const { query } = parseReq(req, successfulSubscriptionSchema, {
    logOnly: true,
    fallbackSchema: successfulSubscriptionFallbackSchema,
  })
  const user = SessionManager.getSessionUser(req.session)
  if (!user) {
    throw new Error('User is not logged in')
  }
  const { personalSubscription } =
    await SubscriptionViewModelBuilder.promises.buildUsersSubscriptionViewModel(
      user,
      req.i18n.language
    )

  const postCheckoutRedirect = req.session?.postCheckoutRedirect
  const isUpgrade = query.upgrade === true

  // An asynchronous payment (e.g. UPI) is only synced to Mongo once the
  // webhook confirms it, so show a "payment processing" state instead of
  // bouncing the user to the plans page as if they had no subscription.
  const isPaymentPending =
    !personalSubscription && query.pendingPayment === true

  if (!personalSubscription && !isPaymentPending) {
    res.redirect('/user/subscription/plans')
  } else {
    const userInDb = await User.findById(user._id, {
      _id: 1,
      features: 1,
    })

    if (!userInDb) {
      throw new Error('User not found')
    }

    const pendingPaymentParams = isPaymentPending
      ? {
          serviceId: query.serviceId,
          payment_intent: query.payment_intent,
          setupIntentId: query.setupIntentId,
          planCode: query.planCode,
          currency: query.currency,
          countryCode: query.countryCode,
          itm_campaign: query.itm_campaign,
          itm_content: query.itm_content,
          itm_referrer: query.itm_referrer,
        }
      : undefined

    res.render('subscriptions/successful-subscription-react', {
      title: 'thank_you',
      personalSubscription,
      postCheckoutRedirect,
      isUpgrade,
      isPaymentPending,
      pendingPaymentParams,
      user: {
        _id: user._id,
        features: userInDb.features,
      },
    })
  }
}

const pauseSubscriptionSchema = z.object({
  params: z.strictObject({
    pauseCycles: z.coerce.number().int().max(12),
  }),
})

/**
 * @param {Request} req
 * @param {Response} res
 * @param {NextFunction} next
 */
async function pauseSubscription(req, res, next) {
  const user = SessionManager.getSessionUser(req.session)
  const { variant } = await SplitTestHandler.promises.getAssignment(
    req,
    res,
    'pause-subscription'
  )
  if (variant !== 'enabled') {
    return HttpErrorHandler.forbidden(req, res)
  }
  const { params } = parseReq(req, pauseSubscriptionSchema)
  const pauseCycles = params.pauseCycles
  if (pauseCycles < 0) {
    return HttpErrorHandler.badRequest(
      req,
      res,
      `'pauseCycles' should be a number of billing cycles to pause for, or 0 to cancel a pending pause`
    )
  }
  logger.debug(
    { userId: user._id },
    `pausing subscription for ${pauseCycles} billing cycles`
  )
  try {
    await SubscriptionHandler.promises.pauseSubscription(user, pauseCycles)

    const { subscription } =
      await LimitationsManager.promises.userHasSubscription(user)

    AnalyticsManager.recordEventForSession(
      req.session,
      'subscription-pause-scheduled',
      {
        pause_length: pauseCycles,
        plan_code: subscription?.planCode,
        subscriptionId:
          SubscriptionHelper.getPaymentProviderSubscriptionId(subscription),
      }
    )

    return res.sendStatus(200)
  } catch (err) {
    if (err instanceof Error) {
      OError.tag(err, 'something went wrong pausing subscription', {
        user_id: user._id,
      })
    }
    return next(err)
  }
}

/**
 * @param {Request} req
 * @param {Response} res
 * @param {NextFunction} next
 */
async function resumeSubscription(req, res, next) {
  const user = SessionManager.getSessionUser(req.session)
  logger.debug({ userId: user._id }, `resuming subscription`)
  try {
    await SubscriptionHandler.promises.resumeSubscription(user)
    return res.sendStatus(200)
  } catch (err) {
    if (err instanceof SubscriptionNotFoundError) {
      return res.sendStatus(404)
    }
    if (err instanceof Errors.InactiveError) {
      return res.sendStatus(422)
    }
    if (err instanceof Error) {
      OError.tag(err, 'something went wrong resuming subscription', {
        user_id: user._id,
      })
    }
    return next(err)
  }
}

/**
 * @param {Request} req
 * @param {Response} res
 * @param {NextFunction} next
 */
async function cancelSubscription(req, res, next) {
  const user = SessionManager.getSessionUser(req.session)
  logger.debug({ userId: user._id }, 'canceling subscription')
  try {
    await SubscriptionHandler.promises.cancelSubscription(user)
    return res.sendStatus(200)
  } catch (err) {
    OError.tag(err, 'something went wrong canceling subscription', {
      user_id: user._id,
    })
    return next(err)
  }
}

/**
 * @param {Request} req
 * @param {Response} res
 */
async function canceledSubscription(req, res) {
  return res.render('subscriptions/canceled-subscription-react', {
    title: 'subscription_canceled',
    user: sanitizeSessionUserForFrontEnd(
      SessionManager.getSessionUser(req.session)
    ),
  })
}

const annualSwitchPageSchema = z.object({
  query: z.object({
    // Added by _addErrorCodeParamToPath when an offsite payment (Paypal, or a
    // 3DS challenge the issuer cannot complete inline) returns here having
    // failed. Passed to the page to show a notification, not consumed as a
    // real error-code enum by this handler.
    errorCode: z.string().optional(),
  }),
})

/**
 * The confirmation step for switching a monthly subscription to annual.
 *
 * The guard below runs before the split test is assigned and before the
 * preview and payment method are fetched, so none of those is spent on a
 * subscriber we cannot serve.
 *
 * @param {Request} req
 * @param {Response} res
 */
async function annualSwitchPage(req, res) {
  const { query } = parseReq(req, annualSwitchPageSchema, { logOnly: true })
  const user = SessionManager.getSessionUser(req.session)

  // Only what this page needs, rather than the whole dashboard view model
  const [subscription, priceVersionResults] = await Promise.all([
    SubscriptionLocator.promises.getUsersSubscription(user),
    Modules.promises.hooks.fire('getPriceVersionForUser', user._id),
  ])
  const { subscription: providerSubscription, account } =
    (
      await Modules.promises.hooks.fire('getPaymentFromRecord', subscription)
    )?.[0] ?? {}
  const plan = PlansLocator.findLocalPlanInSettings(subscription?.planCode)
  const isInTrial = SubscriptionHelper.isInTrial(
    providerSubscription?.trialPeriodEnd
  )
  const currency = providerSubscription?.currency

  // Quote the annual plan at the price version the switch will be charged at,
  // matching the change plan modal and the promo box. Resolved before the
  // guard because it is settings lookups over cached prices, no I/O.
  const priceVersion = priceVersionResults?.[0] ?? DEFAULT_PRICE_VERSION
  const plans = (
    await SubscriptionViewModelBuilder.buildPlansListForSubscriptionDash(
      plan,
      isInTrial,
      {
        currency,
        priceVersion,
        subscriptionPlanCode: subscription?.planCode,
      }
    )
  )?.plans
  // Resolved as the prompt this page is reached from does, so the two agree on
  // who qualifies and on what the saving is
  const annualSwitchOffer = getAnnualSwitchOffer(
    plans,
    subscription?.planCode,
    providerSubscription?.planPrice
  )

  // Keep in step with the same condition on the subscription dashboard, which
  // reads these off the view model it builds rather than the record.
  const isEligible =
    annualSwitchOffer &&
    // Some legacy group subscriptions carry a personal plan code
    !subscription.groupPlan &&
    !subscription.addOns?.length &&
    providerSubscription != null &&
    providerSubscription.state === 'active' &&
    !providerSubscription.addOns?.length &&
    // The provider's pending change; the dashboard reads the same fact off the
    // view model, where the builder has renamed it `pendingPlan`
    !providerSubscription.pendingChange &&
    // A pending pause also leaves the state 'active'
    !providerSubscription.remainingPauseCycles &&
    // Recurly keeps a subscription 'active' while it is in dunning, so past due
    // invoices are excluded separately. No account fails closed: read as
    // nothing being past due, it would widen who is offered the switch.
    account != null &&
    !account.hasPastDueInvoice &&
    !isInTrial

  // `plan` is implied by the offer -- every code the map pairs is a real
  // plan -- but the type checker cannot read that out of the boolean
  if (!isEligible || plan == null) {
    return res.redirect('/user/subscription')
  }

  let subscriptionChange
  try {
    subscriptionChange =
      await SubscriptionHandler.promises.previewSubscriptionChange(
        user._id,
        annualSwitchOffer.planCode
      )
  } catch (err) {
    // Duck-typed rather than an instanceof, because the error comes from the
    // SaaS-only subscriptions module, which core cannot import
    if (
      err instanceof Error &&
      err.constructor.name === 'PaymentServiceResourceNotFoundError'
    ) {
      return res.redirect('/user/subscription')
    }
    throw err
  }
  const changePreview = SubscriptionChangePreviewBuilder.makeChangePreview(
    {
      type: 'premium-subscription',
      plan: {
        code: annualSwitchOffer.planCode,
        name: annualSwitchOffer.planName,
      },
    },
    subscriptionChange
  )

  // Shared with the confirm click fired by the client, and lines up with the
  // `subscription-page-view` event recorded for the dashboard
  const eventSegmentation = {
    plan_code: subscription.planCode,
    billing_cycle: PlansLocator.getPlanCadence({ plan }),
    is_trial: isInTrial,
    currency,
  }
  // Arrivals at the page, not renders of it: the offsite return comes back here
  // with an error code, and whoever it belongs to was counted on their way in.
  // Keeps this the denominator for the confirm click fired by the client.
  if (!query.errorCode) {
    AnalyticsManager.recordEventForSession(
      req.session,
      'subscription-page-annual-switch-view',
      eventSegmentation
    )
  }

  return res.render('subscriptions/annual-switch', {
    title: 'switch_to_annual',
    changePreview,
    annualSwitchOffer,
    chargeLines: getImmediateChargeLines(
      changePreview.immediateCharge,
      annualSwitchOffer.planName,
      // The credit is for the unused remainder of the plan being left
      req.i18n.translate('pro_rata_refund_x', {
        planName: plan.name,
      })
    ),
    redirectedPaymentErrorCode: query.errorCode,
    eventSegmentation,
  })
}

/**
 * @param {Request} req
 * @param {Response} res
 * @param {NextFunction} next
 */
function cancelV1Subscription(req, res, next) {
  const userId = SessionManager.getLoggedInUserId(req.session)
  logger.debug({ userId }, 'canceling v1 subscription')
  V1SubscriptionManager.cancelV1Subscription(
    userId,
    /** @param {any} err */ function (err) {
      if (err) {
        OError.tag(err, 'something went wrong canceling v1 subscription', {
          userId,
        })
        return next(err)
      }
      res.redirect('/user/subscription')
    }
  )
}

const previewAddonPurchaseSchema = z.object({
  params: z.strictObject({
    addOnCode: z.string(),
  }),
})

/**
 * @param {Request} req
 * @param {Response} res
 */
async function previewAddonPurchase(req, res) {
  const { params } = parseReq(req, previewAddonPurchaseSchema, {
    logOnly: true,
  })
  const addOnCode = params.addOnCode

  if (addOnCode !== AI_ADD_ON_CODE) {
    return HttpErrorHandler.notFound(req, res, `Unknown add-on: ${addOnCode}`)
  }

  return res.redirect(
    '/user/subscription?redirect-reason=ai-assist-unavailable'
  )
}

/**
 * @param {Request} req
 * @param {Response} res
 */
async function purchaseAddon(req, res) {
  return res.sendStatus(404)
}

const removeAddonSchema = z.object({
  params: z.strictObject({
    addOnCode: z.string(),
  }),
})

/**
 * @param {Request} req
 * @param {Response} res
 * @param {NextFunction} next
 */
async function removeAddon(req, res, next) {
  const user = SessionManager.getSessionUser(req.session)
  const { params } = parseReq(req, removeAddonSchema)
  const addOnCode = params.addOnCode

  if (addOnCode !== AI_ADD_ON_CODE) {
    return res.sendStatus(404)
  }

  logger.debug({ userId: user._id, addOnCode }, 'removing add-ons')

  try {
    await SubscriptionHandler.promises.removeAddon(user, addOnCode)
    res.sendStatus(200)
  } catch (err) {
    if (err instanceof AddOnNotPresentError) {
      HttpErrorHandler.badRequest(
        req,
        res,
        'Your subscription does not contain the requested add-on',
        { addon: addOnCode }
      )
    } else if (err instanceof MultiplePendingChangesError) {
      logger.warn(
        { userId: user._id, err, addOnCode },
        'Cannot remove add-on: multiple pending changes'
      )
      return res.status(422).json({
        code: 'multiple_pending_changes',
        message:
          'Cannot remove add-on while there are multiple pending subscription changes. Please contact support.',
      })
    } else {
      if (err instanceof Error) {
        OError.tag(err, 'something went wrong removing add-ons', {
          user_id: user._id,
          addOnCode,
        })
      }
      return next(err)
    }
  }
}

const reactivateAddonSchema = z.object({
  params: z.strictObject({
    addOnCode: z.string(),
  }),
})

/**
 * Reactivate an add-on pending cancellation
 *
 * This "cancels" the cancellation.
 * @param {Request} req
 * @param {Response} res
 */
async function reactivateAddon(req, res) {
  const user = SessionManager.getSessionUser(req.session)
  const { params } = parseReq(req, reactivateAddonSchema)
  const addOnCode = params.addOnCode

  if (addOnCode !== AI_ADD_ON_CODE) {
    return res.sendStatus(404)
  }

  try {
    await SubscriptionHandler.promises.reactivateAddon(user._id, addOnCode)
    res.sendStatus(200)
  } catch (err) {
    if (err instanceof AddOnNotPresentError) {
      HttpErrorHandler.badRequest(
        req,
        res,
        'The requested add-on is not pending cancellation',
        { addon: addOnCode }
      )
    } else {
      throw err
    }
  }
}

const previewSubscriptionSchema = z.object({
  query: z.object({
    planCode: z.string().optional(),
    // rendered verbatim into the preview page; not consumed as a real
    // error-code enum by this handler.
    errorCode: z.string().optional(),
  }),
})

/**
 * @param {Request} req
 * @param {Response} res
 */
async function previewSubscription(req, res) {
  const { query } = parseReq(req, previewSubscriptionSchema, {
    logOnly: true,
  })
  const planCode = query.planCode
  if (!planCode) {
    return HttpErrorHandler.notFound(req, res, 'Missing plan code')
  }
  const plan = PlansLocator.findLocalPlanInSettings(planCode)
  if (!plan) {
    return HttpErrorHandler.notFound(req, res, `Unknown plan: ${planCode}`)
  }
  const user = SessionManager.getSessionUser(req.session)
  const userId = user?._id

  let trialDisabledReason
  if (planCode.includes('_free_trial')) {
    const trialEligibility = (
      await Modules.promises.hooks.fire('userCanStartTrial', user)
    )?.[0]
    if (!trialEligibility.canStartTrial) {
      trialDisabledReason = trialEligibility.disabledReason
    }
  }

  let subscriptionChange
  try {
    subscriptionChange =
      await SubscriptionHandler.promises.previewSubscriptionChange(
        userId,
        planCode
      )
  } catch (err) {
    if (
      err instanceof Error &&
      err.constructor.name === 'PaymentServiceResourceNotFoundError'
    ) {
      return res.redirect('/user/subscription/plans')
    }
    throw err
  }
  const changePreview = SubscriptionChangePreviewBuilder.makeChangePreview(
    {
      type: 'premium-subscription',
      plan: { code: plan.planCode, name: plan.name },
    },
    subscriptionChange
  )

  if (!query.errorCode) {
    AnalyticsManager.recordEventForSession(
      req.session,
      'subscription-preview-page-view',
      {
        currentPlan: changePreview.currentPlan.code,
        newPlan: plan.planCode,
        currency: changePreview.currency,
      }
    )
  }

  res.render('subscriptions/preview-change', {
    changePreview,
    redirectedPaymentErrorCode: query.errorCode,
    trialDisabledReason,
  })
}

/**
 * @param {Request} req
 * @param {Response} res
 * @param {NextFunction} next
 */
function cancelPendingSubscriptionChange(req, res, next) {
  const user = SessionManager.getSessionUser(req.session)
  logger.debug({ userId: user._id }, 'canceling pending subscription change')
  SubscriptionHandler.cancelPendingSubscriptionChange(
    user,
    /** @param {any} err */ function (err) {
      if (err) {
        OError.tag(
          err,
          'something went wrong canceling pending subscription change',
          {
            user_id: user._id,
          }
        )
        return next(err)
      }
      res.redirect('/user/subscription')
    }
  )
}

/**
 * @param {Request} req
 * @param {Response} res
 * @param {NextFunction} next
 */
async function updateAccountEmailAddress(req, res, next) {
  const user = SessionManager.getSessionUser(req.session)
  try {
    await Modules.promises.hooks.fire(
      'updateAccountEmailAddress',
      user._id,
      user.email
    )
    return res.sendStatus(200)
  } catch (error) {
    return next(error)
  }
}

/**
 * @param {Request} req
 * @param {Response} res
 */
async function getPendingBillingAddress(req, res) {
  const user = SessionManager.getSessionUser(req.session)
  const address = await RecurlyAddressPendingNotifications.getPendingAddress(
    user._id
  )
  if (address == null) {
    return HttpErrorHandler.notFound(req, res)
  }
  res.json({ address })
}

const updatePendingBillingAddressSchema = z.object({
  body: z.object({
    postalCode: z.string().max(20),
    // Recurly silently truncates these at 60
    street1: z.string().trim().min(1).max(60),
    street2: z.string().max(60).optional(),
    city: z.string().trim().min(1).max(60),
    region: z.string().length(2),
  }),
})

/**
 * @param {Request} req
 * @param {Response} res
 */
async function updatePendingBillingAddress(req, res) {
  const user = SessionManager.getSessionUser(req.session)
  const { body } = parseReq(req, updatePendingBillingAddressSchema)
  try {
    await RecurlyAddressPendingNotifications.updatePendingAddress(
      user._id,
      body
    )
  } catch (error) {
    if (error instanceof InvalidPostalCodeError) {
      return HttpErrorHandler.unprocessableEntity(
        req,
        res,
        'invalid_postal_code'
      )
    }
    if (error instanceof InvalidRegionError) {
      return HttpErrorHandler.unprocessableEntity(req, res, 'invalid_region')
    }
    if (error instanceof AddressNotPendingError) {
      return HttpErrorHandler.conflict(req, res, 'address_not_pending')
    }
    throw error
  }
  res.sendStatus(200)
}

/**
 * @param {Request} req
 * @param {Response} res
 * @param {NextFunction} next
 */
function reactivateSubscription(req, res, next) {
  const user = SessionManager.getSessionUser(req.session)
  logger.debug({ userId: user._id }, 'reactivating subscription')
  try {
    if (req.isManagedGroupAdmin) {
      // allow admins to reactivate subscriptions
    } else {
      // otherwise require the user to have the reactivate-subscription permission
      req.assertPermission('reactivate-subscription')
    }
  } catch (error) {
    return next(error)
  }
  SubscriptionHandler.reactivateSubscription(user, function (err) {
    if (err) {
      if (err instanceof AddressPendingReactivationError) {
        return res.status(422).json({
          code: 'address_pending',
          message:
            'Please add a valid billing address to your account before reactivating your subscription.',
        })
      }
      if (err instanceof PaymentMethodPendingReactivationError) {
        return res.status(422).json({
          code: 'payment_method_pending',
          message:
            'Please add a payment method to your account before reactivating your subscription.',
        })
      }
      OError.tag(err, 'something went wrong reactivating subscription', {
        user_id: user._id,
      })
      return next(err)
    }
    res.redirect('/user/subscription')
  })
}

// Recurly's webhook body is `{ <event_name>: { ...event-specific fields } }`
// -- the event name is one of an open-ended set defined by Recurly (this
// handler only actively branches on a known subset; anything else falls
// through to the generic 200 response below), and the payload shape varies
// per event type. This is a genuinely open map, not a shape we can name
// field-by-field.
const recurlyCallbackSchema = z.object({
  body: z.record(z.string(), z.unknown()),
})

/**
 * @param {Request} req
 * @param {Response} res
 * @param {NextFunction} next
 */
function recurlyCallback(req, res, next) {
  const { body } = parseReq(req, recurlyCallbackSchema, { logOnly: true })
  logger.debug({ data: body }, 'received recurly callback')
  const event = Object.keys(body)[0]
  /** @type {any} the shape varies per Recurly event type -- see the schema comment above */
  const eventData = body[event]

  RecurlyEventHandler.sendRecurlyAnalyticsEvent(event, eventData).catch(error =>
    logger.error(
      { err: error },
      'Failed to process analytics event on Recurly webhook'
    )
  )

  if (
    [
      'new_subscription_notification',
      'updated_subscription_notification',
      'expired_subscription_notification',
      'subscription_paused_notification',
      'subscription_resumed_notification',
    ].includes(event)
  ) {
    const recurlySubscription = eventData.subscription
    SubscriptionHandler.syncSubscription(
      recurlySubscription,
      { ip: req.ip },
      function (err) {
        if (err) {
          return next(err)
        }
        res.sendStatus(200)
      }
    )
  } else if (event === 'billing_info_updated_notification') {
    const recurlyAccountCode = eventData.account.account_code
    // The account code is the user id. Fire and forget: a billing update made
    // on the Recurly hosted page may have completed the address.
    void RecurlyAddressPendingNotifications.healSafely(recurlyAccountCode)
    SubscriptionHandler.attemptPaypalInvoiceCollection(
      recurlyAccountCode,
      function (err) {
        if (err) {
          return next(err)
        }
        res.sendStatus(200)
      }
    )
  } else {
    res.sendStatus(200)
  }
}

/**
 * @param {Request} req
 * @param {Response} res
 */
async function extendTrial(req, res) {
  const user = SessionManager.getSessionUser(req.session)
  const { subscription } =
    await LimitationsManager.promises.userHasSubscription(user)

  const allowed = (
    await Modules.promises.hooks.fire('userCanExtendTrial', req, res, user)
  )?.[0]
  if (!allowed) {
    logger.warn({ userId: user._id }, 'user can not extend trial')
    return res.sendStatus(403)
  }

  try {
    await SubscriptionHandler.promises.extendTrial(subscription, 14)
    AnalyticsManager.recordEventForSession(
      req.session,
      'subscription-trial-extended'
    )
  } catch (error) {
    // cleanup-bundle (TODO-6b3c1178): don't swallow the cause silently
    logger.warn({ err: error }, 'failed to extend trial')
    return res.sendStatus(500)
  }
  res.sendStatus(200)
}

/**
 * @param {Request} req
 * @param {Response} res
 * @param {NextFunction} next
 */
function recurlyNotificationParser(req, res, next) {
  let xml = ''
  req.on('data', /** @param {any} chunk */ chunk => (xml += chunk))
  req.on('end', () =>
    RecurlyWrapper._parseXml(
      xml,
      /**
       * @param {any} error
       * @param {any} body
       */
      function (error, body) {
        if (error) {
          return next(error)
        }
        req.body = body
        next()
      }
    )
  )
}

const refreshUserFeaturesSchema = z.object({
  params: z.strictObject({
    user_id: zz.objectId(),
  }),
})

/**
 * @param {Request} req
 * @param {Response} res
 */
async function refreshUserFeatures(req, res) {
  const { params } = parseReq(req, refreshUserFeaturesSchema, {
    logOnly: true,
  })
  const { user_id: userId } = params
  await FeaturesUpdater.promises.refreshFeatures(userId, 'acceptance-test')
  res.sendStatus(200)
}

// This is invoked as a shared helper from several different routes'
// handlers (PlansController, InterstitialPaymentController,
// PaymentController), not mounted as a route itself -- like middleware, it
// validates only the fields it reads, non-strictly, so it doesn't reject
// fields that belong to whichever route's own schema actually owns the
// request.
const getRecommendedCurrencySchema = z.object({
  query: z.object({
    // only trusted for site admins (checked below); an override for
    // testing/support purposes.
    ip: z.ipv4().optional(),
    currency: z.string().optional(),
  }),
})

/**
 * @param {Request} req
 * @param {Response} res
 * @returns {Promise<{currency: CurrencyCode, recommendedCurrency: CurrencyCode, countryCode: string|undefined}>}
 */
async function getRecommendedCurrency(req, res) {
  const { query } = parseReq(req, getRecommendedCurrencySchema, {
    logOnly: true,
  })
  const userId = SessionManager.getLoggedInUserId(req.session)
  let ip = req.ip
  if (
    query?.ip &&
    (await AuthorizationManager.promises.isUserSiteAdmin(userId))
  ) {
    ip = query.ip
  }
  const currencyLookup = await GeoIpLookup.promises.getCurrencyCode(ip)
  const countryCode = currencyLookup.countryCode
  const recommendedCurrency = currencyLookup.currencyCode

  let currency = null
  const queryCurrency = query.currency?.toUpperCase()
  if (queryCurrency && GeoIpLookup.isValidCurrencyParam(queryCurrency)) {
    currency = queryCurrency
  } else if (recommendedCurrency) {
    currency = recommendedCurrency
  }

  return {
    // `currency` can genuinely be null (no query override and no
    // GeoIP-recommended currency); the return type below is looser than
    // the cast.
    currency: /** @type {any} */ (currency),
    recommendedCurrency,
    countryCode,
  }
}

// Shared helper, same caveat as getRecommendedCurrency above.
const getLatamCountryBannerDetailsSchema = z.object({
  query: z.object({
    ip: z.ipv4().optional(),
  }),
})

/**
 * @param {Request} req
 * @param {Response} res
 */
async function getLatamCountryBannerDetails(req, res) {
  const { query } = parseReq(req, getLatamCountryBannerDetailsSchema, {
    logOnly: true,
  })
  const userId = SessionManager.getLoggedInUserId(req.session)
  let ip = req.ip
  if (
    query?.ip &&
    (await AuthorizationManager.promises.isUserSiteAdmin(userId))
  ) {
    ip = query.ip
  }
  const currencyLookup = await GeoIpLookup.promises.getCurrencyCode(ip)
  const countryCode = currencyLookup.countryCode
  const latamCountryBannerDetails = {}

  switch (countryCode) {
    case `MX`:
      latamCountryBannerDetails.latamCountryFlag = '🇲🇽'
      latamCountryBannerDetails.country = 'Mexico'
      latamCountryBannerDetails.discount = '25%'
      latamCountryBannerDetails.currency = 'Mexican Pesos'
      break
    case `CO`:
      latamCountryBannerDetails.latamCountryFlag = '🇨🇴'
      latamCountryBannerDetails.country = 'Colombia'
      latamCountryBannerDetails.discount = '60%'
      latamCountryBannerDetails.currency = 'Colombian Pesos'
      break
    case `CL`:
      latamCountryBannerDetails.latamCountryFlag = '🇨🇱'
      latamCountryBannerDetails.country = 'Chile'
      latamCountryBannerDetails.discount = '30%'
      latamCountryBannerDetails.currency = 'Chilean Pesos'
      break
    case `PE`:
      latamCountryBannerDetails.latamCountryFlag = '🇵🇪'
      latamCountryBannerDetails.country = 'Peru'
      latamCountryBannerDetails.currency = 'Peruvian Soles'
      latamCountryBannerDetails.discount = '40%'
      break
  }

  return latamCountryBannerDetails
}

export default {
  userSubscriptionPage: expressify(userSubscriptionPage),
  successfulSubscription: expressify(successfulSubscription),
  cancelSubscription,
  pauseSubscription,
  resumeSubscription,
  canceledSubscription: expressify(canceledSubscription),
  annualSwitchPage: expressify(annualSwitchPage),
  cancelV1Subscription,
  previewSubscription: expressify(previewSubscription),
  cancelPendingSubscriptionChange,
  updateAccountEmailAddress: expressify(updateAccountEmailAddress),
  getPendingBillingAddress: expressify(getPendingBillingAddress),
  updatePendingBillingAddress: expressify(updatePendingBillingAddress),
  reactivateSubscription,
  recurlyCallback,
  extendTrial: expressify(extendTrial),
  recurlyNotificationParser,
  refreshUserFeatures: expressify(refreshUserFeatures),
  previewAddonPurchase: expressify(previewAddonPurchase),
  purchaseAddon,
  removeAddon,
  reactivateAddon,
  getRecommendedCurrency,
  getLatamCountryBannerDetails,
  checkSubscriptionPauseStatus,
}
