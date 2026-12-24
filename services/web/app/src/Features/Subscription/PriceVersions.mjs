// @ts-check

import Settings from '@overleaf/settings'
import Modules from '../../infrastructure/Modules.mjs'

/**
 * @typedef {import('../../../../types/subscription/plan').StripeLookupKeyVersion} StripeLookupKeyVersion
 * @typedef {import('../../../../types/subscription/plan').LocalizedPlanPricing} LocalizedPlanPricing
 */

// The version new subscriptions are priced at, unless overridden by the getPriceVersion/getPriceVersionForUser hooks.
/** @type {StripeLookupKeyVersion} */
export const DEFAULT_PRICE_VERSION = 'aug2026'

// Every version we currently serve prices at: the default, plus any additional
// versions defined in settings. Only prices NEW subscriptions can start at, not
// retired prices that existing subscriptions might still be on.
/** @type {StripeLookupKeyVersion[]} */
export const PRICE_VERSIONS = [
  DEFAULT_PRICE_VERSION,
  ...(Settings.additionalPriceVersions ?? []),
]

// How coarsely the per-month price of an annually billed plan is rounded for
// display.
const ROUNDING_INCREMENT = 0.25

/**
 * The per-month price shown when a plan or add-on is billed annually: the
 * annual price divided by twelve, rounded up to the nearest increment for a
 * tidy display value.
 *
 * @param {number} annual
 * @returns {number}
 */
export function roundedTwelfth(annual) {
  return (
    Math.round(
      Math.ceil(annual / 12 / ROUNDING_INCREMENT) * ROUNDING_INCREMENT * 100
    ) / 100
  )
}

/**
 * The whole months of monthly billing that an annual price does not cover,
 * floored so the figure is never overstated.
 *
 * @param {number} monthly
 * @param {number} annual
 * @returns {number}
 */
export function annualMonthsFree(monthly, annual) {
  return Math.floor(12 - annual / monthly)
}

/**
 * The saving from billing annually, as a whole percentage of a year of monthly
 * billing, floored so the figure is never overstated.
 *
 * @param {number} monthly
 * @param {number} annual
 * @returns {number}
 */
export function annualSavingsPercent(monthly, annual) {
  return Math.floor(((monthly * 12 - annual) * 100) / (monthly * 12))
}

// The bar for claiming a saving, held to by the plans page badge and the annual
// switch prompt alike
export const MIN_ANNUAL_MONTHS_FREE = 3

/**
 * The localized plan pricing table for a price version
 *
 * @param {StripeLookupKeyVersion} version
 * @returns {Promise<LocalizedPlanPricing | undefined>}
 */
export async function getLocalizedPlanPricing(version) {
  return (
    await Modules.promises.hooks.fire('getLocalizedPlanPricing', version)
  )?.[0]
}
