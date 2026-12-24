// Schemas that we need to share between the feature and the module
import { z, zz } from '@overleaf/validation-tools'

export const PHASES = ['alpha', 'labs', 'beta', 'release'] as const

const badgeSchema = z.strictObject({
  tooltipText: z.string().optional(),
  url: z.string().optional(),
})

const badgeInfoSchema = z.strictObject({
  alpha: badgeSchema.optional(),
  labs: badgeSchema.optional(),
  beta: badgeSchema.optional(),
  release: badgeSchema.optional(),
})

const labsSuccessNotificationSchema = z.strictObject({
  content: z.string().optional(),
  buttonLabel: z.string().optional(),
  buttonUrl: z.string().optional(),
})

// The "input" shape of a variant, as sent when creating/updating a split
// test's configuration (mirrors the frontend's Variant type in
// split-test-edit.tsx / split-test-create.jsx).
const variantConfigSchema = z.strictObject({
  name: zz.variantName(),
  rolloutPercent: z.number(),
  userLimit: z.number().optional(),
})

// All fields are optional: SplitTestManager tolerates a partial/empty
// configuration (e.g. `{}`) and surfaces its own domain error instead
// (see the "missing variants"/"missing name" acceptance tests), so the
// schema must not reject those shapes before they reach the handler.
const configurationSchema = z.strictObject({
  active: z.boolean().optional(),
  analyticsEnabled: z.boolean().optional(),
  phase: z.enum(PHASES).optional(),
  variants: z.array(variantConfigSchema).optional(),
  // Sent as '' by the create/edit forms when "None" is selected.
  prerequisite: z.preprocess(
    value => (value === '' ? undefined : value),
    z.string().optional()
  ),
})

const labsInfoSchema = z.strictObject({
  title: z.string().optional(),
  description: z.string().optional(),
  icon: z.string().optional(),
  successNotification: labsSuccessNotificationSchema.optional(),
  requirePremiumCompiles: z.boolean().optional(),
})

const infoSchema = z.strictObject({
  description: z.string().optional(),
  ticketUrl: z.string().optional(),
  reportsUrls: z.array(z.string()).optional(),
  winningVariant: z.string().optional(),
  expectedEndDate: z.coerce.date().optional(),
  expectedUplift: z.number().optional(),
  requiredCohortSize: z.number().optional(),
  customerIoEnabled: z.boolean().optional(),
})

// update-info/update-config/update-badge-info are all fed from the same
// client-side form state (services/web/modules/split-test/frontend/
// js/features/components/split-test-edit.tsx posts the full `payload`
// object to each of the three edit routes), so all of
// name/configuration/info/badgeInfo/labsInfo/comment can genuinely arrive
// on any one of them, even though each handler only reads a subset. This is
// the lax shared base each edit route's schema is composed from; the routes
// themselves use the stricter schemas below, which require the fields their
// handlers actually dereference.
export const editPayloadBodySchema = z.strictObject({
  name: zz.splitTestName().optional(),
  configuration: configurationSchema.optional(),
  badgeInfo: badgeInfoSchema.optional(),
  info: infoSchema.optional(),
  labsInfo: labsInfoSchema.optional(),
  comment: z.string().optional(),
})

// The configuration shape required by endpoints whose manager handlers
// dereference configuration.phase/variants unconditionally (create and
// update-config). Both the create form (split-test-create.jsx) and the edit
// form (split-test-edit.tsx) always post complete configurations.
// `variants` may be an empty array -- the manager deliberately tolerates a
// zero-variant configuration (see e.g. the "cannot switch to release phase
// after revert to beta" acceptance test).
const requiredConfigurationSchema = z.strictObject({
  ...configurationSchema.shape,
  active: z.boolean(),
  analyticsEnabled: z.boolean(),
  phase: z.enum(PHASES),
  variants: z.array(variantConfigSchema),
})

// Create is stricter than the edit endpoints: the create form
// (split-test-create.jsx) always posts a complete name and configuration,
// and SplitTestManager.createSplitTest dereferences both unconditionally,
// so incomplete payloads are rejected at the controller with a 400 rather
// than leaking Mongoose validation errors or TypeErrors to the client as
// 500s (previously the "missing name"/"missing variants" acceptance tests).
export const createPayloadBodySchema = z.strictObject({
  ...editPayloadBodySchema.shape,
  name: zz.splitTestName(),
  configuration: requiredConfigurationSchema,
})

// update-config is stricter than the other edit endpoints for the same
// reasons as create: SplitTestManager.updateSplitTestConfig dereferences
// name and configuration.phase/variants unconditionally. The schema still
// accepts the full edit-form payload -- info/badgeInfo/labsInfo are ignored
// by the handler but are always sent by split-test-edit.tsx.
export const updateConfigPayloadBodySchema = z.strictObject({
  ...editPayloadBodySchema.shape,
  name: zz.splitTestName(),
  configuration: requiredConfigurationSchema,
})

// update-info is stricter for the same reasons:
// SplitTestManager.updateSplitTestInfo dereferences info unconditionally,
// and the edit form always sends it. labsInfo stays optional -- omitting it
// leaves the labs fields untouched, while sending an empty object actively
// clears them.
export const updateInfoPayloadBodySchema = z.strictObject({
  ...editPayloadBodySchema.shape,
  name: zz.splitTestName(),
  info: infoSchema,
})

// update-badge-info likewise: the edit form always sends name and badgeInfo
// (an empty object when unset).
export const updateBadgeInfoPayloadBodySchema = z.strictObject({
  ...editPayloadBodySchema.shape,
  name: zz.splitTestName(),
  badgeInfo: badgeInfoSchema,
})

export const revertToPreviousVersionBodySchema = z.strictObject({
  name: zz.splitTestName(),
  versionNumber: z.number(),
  comment: z.string().optional(),
})

export const switchToNextPhaseBodySchema = z.strictObject({
  name: zz.splitTestName(),
  comment: z.string().optional(),
  targetPhase: z.enum(PHASES).optional(),
  labsUserLimit: z.number().optional(),
  clearUserLimit: z.boolean().optional(),
})

// A populated user reference, as returned by SplitTestManager.getSplitTest's
// `.populate(...)` calls: this is exactly the shape re-submitted by the
// "Copy all split tests" -> replace/merge admin dev-tool workflow.
const userRefSchema = z.strictObject({
  _id: zz.objectId(),
  email: z.string().optional(),
  first_name: z.string().optional(),
  last_name: z.string().optional(),
})

const storedVariantSchema = z.strictObject({
  name: zz.variantName(),
  rolloutPercent: z.number(),
  rolloutStripes: z
    .array(z.strictObject({ start: z.number(), end: z.number() }))
    .optional(),
  userLimit: z.number().optional(),
  userCount: z.number().optional(),
  active: z.boolean().optional(),
})

const storedVersionSchema = z.strictObject({
  __v: z.number().optional(),
  versionNumber: z.number(),
  phase: z.enum(PHASES),
  prerequisite: z.string().optional(),
  active: z.boolean(),
  analyticsEnabled: z.boolean(),
  variants: z.array(storedVariantSchema),
  createdAt: z.coerce.date().optional(),
  author: userRefSchema.or(zz.objectId()).optional(),
  comment: z.string().optional(),
})

// The full exported/imported document shape (mirrors models/SplitTest.mts),
// used only by the local-dev-only replace-all/merge-flags routes below.
export const storedSplitTestSchema = z.strictObject({
  _id: zz.objectId().optional(),
  __v: z.number().optional(),
  name: zz.splitTestName(),
  versions: z.array(storedVersionSchema),
  forbidReleasePhase: z.boolean().optional(),
  description: z.string().optional(),
  expectedEndDate: z.coerce.date().optional(),
  requiredCohortSize: z.number().optional(),
  expectedUplift: z.number().optional(),
  ticketUrl: z.string().optional(),
  reportsUrls: z.array(z.string()).optional(),
  winningVariant: z.string().optional(),
  archived: z.boolean().optional(),
  archivedAt: z.coerce.date().optional(),
  archivedBy: userRefSchema.or(zz.objectId()).optional(),
  badgeInfo: badgeInfoSchema.optional(),
  labsTitle: z.string().optional(),
  labsDescription: z.string().optional(),
  labsIcon: z.string().optional(),
  labsSuccessNotification: labsSuccessNotificationSchema.optional(),
  labsRequirePremiumCompiles: z.boolean().optional(),
  customerIoEnabled: z.boolean().optional(),
})
