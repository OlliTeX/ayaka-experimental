// @ts-check

import PlansLocator from './PlansLocator.mjs'
import SubscriptionHelper from './SubscriptionHelper.mjs'
import { PaymentProviderSubscriptionChange } from './PaymentProviderEntities.mjs'

/**
 * @typedef {import('./PaymentProviderEntities.mjs').PaymentProviderSubscription} PaymentProviderSubscription
 * @typedef {import('../../../../types/subscription/plan').Plan} Plan
 */

/**
 * @import { SubscriptionChangeDescription } from '../../../../types/subscription/subscription-change-preview'
 * @import { SubscriptionChangePreview } from '../../../../types/subscription/subscription-change-preview'
 */

/**
 * There are two sets of group plans: legacy plans and consolidated plans,
 * and their naming conventions differ.
 * This helper method computes the name of legacy group plans to ensure
 * consistency with the naming of consolidated group plans.
 *
 * @param {string} planName
 * @param {string} planCode
 * @return {string}
 */

function getPlanNameForDisplay(planName, planCode) {
  const match = planCode.match(
    /^group_(collaborator|professional)_\d+_(enterprise|educational)$/
  )

  if (!match) return planName

  const [, type, category] = match
  const prefix = type === 'collaborator' ? 'Standard' : 'Pro'
  const suffix = category === 'educational' ? ' with edu discount' : ''

  return `${prefix} group${suffix}`
}

/**
 * Compute the date displayed as the user's next invoice on the preview page.
 *
 * Default: the current cycle's end (`subscription.periodEnd`).
 *
 * Exception: when the change is applied immediately AND flips cadence
 * (monthly ↔ annual), the user starts a new term today and the next invoice
 * lands one new-term-length from now. We reuse
 * `SubscriptionHelper.shouldPlanChangeAtTermEnd` so the immediate-vs-deferred
 * decision stays in step with the apply path (including the trial case).
 *
 * @param {PaymentProviderSubscription} subscription
 * @param {Plan | null | undefined} currentPlan Plan settings for the current plan, or null/undefined when unknown.
 * @param {Plan | null | undefined} nextPlan Plan settings for the post-change plan, or null/undefined when unknown.
 * @return {Date}
 */
function _getNextInvoiceDate(subscription, currentPlan, nextPlan) {
  if (currentPlan == null || nextPlan == null) {
    return subscription.periodEnd
  }
  const isCadenceChange =
    Boolean(currentPlan.annual) !== Boolean(nextPlan.annual)
  if (!isCadenceChange) {
    return subscription.periodEnd
  }
  const isAppliedImmediately = !SubscriptionHelper.shouldPlanChangeAtTermEnd(
    currentPlan,
    nextPlan,
    SubscriptionHelper.isInTrial(subscription.trialPeriodEnd)
  )
  if (!isAppliedImmediately) {
    return subscription.periodEnd
  }
  const nextInvoiceDate = new Date()
  if (nextPlan.annual) {
    nextInvoiceDate.setFullYear(nextInvoiceDate.getFullYear() + 1)
  } else {
    nextInvoiceDate.setMonth(nextInvoiceDate.getMonth() + 1)
  }
  return nextInvoiceDate
}

/**
 * Build a subscription change preview for display purposes
 *
 * @param {SubscriptionChangeDescription} subscriptionChangeDescription A description of the change for the frontend
 * @param {PaymentProviderSubscriptionChange} subscriptionChange The subscription change object coming from Recurly
 * @return {SubscriptionChangePreview}
 */
function makeChangePreview(subscriptionChangeDescription, subscriptionChange) {
  const subscription = subscriptionChange.subscription

  // For the future invoice display, if there's a pending change scheduled,
  // we should show what will happen at renewal (the pending change state)
  // merged with any new changes from this immediate update
  const pendingChange = subscription.pendingChange

  let futureInvoiceChange
  if (pendingChange) {
    const pendingAddOnCodes = new Set(pendingChange.nextAddOns.map(a => a.code))
    const mergedAddOns = [...pendingChange.nextAddOns]

    for (const addOn of subscriptionChange.nextAddOns) {
      if (!pendingAddOnCodes.has(addOn.code)) {
        mergedAddOns.push(addOn)
      }
    }

    // If the current change is a plan change, it overrides the pending scheduled
    // plan change — use the new plan for future payments, not the stale pending one.
    const isPlanChange =
      subscriptionChangeDescription.type === 'premium-subscription' ||
      subscriptionChangeDescription.type === 'group-plan-upgrade'

    futureInvoiceChange = new PaymentProviderSubscriptionChange({
      subscription,
      nextPlanCode: isPlanChange
        ? subscriptionChange.nextPlanCode
        : pendingChange.nextPlanCode,
      nextPlanName: isPlanChange
        ? subscriptionChange.nextPlanName
        : pendingChange.nextPlanName,
      nextPlanPrice: isPlanChange
        ? subscriptionChange.nextPlanPrice
        : pendingChange.nextPlanPrice,
      nextAddOns: mergedAddOns,
    })
  } else {
    futureInvoiceChange = subscriptionChange
  }

  const nextPlan = PlansLocator.findLocalPlanInSettings(
    futureInvoiceChange.nextPlanCode
  )
  const currentPlan = PlansLocator.findLocalPlanInSettings(
    subscription.planCode
  )
  const nextInvoiceDate = _getNextInvoiceDate(
    subscription,
    currentPlan,
    nextPlan
  )

  return {
    change: subscriptionChangeDescription,
    currency: subscription.currency,
    immediateCharge: {
      ...subscriptionChange.immediateCharge,
      // Recurly can return an AI Assist credit and charge that cancel each
      // other out, which would otherwise read as two contradictory lines
      // TODO: this can be removed when all subscriptions are using Stripe
      lineItems: (subscriptionChange.immediateCharge.lineItems ?? []).filter(
        (item, index, items) => {
          if (!item.isAiAssist) return true
          return !items.some(
            (other, otherIndex) =>
              otherIndex !== index &&
              other.isAiAssist &&
              other.subtotal + item.subtotal === 0
          )
        }
      ),
    },
    netTerms: subscription.netTerms,
    currentPlan: {
      code: subscription.planCode,
    },
    nextPlan: {
      annual: nextPlan?.annual ?? false,
    },
    nextInvoice: {
      date: nextInvoiceDate.toISOString(),
      plan: {
        name: getPlanNameForDisplay(
          nextPlan?.name ?? futureInvoiceChange.nextPlanName,
          futureInvoiceChange.nextPlanCode
        ),
        amount: futureInvoiceChange.nextPlanPrice,
      },
      addOns: futureInvoiceChange.nextAddOns.map(addOn => ({
        code: addOn.code,
        name: addOn.name,
        quantity: addOn.quantity,
        unitAmount: addOn.unitPrice,
        amount: addOn.preTaxTotal,
      })),
      subtotal: futureInvoiceChange.subtotal,
      tax: {
        rate: subscription.taxRate,
        amount: futureInvoiceChange.tax,
      },
      total: futureInvoiceChange.total,
    },
  }
}

export default {
  makeChangePreview,
  getPlanNameForDisplay,
}
