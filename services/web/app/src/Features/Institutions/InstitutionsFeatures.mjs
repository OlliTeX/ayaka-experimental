import { callbackifyAll } from '@overleaf/promise-utils'
import UserGetter from '../User/UserGetter.mjs'
import PlansLocator from '../Subscription/PlansLocator.mjs'
import Settings from '@overleaf/settings'
import InstitutionsGetter from './InstitutionsGetter.mjs'
import FeaturesHelper from '../Subscription/FeaturesHelper.mjs'
import Features from '../../infrastructure/Features.mjs'

/**
 * Features granted by the add-ons on a user's institution licences, separately
 * from the licence itself. Currently the only add-on is the assist/WF bundle,
 * which is denoted by the presence of writefullCommonsAccount on the
 * institution ("AI Commons" in the v1 admin).
 *
 * Kept separate from the licence's own features so that the admin panel can
 * tell support staff which of the two granted a user their AI quota tier: a
 * plain commons licence grants the free tier, the add-on grants unlimited.
 */
async function getInstitutionsAddOns(userId) {
  if (!Features.hasFeature('saas')) return {}
  const affiliates =
    await InstitutionsGetter.promises.getCurrentEntitledAffiliations(userId)

  const hasAssistBundle = affiliates.some(
    affiliate => affiliate?.institution?.writefullCommonsAccount === true
  )

  // todo: seperate quota value depending on source of entitlement if needed
  const bundleFeatures = {
    aiUsageQuota: Settings.writefull.quotaTierGranted,
  }
  return hasAssistBundle ? bundleFeatures : {}
}

/**
 * Features granted by the institution licence itself, excluding add-ons.
 */
async function getInstitutionsPlanFeatures(userId) {
  if (!Features.hasFeature('saas')) return {}
  const planCode = await getInstitutionsPlan(userId)
  const plan = planCode && PlansLocator.findLocalPlanInSettings(planCode)
  return (plan && plan.features) || {}
}

async function getInstitutionsFeatures(userId) {
  if (!Features.hasFeature('saas')) return {}
  const features = await getInstitutionsPlanFeatures(userId)
  const addOns = await getInstitutionsAddOns(userId)

  return FeaturesHelper.mergeFeatures(features, addOns) || {}
}

async function getInstitutionsPlan(userId) {
  if (!Features.hasFeature('saas')) return null
  if (await hasLicence(userId)) {
    return Settings.institutionPlanCode
  }
  return null
}

async function hasLicence(userId) {
  if (!Features.hasFeature('saas')) return false
  const emailsData = await UserGetter.promises.getUserFullEmails(userId)
  return emailsData.some(emailData => emailData.emailHasInstitutionLicence)
}
const InstitutionsFeatures = {
  getInstitutionsFeatures,
  getInstitutionsPlanFeatures,
  getInstitutionsAddOns,
  getInstitutionsPlan,
  hasLicence,
}

export default {
  promises: InstitutionsFeatures,
  ...callbackifyAll(InstitutionsFeatures),
}
