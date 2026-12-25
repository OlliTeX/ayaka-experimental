import type { CurrencyCode, StripeCurrencyCode } from './currency'

export type Features = {
  aiUsageQuota: 'free' | 'basic' | 'standard' | 'unlimited'
  collaborators: number
  compileGroup: string
  compileTimeout: number
  dropbox: boolean
  gitBridge: boolean
  github: boolean
  mendeley: boolean
  offlineMode: boolean
  references: boolean
  referencesSearch: boolean
  symbolPalette: boolean
  templates: boolean
  trackChanges: boolean
  versioning: boolean
  zotero: boolean
}

// add-ons stored on the subscription
export type AddOn = {
  addOnCode: string
  quantity: number
  unitAmountInCents: number
}

// add-ons directly accessed through payment
export type PaymentProviderAddOn = {
  code: string
  name: string
  quantity: number
  unitPrice: number
  amount?: number
  displayPrice?: string
}

export type PendingPaymentProviderPlan = {
  annual?: boolean
  displayPrice?: string
  addOns?: PaymentProviderAddOn[]
  features?: Features
  groupPlan?: boolean
  hideFromUsers?: boolean
  membersLimit?: number
  membersLimitAddOn?: string
  name: string
  planCode: string
  price_in_cents: number
}

export type Plan = {
  annual?: boolean
  displayPrice?: string
  // list price excluding tax, in the subscription's currency, resolved from the
  // user's assigned price version. Only set for the change plan modal.
  listPrice?: number
  // per-month equivalent of the annual list price, rounded per the price
  // version's rounding rules. Only set for annual plans in the change plan modal.
  monthlyEquivalentListPrice?: number
  addOns?: AddOn[]
  features?: Features
  groupPlan?: boolean
  hideFromUsers?: boolean
  membersLimit?: number
  membersLimitAddOn?: string
  name: string
  planCode: string
  price_in_cents: number
  canUseFlexibleLicensing?: boolean
}

// What switching a monthly subscription to its annual plan is worth to the
// subscriber
export type AnnualSwitchOffer = {
  planCode: string
  planName: string
  // before tax
  monthlyEquivalentPrice: number
  monthsFree: number
  savingPercentage?: number
}

export type PriceForDisplayData = {
  totalForDisplay: string
  totalAsNumber: number
  subtotal: string
  tax: string
  includesTax: boolean
  perUserDisplayPrice?: string
}

export type RecurlyPlanCode =
  | 'collaborator'
  | 'collaborator-annual'
  | 'collaborator_free_trial_7_days'
  | 'professional'
  | 'professional-annual'
  | 'professional_free_trial_7_days'
  | 'student'
  | 'student-annual'
  | 'student_free_trial_7_days'
  | 'group_professional'
  | 'group_professional_educational'
  | 'group_collaborator'
  | 'group_collaborator_educational'
  | 'assistant'
  | 'assistant-annual'

export type RecurlyAddOnCode = 'assistant'

export type StripeBaseLookupKey =
  | 'standard_monthly'
  | 'standard_annual'
  | 'professional_monthly'
  | 'professional_annual'
  | 'student_monthly'
  | 'student_annual'
  | 'assistant_annual'
  | 'assistant_monthly'
  // TODO: change all group plans' lookup_keys to match the UK account after they have been added
  | 'group_standard_enterprise'
  | 'group_professional_enterprise'
  | 'group_standard_educational'
  | 'group_professional_educational'

// A version of prices we start subscriptions at: PlansLocator's
// DEFAULT_STRIPE_LOOKUP_KEY_VERSION, or any additional versions
// defined in settings
export type StripeLookupKeyVersion = 'aug2026' | (string & {})

export type StripeLookupKey =
  `${StripeBaseLookupKey}_${StripeLookupKeyVersion}_${StripeCurrencyCode}`

export type IndividualPlanKey = 'collaborator' | 'professional' | 'student'

export type PlanPrices = { monthly: number; annual: number }

export type LocalIndividualPlans = Record<
  IndividualPlanKey | 'free',
  PlanPrices
>

export type IndividualPlanCode =
  | 'free'
  | 'student'
  | 'personal'
  | 'collaborator'
  | 'professional'

export type LocalizedPlanPricing = Record<
  CurrencyCode,
  Record<IndividualPlanCode, PlanPrices>
>

export type LocalizedPlanPricingByVersion = Record<
  string,
  Record<CurrencyCode, Partial<Record<IndividualPlanCode, Partial<PlanPrices>>>>
>
