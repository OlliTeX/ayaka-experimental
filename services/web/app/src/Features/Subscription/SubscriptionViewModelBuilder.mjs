// ts-check
import Settings from '@overleaf/settings'

import PlansLocator from './PlansLocator.mjs'
import { getLocalizedPlanPricing, roundedTwelfth } from './PriceVersions.mjs'
import { isStandaloneAiAddOnPlanCode } from './AiHelper.mjs'
import PaymentProviderEntities from './PaymentProviderEntities.mjs'
import SubscriptionLocator from './SubscriptionLocator.mjs'
import InstitutionsGetter from '../Institutions/InstitutionsGetter.mjs'
import InstitutionsManager from '../Institutions/InstitutionsManager.mjs'
import PublishersGetter from '../Publishers/PublishersGetter.mjs'
import sanitizeHtml from 'sanitize-html'
import async from 'async'
import SubscriptionHelper from './SubscriptionHelper.mjs'
import { callbackify } from '@overleaf/promise-utils'
import { V1ConnectionError } from '../Errors/Errors.js'
import FeaturesHelper from './FeaturesHelper.mjs'
import { formatCurrency } from '../../util/currency.js'
import Modules from '../../infrastructure/Modules.mjs'
import SplitTestHandler from '../SplitTests/SplitTestHandler.mjs'

const { MEMBERS_LIMIT_ADD_ON_CODE } = PaymentProviderEntities

/**
 * @import { Subscription } from "../../../../types/project/dashboard/subscription"
 * @import { Subscription as DBSubscription } from "../../models/Subscription"
 * @import { Institution } from "../../../../types/institution"
 */

function buildHostedLink(type) {
  return `/user/subscription/payment/${type}`
}

// Downgrade from Mongoose object, so we can add custom attributes to object
function serializeMongooseObject(object) {
  return object && typeof object.toObject === 'function'
    ? object.toObject()
    : object
}

async function buildUsersSubscriptionViewModel(user, locale = 'en') {
  let {
    personalSubscription,
    memberGroupSubscriptions,
    managedGroupSubscriptions,
    currentInstitutionsWithLicence,
    managedInstitutions,
    managedPublishers,
    fetchedPaymentRecord,
    plan,
  } = await async.auto({
    personalSubscription(cb) {
      SubscriptionLocator.getUsersSubscription(user, cb)
    },
    fetchedPaymentRecord: [
      'personalSubscription',
      ({ personalSubscription }, cb) => {
        Modules.hooks.fire('getPaymentFromRecord', personalSubscription, cb)
      },
    ],
    plan: [
      'personalSubscription',
      ({ personalSubscription }, cb) => {
        if (personalSubscription == null) {
          return cb()
        }
        const plan = PlansLocator.findLocalPlanInSettings(
          personalSubscription.planCode
        )
        if (plan == null) {
          return cb(
            new Error(
              `No plan found for planCode '${personalSubscription.planCode}'`
            )
          )
        }
        cb(null, plan)
      },
    ],
    memberGroupSubscriptions(cb) {
      SubscriptionLocator.getMemberSubscriptions(user, cb)
    },
    managedGroupSubscriptions(cb) {
      SubscriptionLocator.getManagedGroupSubscriptions(
        user,
        ['groupPolicy'],
        cb
      )
    },
    currentInstitutionsWithLicence(cb) {
      InstitutionsGetter.getCurrentInstitutionsWithLicence(
        user._id,
        (error, institutions) => {
          if (error instanceof V1ConnectionError) {
            return cb(null, false)
          }
          cb(null, institutions)
        }
      )
    },
    managedInstitutions(cb) {
      InstitutionsGetter.getManagedInstitutions(user._id, cb)
    },
    managedPublishers(cb) {
      PublishersGetter.getManagedPublishers(user._id, cb)
    },
  })

  const paymentRecord = fetchedPaymentRecord && fetchedPaymentRecord[0]

  if (memberGroupSubscriptions == null) {
    memberGroupSubscriptions = []
  } else {
    memberGroupSubscriptions = memberGroupSubscriptions.map(group => {
      const userIsGroupManager = group.manager_ids?.some(
        id => id.toString() === user._id.toString()
      )

      const groupDataForView = {
        _id: group._id,
        planCode: group.planCode,
        teamName: group.teamName,
        admin_id: { email: group.admin_id.email },
        userIsGroupManager,
      }

      if (group.teamNotice) {
        groupDataForView.teamNotice = sanitizeHtml(group.teamNotice)
      }

      buildGroupSubscriptionForView(groupDataForView)

      return groupDataForView
    })
  }

  if (managedGroupSubscriptions == null) {
    managedGroupSubscriptions = []
  } else {
    managedGroupSubscriptions = managedGroupSubscriptions.map(group => {
      const userIsGroupMember = group.member_ids?.some(
        id => id.toString() === user._id.toString()
      )

      const groupPolicy = group.groupPolicy
        ? {
            userCannotUseChat: group.groupPolicy.userCannotUseChat,
            userCannotUseDropbox: group.groupPolicy.userCannotUseDropbox,
            userCannotUseAIFeatures: group.groupPolicy.userCannotUseAIFeatures,
          }
        : undefined

      const groupDataForView = {
        _id: group._id,
        planCode: group.planCode,
        groupPlan: group.groupPlan,
        teamName: group.teamName,
        admin_id: { _id: group.admin_id._id, email: group.admin_id.email },
        features: group.features,
        managedUsersEnabled: !!group.managedUsersEnabled,
        domainCaptureEnabled: !!group.domainCaptureEnabled,
        groupPolicy,
        userIsGroupMember,
      }

      buildGroupSubscriptionForView(groupDataForView)

      return groupDataForView
    })
  }

  if (managedInstitutions == null) {
    managedInstitutions = []
  }

  personalSubscription = serializeMongooseObject(personalSubscription)

  managedInstitutions = managedInstitutions.map(serializeMongooseObject)
  await Promise.all(
    managedInstitutions.map(InstitutionsManager.promises.fetchV1Data)
  )
  managedPublishers = managedPublishers.map(serializeMongooseObject)
  await Promise.all(
    managedPublishers.map(PublishersGetter.promises.fetchV1Data)
  )

  if (plan != null) {
    personalSubscription.plan = plan
  }

  function getPlanOnlyDisplayPrice(
    totalPlanPriceInCents,
    taxRate,
    addOns = []
  ) {
    // The MEMBERS_LIMIT_ADD_ON_CODE is considered as part of the new plan model
    const allAddOnsPriceInCentsExceptAdditionalLicensePrice = addOns.reduce(
      (prev, curr) => {
        return curr.code !== MEMBERS_LIMIT_ADD_ON_CODE
          ? curr.quantity * curr.unitPrice + prev
          : prev
      },
      0
    )
    const allAddOnsTotalPriceInCentsExceptAdditionalLicensePrice =
      allAddOnsPriceInCentsExceptAdditionalLicensePrice +
      allAddOnsPriceInCentsExceptAdditionalLicensePrice * taxRate

    return formatCurrency(
      totalPlanPriceInCents -
        allAddOnsTotalPriceInCentsExceptAdditionalLicensePrice,
      paymentRecord.subscription.currency,
      locale
    )
  }

  function getAddOnDisplayPricesWithoutAdditionalLicense(taxRate, addOns = []) {
    return addOns.reduce((prev, curr) => {
      if (curr.code !== MEMBERS_LIMIT_ADD_ON_CODE) {
        const priceInCents = curr.quantity * curr.unitPrice
        const totalPriceInCents = priceInCents + priceInCents * taxRate

        if (totalPriceInCents > 0) {
          prev[curr.code] = formatCurrency(
            totalPriceInCents,
            paymentRecord.subscription.currency,
            locale
          )
        }
      }

      return prev
    }, {})
  }

  if (personalSubscription && paymentRecord && paymentRecord.subscription) {
    // don't return subscription payment information
    personalSubscription.service =
      personalSubscription.paymentProvider?.service ?? 'recurly'
    delete personalSubscription.paymentProvider
    delete personalSubscription.recurly
    delete personalSubscription.recurlySubscription_id

    const tax = paymentRecord.subscription.taxAmount || 0
    // Some plans allow adding more seats than the base plan provides.
    // This is recorded as a subscription add on.
    // Note: taxAmount already includes the tax for any addon.
    let addOnPrice = 0
    let additionalLicenses = 0
    const addOns = paymentRecord.subscription.addOns || []
    const taxRate = paymentRecord.subscription.taxRate
    addOns.forEach(addOn => {
      addOnPrice += addOn.quantity * addOn.unitPrice
      if (addOn.code === plan.membersLimitAddOn) {
        additionalLicenses += addOn.quantity
      }
    })
    const totalLicenses = (plan.membersLimit || 0) + additionalLicenses
    const isInTrial = SubscriptionHelper.isInTrial(
      paymentRecord.subscription.trialPeriodEnd
    )

    let isEligibleForPause = false
    const commonPauseConditions =
      !personalSubscription.pendingPlan &&
      !personalSubscription.groupPlan &&
      !isInTrial &&
      !paymentRecord.subscription.planCode.includes('ann') &&
      !paymentRecord.subscription.addOns?.length

    if (
      paymentRecord.subscription.service === 'recurly' &&
      commonPauseConditions
    ) {
      isEligibleForPause = true
    } else if (
      paymentRecord.subscription.service.includes('stripe') &&
      commonPauseConditions
    ) {
      const stripePauseAssignment =
        await SplitTestHandler.promises.getAssignmentForUser(
          user._id,
          'stripe-pause'
        )
      isEligibleForPause = stripePauseAssignment.variant === 'enabled'
    }

    let activeCoupons = paymentRecord.coupons
    if (paymentRecord.subscription.service.includes('stripe')) {
      // TODO: consider using discount.coupon.valid after removing Recurly
      activeCoupons = activeCoupons.filter(ac => !ac.isSingleUse)
    }

    personalSubscription.payment = {
      taxRate,
      billingDetailsLink:
        paymentRecord.subscription.service === 'recurly'
          ? buildHostedLink('billing-details')
          : null,
      accountManagementLink: buildHostedLink('account-management'),
      additionalLicenses,
      addOns,
      totalLicenses,
      periodEnd: paymentRecord.subscription.periodEnd,
      currency: paymentRecord.subscription.currency,
      planPrice: paymentRecord.subscription.planPrice,
      state: paymentRecord.subscription.state,
      trialEndsAt: paymentRecord.subscription.trialPeriodEnd,
      activeCoupons,
      accountEmail: paymentRecord.account.email,
      hasPastDueInvoice: paymentRecord.account.hasPastDueInvoice,
      pausedAt: paymentRecord.subscription.pausePeriodStart,
      remainingPauseCycles: paymentRecord.subscription.remainingPauseCycles,
      isEligibleForPause,
      isEligibleForGroupPlan: !isInTrial,
      isMigratedFromRecurly:
        paymentRecord.subscription.isMigratedFromRecurly ?? false,
    }

    if (paymentRecord.subscription.pendingChange) {
      const pendingPlanCode =
        paymentRecord.subscription.pendingChange.nextPlanCode
      const pendingPlan = PlansLocator.findLocalPlanInSettings(pendingPlanCode)
      if (pendingPlan == null) {
        throw new Error(`No plan found for planCode '${pendingPlanCode}'`)
      }
      let pendingAdditionalLicenses = 0

      if (paymentRecord.subscription.pendingChange.nextAddOns) {
        const pendingAddOns =
          paymentRecord.subscription.pendingChange.nextAddOns
        pendingAddOns.forEach(addOn => {
          if (addOn.code === pendingPlan.membersLimitAddOn) {
            pendingAdditionalLicenses += addOn.quantity
          }
        })
        pendingPlan.addOns = pendingAddOns
      }

      const totalPrice = paymentRecord.subscription.planPrice + addOnPrice + tax

      personalSubscription.payment.displayPrice = formatCurrency(
        totalPrice,
        paymentRecord.subscription.currency,
        locale
      )
      personalSubscription.payment.planOnlyDisplayPrice =
        getPlanOnlyDisplayPrice(
          totalPrice,
          taxRate,
          paymentRecord.subscription.pendingChange.nextAddOns
        )
      personalSubscription.payment.addOnDisplayPricesWithoutAdditionalLicense =
        getAddOnDisplayPricesWithoutAdditionalLicense(
          taxRate,
          paymentRecord.subscription.pendingChange.nextAddOns
        )
      const pendingTotalLicenses =
        (pendingPlan.membersLimit || 0) + pendingAdditionalLicenses
      personalSubscription.payment.pendingAdditionalLicenses =
        pendingAdditionalLicenses
      personalSubscription.payment.pendingTotalLicenses = pendingTotalLicenses
      personalSubscription.pendingPlan = pendingPlan
    } else {
      const totalPrice = paymentRecord.subscription.planPrice + addOnPrice + tax
      personalSubscription.payment.displayPrice = formatCurrency(
        totalPrice,
        paymentRecord.subscription.currency,
        locale
      )
      personalSubscription.payment.planOnlyDisplayPrice =
        getPlanOnlyDisplayPrice(totalPrice, taxRate, addOns)
      personalSubscription.payment.addOnDisplayPricesWithoutAdditionalLicense =
        getAddOnDisplayPricesWithoutAdditionalLicense(taxRate, addOns)
    }
  }

  return {
    personalSubscription,
    managedGroupSubscriptions,
    memberGroupSubscriptions,
    currentInstitutionsWithLicence,
    managedInstitutions,
    managedPublishers,
  }
}

/**
 * @param {{_id: string}} user
 * @returns {Promise<{bestSubscription:Subscription,bestPaidSubscription:Subscription,individualSubscription:DBSubscription|null,memberGroupSubscriptions:DBSubscription[],managedGroupSubscriptions:DBSubscription[],currentInstitutionsWithLicence:Institution[]}>}
 */
async function getUsersSubscriptionDetails(user) {
  let [
    individualSubscription,
    memberGroupSubscriptions,
    managedGroupSubscriptions,
    currentInstitutionsWithLicence,
  ] = await Promise.all([
    SubscriptionLocator.promises.getUsersSubscription(user),
    SubscriptionLocator.promises.getMemberSubscriptions(user),
    SubscriptionLocator.promises.getManagedGroupSubscriptions(user),
    InstitutionsGetter.promises.getCurrentInstitutionsWithLicence(user._id),
  ])
  if (
    individualSubscription &&
    !individualSubscription.customAccount &&
    SubscriptionHelper.getPaymentProviderSubscriptionId(
      individualSubscription
    ) &&
    !SubscriptionHelper.getPaidSubscriptionState(individualSubscription)
  ) {
    const paymentResults = await Modules.promises.hooks.fire(
      'getPaymentFromRecordPromise',
      individualSubscription
    )
    await Modules.promises.hooks.fire(
      'syncSubscription',
      paymentResults[0]?.subscription,
      individualSubscription
    )
    individualSubscription =
      await SubscriptionLocator.promises.getUsersSubscription(user)
  }
  const commonsCandidates = _buildCommonsCandidates(
    currentInstitutionsWithLicence
  )
  const groupCandidates = _buildGroupCandidates(memberGroupSubscriptions)
  const individualCandidates = _buildIndividualCandidates(
    individualSubscription
  )

  // Candidates are ranked in this order
  const paidCandidates = groupCandidates.concat(individualCandidates)
  const allCandidates = commonsCandidates.concat(paidCandidates)

  const bestSubscription = _pickBestSubscription(allCandidates)

  // The best subscription the user is paying for (individually or through a
  // group), ignoring Commons.
  const bestPaidSubscription = _pickBestSubscription(paidCandidates)
  return {
    bestSubscription,
    bestPaidSubscription,
    individualSubscription,
    memberGroupSubscriptions,
    managedGroupSubscriptions,
    currentInstitutionsWithLicence: currentInstitutionsWithLicence ?? [],
  }
}

function _buildCommonsCandidates(currentInstitutionsWithLicence) {
  const plan = PlansLocator.findLocalPlanInSettings(
    Settings.institutionPlanCode
  )
  return (currentInstitutionsWithLicence ?? []).map(institutionMembership => ({
    type: 'commons',
    subscription: institutionMembership,
    plan,
  }))
}

function _buildGroupCandidates(memberGroupSubscriptions) {
  return (memberGroupSubscriptions ?? []).map(groupSubscription => {
    const groupDataForView = {}
    if (groupSubscription.teamName) {
      groupDataForView.teamName = groupSubscription.teamName
    }
    return {
      type: 'group',
      subscription: groupDataForView,
      plan: PlansLocator.findLocalPlanInSettings(groupSubscription.planCode),
      remainingTrialDays: _getRemainingTrialDays(groupSubscription),
    }
  })
}

function _buildIndividualCandidates(individualSubscription) {
  if (!individualSubscription || individualSubscription.groupPlan) {
    return []
  }
  if (isStandaloneAiAddOnPlanCode(individualSubscription.planCode)) {
    return [{ type: 'standalone-ai-add-on' }]
  }
  return [
    {
      type: 'individual',
      subscription: individualSubscription,
      plan: PlansLocator.findLocalPlanInSettings(
        individualSubscription.planCode
      ),
      remainingTrialDays: _getRemainingTrialDays(individualSubscription),
    },
  ]
}

/**
 * Pick the candidate with the best feature set.
 * Candidates are ranked in order.
 *
 * @returns {Subscription}
 */
function _pickBestSubscription(candidates) {
  let bestSubscription = { type: 'free' }
  for (const candidate of candidates) {
    if (candidate.type === 'standalone-ai-add-on') {
      if (bestSubscription.type === 'free') {
        bestSubscription = candidate
      }
    } else if (_isPlanEqualOrBetter(candidate.plan, bestSubscription.plan)) {
      bestSubscription = candidate
    }
  }
  return bestSubscription
}

function buildPlansList(currentPlan, isInTrial) {
  const { plans } = Settings

  const allPlans = {}
  plans.forEach(plan => {
    allPlans[plan.planCode] = plan
  })

  const result = { allPlans }

  if (currentPlan) {
    result.planCodesChangingAtTermEnd = plans
      .filter(
        plan =>
          !plan.hideFromUsers &&
          SubscriptionHelper.shouldPlanChangeAtTermEnd(
            currentPlan,
            plan,
            isInTrial
          )
      )
      .map(plan => plan.planCode)
  }

  return result
}

// Plan codes shown in the subscription dashboard "Change plan" modal,
const CHANGE_PLAN_MODAL_PLAN_CODES = [
  'student',
  'student-annual',
  'collaborator',
  'collaborator-annual',
  'professional',
  'professional-annual',
]

/**
 * The list price of a "Change plan" modal plan, in the given currency, from an
 * already-resolved pricing table for the relevant price version.
 *
 * @param {string} planCode
 * @param {string} currency
 * @param {import('../../../../types/subscription/plan').LocalizedPlanPricing} pricing
 * @returns {number|undefined} the price excluding tax
 */
function _getListPriceForPlanChange(planCode, currency, pricing) {
  const isAnnual = planCode.endsWith('-annual')
  const pricingKey = isAnnual ? planCode.replace(/-annual$/, '') : planCode
  return pricing[currency]?.[pricingKey]?.[isAnnual ? 'annual' : 'monthly']
}

function _isPlanEqualOrBetter(planA, planB) {
  return FeaturesHelper.isFeatureSetBetter(
    planA?.features || {},
    planB?.features || {}
  )
}

function _getRemainingTrialDays(subscription) {
  const now = new Date()
  const trialEndDate =
    SubscriptionHelper.getSubscriptionTrialEndsAt(subscription)
  return trialEndDate && trialEndDate > now
    ? Math.ceil(
        (trialEndDate.getTime() - now.getTime()) / (24 * 60 * 60 * 1000)
      )
    : -1
}

function buildGroupSubscriptionForView(groupSubscription) {
  // most group plans in Recurly should be in form "group_plancode_size_usage"
  const planLevelFromGroupPlanCode = groupSubscription.planCode.substr(6, 12)
  if (planLevelFromGroupPlanCode === 'professional') {
    groupSubscription.planLevelName = 'Pro'
  } else if (planLevelFromGroupPlanCode === 'collaborator') {
    groupSubscription.planLevelName = 'Standard'
  }
  // there are some group subscription entries that have the personal plancodes...
  // this fallback tries to still show the right thing in these cases:
  if (!groupSubscription.planLevelName) {
    if (groupSubscription.planCode.startsWith('professional')) {
      groupSubscription.planLevelName = 'Pro'
    } else if (groupSubscription.planCode.startsWith('collaborator')) {
      groupSubscription.planLevelName = 'Standard'
    } else {
      // if we still don't have anything, we can show the plan name (eg, v1 Pro):
      const plan = PlansLocator.findLocalPlanInSettings(
        groupSubscription.planCode
      )
      groupSubscription.planLevelName = plan
        ? plan.name
        : groupSubscription.planCode
    }
  }
}

/**
 * @param {any} currentPlan
 * @param {boolean} isInTrial
 * @param {object} options
 * @param {string} [options.currency] - the subscription's currency
 * @param {import('../../../../types/subscription/plan').StripeLookupKeyVersion} [options.priceVersion]
 * @param {string} [options.subscriptionPlanCode] - the plan code of the user's
 * current subscription
 * @param {number} [options.subscriptionPlanPrice] - the plan price the user's
 * subscription is actually charged at, which may differ from the price at
 * `priceVersion` (e.g. a subscription still on an earlier price version)
 */
async function buildPlansListForSubscriptionDash(
  currentPlan,
  isInTrial,
  { currency, priceVersion, subscriptionPlanCode, subscriptionPlanPrice }
) {
  const { allPlans, planCodesChangingAtTermEnd } = buildPlansList(
    currentPlan,
    isInTrial
  )
  const currentPlanCode = subscriptionPlanCode?.split('_')[0]
  const pricing =
    currency && priceVersion
      ? await getLocalizedPlanPricing(priceVersion)
      : undefined
  const plans = CHANGE_PLAN_MODAL_PLAN_CODES.map(code => allPlans[code])
    .filter(Boolean)
    // shallow copy: these are the shared Settings.plans objects
    .map(plan => {
      const listPrice =
        plan.planCode === currentPlanCode && subscriptionPlanPrice != null
          ? subscriptionPlanPrice
          : pricing
            ? _getListPriceForPlanChange(plan.planCode, currency, pricing)
            : undefined
      const monthlyEquivalentListPrice =
        plan.annual && listPrice ? roundedTwelfth(listPrice) : undefined

      return {
        ...plan,
        listPrice,
        monthlyEquivalentListPrice,
      }
    })
  return {
    plans,
    planCodesChangingAtTermEnd,
  }
}

export default {
  buildUsersSubscriptionViewModel: callbackify(buildUsersSubscriptionViewModel),
  buildPlansList,
  buildPlansListForSubscriptionDash,
  promises: { buildUsersSubscriptionViewModel, getUsersSubscriptionDetails },
}
