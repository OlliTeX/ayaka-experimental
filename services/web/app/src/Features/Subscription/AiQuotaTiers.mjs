import Settings from '@overleaf/settings'

/**
 * The canonical, ordered list of `features.aiUsageQuota` values.
 *
 * Order is load-bearing: `FeaturesHelper.mergeFeatures` resolves conflicting
 * feature sets by taking the tier with the higher index, so an entitlement from
 * any source can only ever raise a user's tier, never lower it.
 *
 * What the values mean:
 *  - free      smallest daily allowance, no AI Assistant
 *  - basic     same daily allowance as free, but the AI Assistant is available
 *  - standard  larger daily allowance
 *  - unlimited largest daily allowance, subject to fair use
 */
const FALLBACK_TIERS = ['free', 'basic', 'standard', 'unlimited']

let cachedTiers = null

/**
 * The tier list, read from settings on first use.
 * @returns {string[]}
 */
export function getAiQuotaTiers() {
  if (cachedTiers) {
    return cachedTiers
  }

  const aiFeatures = Settings.aiFeatures
  const derived = [
    aiFeatures?.freeQuota,
    aiFeatures?.basicQuota,
    aiFeatures?.standardQuota,
    aiFeatures?.unlimitedQuota,
  ]
  const isUsable =
    derived.every(tier => typeof tier === 'string' && tier.length > 0) &&
    new Set(derived).size === derived.length

  cachedTiers = isUsable ? derived : FALLBACK_TIERS
  return cachedTiers
}

/**
 * An unrecognised tier throws in `AiFeatureUsageRateLimiter`, which would break
 * every AI request for that user, so treat the set above as closed.
 *
 * @param {string} tier
 * @returns {boolean}
 */
export function isValidAiQuotaTier(tier) {
  return getAiQuotaTiers().includes(tier)
}

/**
 * The daily allowance a tier grants, or null if the tier is unknown.
 *
 * @param {string} tier
 * @returns {number | null}
 */
export function getAiQuotaAllowance(tier) {
  const allowance = Settings.quotaGrants?.ai?.[tier]
  return Number.isFinite(allowance) ? Math.floor(allowance) : null
}

/**
 * Whether a tier unlocks the AI Assistant.
 *
 * @param {string} tier
 * @returns {boolean}
 */
export function tierHasAiAssistant(tier) {
  const [freeTier] = getAiQuotaTiers()
  return Boolean(tier) && tier !== freeTier
}

export default {
  getAiQuotaTiers,
  isValidAiQuotaTier,
  getAiQuotaAllowance,
  tierHasAiAssistant,
}
