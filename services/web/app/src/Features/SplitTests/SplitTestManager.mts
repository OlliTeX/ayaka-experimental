import { SplitTest } from '../../models/SplitTest.mts'
import type { ISplitTest, SplitTestDoc } from '../../models/SplitTest.mts'
import mongoose from 'mongoose'
import type { FilterQuery } from 'mongoose'
import Errors from '../Errors/Errors.js'
import SplitTestUtils from './SplitTestUtils.mts'
import OError from '@overleaf/o-error'
import _ from 'lodash'
import { CacheFlow } from 'cache-flow'
import Settings from '@overleaf/settings'
import { z } from 'zod'
import type { ObjectId } from 'mongodb'
import type { SplitTestVariant } from './types.d.ts'
import {
  createPayloadBodySchema,
  revertToPreviousVersionBodySchema,
  storedSplitTestSchema,
  switchToNextPhaseBodySchema,
  updateBadgeInfoPayloadBodySchema,
  updateConfigPayloadBodySchema,
  updateInfoPayloadBodySchema,
} from './Schemas.mts'

// customer.io silently drops attribute values over 1000 bytes, so cap the
// number of split tests whose assignments are sent in the
// `split_test_assignments` attribute
const MAX_CUSTOMER_IO_SPLIT_TESTS = 25

const ALPHA_PHASE = 'alpha'
const LABS_PHASE = 'labs'
const BETA_PHASE = 'beta'
const RELEASE_PHASE = 'release'

async function getSplitTests() {
  try {
    return await SplitTest.find({})
      .populate('archivedBy', ['email', 'first_name', 'last_name'])
      .populate('versions.author', ['email', 'first_name', 'last_name'])
      .exec()
  } catch (error) {
    throw OError.tag(error, 'Failed to get split tests list')
  }
}

async function getPrerequisiteDependents(
  splitTestName: string
): Promise<string[]> {
  try {
    const candidates = await SplitTest.find({
      archived: { $ne: true },
      versions: {
        $elemMatch: {
          active: true,
          prerequisite: splitTestName,
        },
      },
    })
    return candidates
      .filter(candidate => {
        const currentVersion = SplitTestUtils.getHighestVersion(candidate)
        return (
          currentVersion?.active &&
          currentVersion?.prerequisite === splitTestName
        )
      })
      .map(candidate => candidate.name)
      .sort()
  } catch (error) {
    throw OError.tag(
      error,
      'Failed to get split tests depending on a prerequisite',
      { splitTestName }
    )
  }
}

async function splitTestIsPrerequisite(splitTestName: string) {
  const dependents = await getPrerequisiteDependents(splitTestName)
  return dependents.length > 0
}

async function getEligiblePrerequisiteNames() {
  try {
    const splitTests = await SplitTest.find(
      {
        versions: {
          $elemMatch: {
            active: true,
            $or: [{ prerequisite: { $exists: false } }, { prerequisite: null }],
          },
        },
      },
      { name: 1, archived: 1, versions: 1 }
    )
      .lean()
      .exec()
    return splitTests
      .filter(
        splitTest =>
          _evaluateSplitTestPrerequisiteEligibility(splitTest).eligible
      )
      .map(splitTest => splitTest.name)
      .sort()
  } catch (error) {
    throw OError.tag(error, 'Failed to get eligible prerequisite names')
  }
}

async function getRuntimeTests() {
  try {
    return SplitTest.find({}).lean().exec()
  } catch (error) {
    throw OError.tag(error, 'Failed to get active split tests list')
  }
}

async function getSplitTest(query: FilterQuery<ISplitTest>) {
  try {
    return await SplitTest.findOne(query)
      .populate('archivedBy', ['email', 'first_name', 'last_name'])
      .populate('versions.author', ['email', 'first_name', 'last_name'])
      .exec()
  } catch (error) {
    throw OError.tag(error, 'Failed to get split test', { query })
  }
}

type CreateSplitTestOptions = Pick<
  z.infer<typeof createPayloadBodySchema>,
  'name' | 'configuration' | 'badgeInfo' | 'info' | 'labsInfo'
>

type NewVariant = Pick<
  SplitTestVariant,
  'name' | 'rolloutPercent' | 'userLimit' | 'userCount'
> & {
  rolloutStripes: { start: number; end: number }[]
}

// The input shape of a variant in a posted configuration (no stripes/counts
// yet -- those are computed from the stored state).
type VariantConfiguration = z.infer<
  (typeof updateConfigPayloadBodySchema.shape)['configuration']
>['variants'][number]

type PrerequisiteVersion = {
  prerequisite?: string | null
  active: boolean
  variants: { name: string }[]
}

function _evaluateSplitTestPrerequisiteEligibility(
  splitTest: Pick<ISplitTest, 'name' | 'archived' | 'versions'>,
  versionOverride?: PrerequisiteVersion
): { eligible: true } | { eligible: false; reason: string } {
  if (splitTest.archived) {
    return {
      eligible: false,
      reason: `Prerequisite split test '${splitTest.name}' is archived`,
    }
  }
  const currentVersion =
    versionOverride ?? SplitTestUtils.getHighestVersion(splitTest)
  if (!currentVersion) {
    return {
      eligible: false,
      reason: `Prerequisite split test '${splitTest.name}' has no current version`,
    }
  }
  if (currentVersion.prerequisite) {
    return {
      eligible: false,
      reason: `Prerequisite split test '${splitTest.name}' already has a prerequisite`,
    }
  }
  if (!currentVersion.active) {
    return {
      eligible: false,
      reason: `Prerequisite split test '${splitTest.name}' is not active`,
    }
  }
  if (!currentVersion.variants.some(variant => variant.name === 'enabled')) {
    return {
      eligible: false,
      reason: `Prerequisite split test '${splitTest.name}' does not have an "enabled" variant`,
    }
  }
  return { eligible: true }
}

async function _assertPrerequisiteValid(
  prerequisiteName: string,
  splitTestName: string
) {
  if (prerequisiteName === splitTestName) {
    throw new Errors.InvalidError(
      `Split test '${splitTestName}' cannot be its own prerequisite`
    )
  }
  const splitTest = await getSplitTest({ name: prerequisiteName })
  if (!splitTest) {
    throw new Errors.InvalidError(
      `Prerequisite split test '${prerequisiteName}' does not exist`
    )
  }
  const eligibility = _evaluateSplitTestPrerequisiteEligibility(splitTest)
  if (!eligibility.eligible) {
    throw new Errors.InvalidError(eligibility.reason)
  }
}

async function createSplitTest(
  {
    name,
    configuration,
    badgeInfo = {},
    info = {},
    labsInfo = {},
  }: CreateSplitTestOptions,
  userId: string
) {
  // Labs phase requires exactly one variant
  if (configuration.phase === LABS_PHASE) {
    if (configuration.variants.length !== 1) {
      throw new Errors.InvalidError('Labs phase requires exactly one variant')
    }
    // Auto-set 100% rollout for labs
    configuration.variants[0].rolloutPercent = 100
  }

  if (configuration.prerequisite) {
    await _assertPrerequisiteValid(configuration.prerequisite, name)
  }

  const stripedVariants = []
  let stripeStart = 0

  _checkNewVariantsConfiguration(
    [],
    configuration.variants,
    configuration.analyticsEnabled
  )
  for (const variant of configuration.variants) {
    const variantData: NewVariant = {
      name: variant.name.trim(),
      rolloutPercent: variant.rolloutPercent,
      userLimit: variant.userLimit,
      rolloutStripes:
        variant.rolloutPercent > 0
          ? [
              {
                start: stripeStart,
                end: stripeStart + variant.rolloutPercent,
              },
            ]
          : [],
    }
    if (variant.userLimit && typeof variant.userLimit === 'number') {
      variantData.userCount = 0
    }
    stripedVariants.push(variantData)
    stripeStart += variant.rolloutPercent
  }
  const splitTest = new SplitTest({
    name: name.trim(),
    description: info.description,
    ticketUrl: info.ticketUrl,
    reportsUrls: info.reportsUrls,
    winningVariant: info.winningVariant,
    badgeInfo,
    labsTitle: labsInfo.title,
    labsDescription: labsInfo.description,
    labsIcon: labsInfo.icon,
    labsSuccessNotification: labsInfo.successNotification,
    labsRequirePremiumCompiles: labsInfo.requirePremiumCompiles
      ? true
      : undefined,
    versions: [
      {
        versionNumber: 1,
        phase: configuration.phase,
        active: configuration.active,
        analyticsEnabled:
          configuration.active && configuration.analyticsEnabled,
        variants: stripedVariants,
        author: userId,
        prerequisite: configuration.prerequisite,
      },
    ],
    expectedEndDate: info.expectedEndDate,
    expectedUplift: info.expectedUplift,
    requiredCohortSize: info.requiredCohortSize,
  })
  return _saveSplitTest(splitTest)
}

type UpdateSplitTestConfigOptions = Pick<
  z.infer<typeof updateConfigPayloadBodySchema>,
  'name' | 'configuration' | 'comment'
>

async function updateSplitTestConfig(
  { name, configuration, comment }: UpdateSplitTestConfigOptions,
  userId: string
) {
  const splitTest = await getSplitTest({ name })
  if (!splitTest) {
    throw new Errors.NotFoundError(
      `Cannot update split test '${name}': not found`
    )
  }
  if (splitTest.archived) {
    throw new Errors.InvalidError('Cannot update an archived split test', {
      name,
    })
  }
  // a version always exists here: update-config only runs on existing tests
  const lastVersion = SplitTestUtils.getHighestVersion(splitTest)!.toObject()
  if (configuration.phase !== lastVersion.phase) {
    throw new Errors.InvalidError(
      `Cannot update with different phase - use /switch-to-next-phase endpoint instead`
    )
  }
  _checkNewVariantsConfiguration(
    lastVersion.variants,
    configuration.variants,
    configuration.analyticsEnabled
  )
  const updatedVariants = _updateVariantsWithNewConfiguration(
    lastVersion.variants,
    configuration.variants
  )

  if (configuration.prerequisite) {
    if (await splitTestIsPrerequisite(name)) {
      throw new Errors.InvalidError(
        `Cannot update prerequisite for split test '${name}': it is a prerequisite for another active split test`
      )
    }
    await _assertPrerequisiteValid(configuration.prerequisite, name)
  }

  if (!configuration.active && (await splitTestIsPrerequisite(name))) {
    throw new Errors.InvalidError(
      `Cannot deactivate split test '${name}': it is a prerequisite for another active split test`
    )
  }

  splitTest.versions.push({
    versionNumber: lastVersion.versionNumber + 1,
    phase: configuration.phase,
    active: configuration.active,
    analyticsEnabled: configuration.analyticsEnabled,
    prerequisite: configuration.prerequisite,
    variants: updatedVariants,
    author: userId,
    comment,
  })
  return _saveSplitTest(splitTest)
}

async function updateSplitTestInfo(
  name: string,
  info: z.infer<(typeof updateInfoPayloadBodySchema.shape)['info']>,
  labsInfo: z.infer<(typeof updateInfoPayloadBodySchema.shape)['labsInfo']>
) {
  const splitTest = await getSplitTest({ name })
  if (!splitTest) {
    throw new Errors.NotFoundError(
      `Cannot update split test '${name}': not found`
    )
  }
  if (info.customerIoEnabled && !splitTest.customerIoEnabled) {
    await _checkCustomerIoSplitTestLimit(splitTest._id)
  }
  splitTest.description = info.description
  splitTest.expectedEndDate = info.expectedEndDate
  splitTest.ticketUrl = info.ticketUrl
  splitTest.reportsUrls = info.reportsUrls
  splitTest.winningVariant = info.winningVariant
  splitTest.customerIoEnabled = Boolean(info.customerIoEnabled)
  if (labsInfo) {
    splitTest.labsTitle = labsInfo.title
    splitTest.labsDescription = labsInfo.description
    splitTest.labsIcon = labsInfo.icon
    splitTest.labsSuccessNotification = labsInfo.successNotification
    // unset rather than stored as false, so turning the requirement back off
    // leaves the split test as it was before it was ever set
    splitTest.labsRequirePremiumCompiles = labsInfo.requirePremiumCompiles
      ? true
      : undefined
  }
  return _saveSplitTest(splitTest)
}

async function updateSplitTestBadgeInfo(
  name: string,
  badgeInfo: z.infer<
    (typeof updateBadgeInfoPayloadBodySchema.shape)['badgeInfo']
  >
) {
  const splitTest = await getSplitTest({ name })
  if (!splitTest) {
    throw new Errors.NotFoundError(
      `Cannot update split test '${name}': not found`
    )
  }
  splitTest.badgeInfo = badgeInfo
  return _saveSplitTest(splitTest)
}

type StoredSplitTestInput = z.infer<typeof storedSplitTestSchema>

async function replaceSplitTests(tests: StoredSplitTestInput[]) {
  _checkEnvIsSafe('replace')

  try {
    await _deleteSplitTests()
    return await SplitTest.create(tests)
  } catch (error) {
    throw OError.tag(error, 'Failed to replace all split tests', { tests })
  }
}

async function mergeSplitTests(
  incomingTests: StoredSplitTestInput[],
  overWriteLocal: boolean
) {
  _checkEnvIsSafe('merge')

  // this is required as the query returns models, and we need all the items to be objects,
  //   similar to the ones we recieve as incomingTests
  const localTests = await SplitTest.find({}).lean().exec()

  let merged
  // we preserve the state of the local tests (baseTests)
  // eg: if inTest is in phase 1, and basetest is in phase 2, the merged will be in state 2
  // therefore, we can have the opposite effect by swapping the order of args (overwrite locals with sent tests)
  if (overWriteLocal) {
    merged = _mergeFlags(localTests, incomingTests)
  } else {
    merged = _mergeFlags(incomingTests, localTests)
  }

  try {
    await _deleteSplitTests()
    const success = await SplitTest.create(merged)
    return success
  } catch (error) {
    throw OError.tag(error, 'Failed to merge all split tests, merged set was', {
      merged,
    })
  }
}

// Ensure we don't generate new random IDs when the input is undefined
function _userObjectId(userId: string) {
  return userId ? new mongoose.Types.ObjectId(userId) : undefined
}

async function switchToNextPhase(
  {
    name,
    comment,
    targetPhase,
    labsUserLimit,
    clearUserLimit,
  }: z.infer<typeof switchToNextPhaseBodySchema>,
  userId: string
) {
  const splitTest = await getSplitTest({ name })
  if (!splitTest) {
    throw new Errors.NotFoundError(
      `Cannot switch split test with ID '${name}' to next phase: not found`
    )
  }
  if (splitTest.archived) {
    throw new Errors.InvalidError(
      'Cannot switch an archived split test to next phase',
      {
        name,
      }
    )
  }
  // a version always exists here: switch only runs on existing tests
  const lastVersionCopy =
    SplitTestUtils.getHighestVersion(splitTest)!.toObject()
  lastVersionCopy.versionNumber++

  const currentPhase = lastVersionCopy.phase

  // Determine and validate target phase
  if (targetPhase) {
    const validTransitions: Record<string, string[]> = {
      [ALPHA_PHASE]: [LABS_PHASE, BETA_PHASE],
      [LABS_PHASE]: [BETA_PHASE],
      [BETA_PHASE]: [RELEASE_PHASE],
    }
    const allowed = validTransitions[currentPhase]
    if (!allowed || !allowed.includes(targetPhase)) {
      throw new Errors.InvalidError(
        `Cannot switch from '${currentPhase}' to '${targetPhase}'`,
        { name }
      )
    }
    lastVersionCopy.phase = targetPhase
  } else {
    // Default transitions (skip labs)
    if (currentPhase === ALPHA_PHASE) {
      lastVersionCopy.phase = BETA_PHASE
    } else if (currentPhase === LABS_PHASE) {
      lastVersionCopy.phase = BETA_PHASE
    } else if (currentPhase === BETA_PHASE) {
      if (splitTest.forbidReleasePhase) {
        throw new Errors.ForbiddenError(
          'Switch to release phase is disabled for this test',
          {
            name,
          }
        )
      }
      lastVersionCopy.phase = RELEASE_PHASE
    } else if (currentPhase === RELEASE_PHASE) {
      throw new Errors.InvalidError(
        `Split test with ID '${name}' is already in the release phase`
      )
    }
  }

  if (splitTest.forbidReleasePhase && lastVersionCopy.phase === RELEASE_PHASE) {
    throw new Errors.ForbiddenError(
      'Switch to release phase is disabled for this test',
      {
        name,
      }
    )
  }

  // Labs phase requires labs config to be set
  if (lastVersionCopy.phase === LABS_PHASE) {
    if (!splitTest.labsTitle || !splitTest.labsDescription) {
      // Cannot be a required fields as we do not always promote to labs
      throw new Errors.InvalidError(
        'Labs phase requires Labs Title and Labs Description to be set',
        { name }
      )
    }
  }

  // Labs phase requires exactly one variant
  if (lastVersionCopy.phase === LABS_PHASE) {
    if (lastVersionCopy.variants.length !== 1) {
      throw new Errors.InvalidError('Labs phase requires exactly one variant', {
        name,
        variantCount: lastVersionCopy.variants.length,
      })
    }
    // Auto-set variant to 100% rollout for labs
    const variant = lastVersionCopy.variants[0]
    variant.rolloutPercent = 100
    // lastVersionCopy is a plain toObject() copy, but its type keeps
    // Mongoose's DocumentArray for nested arrays, hence the cast
    variant.rolloutStripes = [
      { start: 0, end: 100 },
    ] as typeof variant.rolloutStripes
    if (variant.userLimit === undefined) {
      variant.userLimit = labsUserLimit
    }
    variant.userCount = 0
  } else {
    for (const variant of lastVersionCopy.variants) {
      variant.rolloutPercent = 0
      // truncate in place: the property is typed as a Mongoose
      // DocumentArray, so a plain [] assignment does not typecheck
      variant.rolloutStripes.length = 0
      if (clearUserLimit) {
        delete variant.userLimit
        delete variant.userCount
      } else if (variant.userCount) {
        variant.userCount = 0
      }
    }
  }

  lastVersionCopy.author = _userObjectId(userId)
  lastVersionCopy.comment = comment
  lastVersionCopy.createdAt = new Date()
  splitTest.versions.push(lastVersionCopy)
  return _saveSplitTest(splitTest)
}

async function revertToPreviousVersion(
  {
    name,
    versionNumber,
    comment,
  }: z.infer<typeof revertToPreviousVersionBodySchema>,
  userId: string
) {
  const splitTest = await getSplitTest({ name })
  if (!splitTest) {
    throw new Errors.NotFoundError(
      `Cannot revert split test with ID '${name}' to previous version: not found`
    )
  }
  if (splitTest.archived) {
    throw new Errors.InvalidError(
      'Cannot revert an archived split test to previous version',
      {
        name,
      }
    )
  }
  if (splitTest.versions.length <= 1) {
    throw new Errors.InvalidError(
      `Cannot revert split test with ID '${name}' to previous version: split test must have at least 2 versions`
    )
  }
  const previousVersion = SplitTestUtils.getVersion(splitTest, versionNumber)
  if (!previousVersion) {
    throw new Errors.NotFoundError(
      `Cannot revert split test with ID '${name}' to version number ${versionNumber}: version not found`
    )
  }
  if (previousVersion.prerequisite) {
    await _assertPrerequisiteValid(previousVersion.prerequisite, name)
  }
  if (await splitTestIsPrerequisite(name)) {
    const eligibility = _evaluateSplitTestPrerequisiteEligibility(
      splitTest,
      previousVersion
    )
    if (!eligibility.eligible) {
      throw new Errors.InvalidError(eligibility.reason)
    }
  }

  // a version always exists here: revert only runs on existing tests
  const lastVersion = SplitTestUtils.getHighestVersion(splitTest)!
  if (
    lastVersion.phase === RELEASE_PHASE &&
    previousVersion.phase !== RELEASE_PHASE
  ) {
    splitTest.forbidReleasePhase = true
  }
  const previousVersionCopy = previousVersion.toObject()
  previousVersionCopy.versionNumber = lastVersion.versionNumber + 1
  previousVersionCopy.createdAt = new Date()
  previousVersionCopy.author = _userObjectId(userId)
  previousVersionCopy.comment = comment

  // restore user count from most recent version of this phase
  const mostRecentVersionOfTargetPhase = splitTest.versions.findLast(
    v => v.phase === previousVersion.phase
  )

  if (mostRecentVersionOfTargetPhase) {
    for (const variant of previousVersionCopy.variants) {
      const correspondingVariant = mostRecentVersionOfTargetPhase.variants.find(
        v => v.name === variant.name
      )
      if (correspondingVariant?.userCount) {
        variant.userCount = correspondingVariant.userCount
      }
    }
  } else {
    for (const variant of previousVersionCopy.variants) {
      if (variant.userCount) {
        variant.userCount = 0
      }
    }
  }

  splitTest.versions.push(previousVersionCopy)
  return _saveSplitTest(splitTest)
}

async function archive(name: string, userId: string) {
  const splitTest = await getSplitTest({ name })
  if (!splitTest) {
    throw new Errors.NotFoundError(
      `Cannot archive split test with ID '${name}': not found`
    )
  }
  if (splitTest.archived) {
    throw new Errors.InvalidError(
      `Split test with ID '${name}' is already archived`
    )
  }
  if (await splitTestIsPrerequisite(name)) {
    throw new Errors.InvalidError(
      `Cannot archive split test with ID '${name}': it is a prerequisite for another active split test`
    )
  }
  splitTest.archived = true
  splitTest.archivedAt = new Date()
  splitTest.archivedBy = _userObjectId(userId)
  return _saveSplitTest(splitTest)
}

async function clearCache() {
  await CacheFlow.reset('split-test')
}

function _checkNewVariantsConfiguration(
  variants: NewVariant[],
  newVariantsConfiguration: VariantConfiguration[],
  analyticsEnabled: boolean
) {
  if (newVariantsConfiguration?.length > 1 && !analyticsEnabled) {
    throw new Errors.InvalidError(
      `Gradual rollouts can only have a single variant`
    )
  }

  const totalRolloutPercentage = _getTotalRolloutPercentage(
    newVariantsConfiguration
  )
  if (totalRolloutPercentage > 100) {
    throw new Errors.InvalidError(
      `Total variants rollout percentage cannot exceed 100`
    )
  }
  for (const variant of variants) {
    const newVariantConfiguration = _.find(newVariantsConfiguration, {
      name: variant.name,
    })
    if (!newVariantConfiguration) {
      throw new Errors.InvalidError(
        `Variant defined in previous version as ${JSON.stringify(
          variant
        )} cannot be removed in new configuration: either set it inactive or create a new split test`
      )
    }
    if (newVariantConfiguration.rolloutPercent < variant.rolloutPercent) {
      throw new Errors.InvalidError(
        `Rollout percentage for variant defined in previous version as ${JSON.stringify(
          variant
        )} cannot be decreased: revert to a previous configuration instead`
      )
    }
    if (variant.userLimit != null) {
      // Existing variant has a user limit - can only increase it
      if (
        newVariantConfiguration.userLimit !== undefined &&
        newVariantConfiguration.userLimit < variant.userLimit
      ) {
        throw new Errors.InvalidError(
          `User limit for variant '${variant.name}' cannot be decreased: revert to a previous configuration instead`
        )
      }
    } else {
      // Existing variant has no user limit - cannot add one
      if (newVariantConfiguration.userLimit !== undefined) {
        throw new Errors.InvalidError(
          `User limit cannot be added to variant '${variant.name}' after creation: user limits can only be set when the split test is created`
        )
      }
    }
  }
}

function _updateVariantsWithNewConfiguration(
  variants: NewVariant[],
  newVariantsConfiguration: VariantConfiguration[]
) {
  let totalRolloutPercentage = _getTotalRolloutPercentage(variants)
  const variantsCopy = _.clone(variants)
  for (const newVariantConfig of newVariantsConfiguration) {
    if (newVariantConfig.rolloutPercent === 0) {
      continue
    }
    const variant = _.find(variantsCopy, { name: newVariantConfig.name })
    if (!variant) {
      const newVariant: NewVariant = {
        name: newVariantConfig.name,
        rolloutPercent: newVariantConfig.rolloutPercent,
        rolloutStripes: [
          {
            start: totalRolloutPercentage,
            end: totalRolloutPercentage + newVariantConfig.rolloutPercent,
          },
        ],
      }
      if (
        newVariantConfig.userLimit &&
        typeof newVariantConfig.userLimit === 'number'
      ) {
        newVariant.userLimit = newVariantConfig.userLimit
        newVariant.userCount = 0
      }
      variantsCopy.push(newVariant)
      totalRolloutPercentage += newVariantConfig.rolloutPercent
    } else if (variant.rolloutPercent < newVariantConfig.rolloutPercent) {
      const newStripeSize =
        newVariantConfig.rolloutPercent - variant.rolloutPercent
      variant.rolloutPercent = newVariantConfig.rolloutPercent
      variant.rolloutStripes.push({
        start: totalRolloutPercentage,
        end: totalRolloutPercentage + newStripeSize,
      })
      totalRolloutPercentage += newStripeSize
    }
    if (
      variant &&
      newVariantConfig.userLimit !== undefined &&
      variant.userLimit != null &&
      newVariantConfig.userLimit >= variant.userLimit
    ) {
      variant.userLimit = newVariantConfig.userLimit
    }
    if (variant?.userLimit && !variant.userCount) {
      variant.userCount = 0
    }
  }
  return variantsCopy
}

async function _checkCustomerIoSplitTestLimit(splitTestId: ObjectId) {
  const count = await SplitTest.countDocuments({
    _id: { $ne: splitTestId },
    customerIoEnabled: true,
    archived: { $ne: true },
  })
  if (count >= MAX_CUSTOMER_IO_SPLIT_TESTS) {
    throw new Errors.InvalidError(
      `Cannot send more than ${MAX_CUSTOMER_IO_SPLIT_TESTS} split tests to customer.io: disable another split test first`
    )
  }
}

function _getTotalRolloutPercentage(variants: { rolloutPercent: number }[]) {
  return _.sumBy(variants, 'rolloutPercent')
}

async function _saveSplitTest(splitTest: SplitTestDoc) {
  try {
    const savedSplitTest = await splitTest.save()
    await savedSplitTest.populate('archivedBy', [
      'email',
      'first_name',
      'last_name',
    ])
    await savedSplitTest.populate('versions.author', [
      'email',
      'first_name',
      'last_name',
    ])
    return savedSplitTest.toObject()
  } catch (error) {
    throw OError.tag(error, 'Failed to save split test', {
      splitTest: JSON.stringify(splitTest),
    })
  }
}

/*
 * As this is only used for utility in local dev environment (and the test
 * suites), we should make sure this isn't run in any other deployment
 * environment.
 */
function _checkEnvIsSafe(operation: 'delete' | 'replace' | 'merge') {
  if (!Settings.isDevEnv && !Settings.isCI) {
    throw new Errors.ForbiddenError(
      `Attempted to ${operation} all feature flags outside of local env`
    )
  }
}

async function _deleteSplitTests() {
  _checkEnvIsSafe('delete')
  let deleted

  try {
    deleted = await SplitTest.deleteMany({}).exec()
  } catch (_error) {
    throw new OError('Failed to delete all split tests')
  }

  if (!deleted.acknowledged) {
    throw new OError('Error deleting split tests, split tests have not updated')
  }
}

function _mergeFlags<T extends { name: string }, U extends { name: string }>(
  incomingTests: T[],
  baseTests: U[]
): (T | U)[] {
  // copy all base versions
  const mergedSet: (T | U)[] = baseTests.map(test => test)
  for (const inTest of incomingTests) {
    // since name is a unique key, we can use it to compare
    const newFeatureFlag = !mergedSet.some(bTest => bTest.name === inTest.name)
    // only add new feature flags, instead of overwriting ones in baseTests, meaning baseTests take precendence
    if (newFeatureFlag) {
      mergedSet.push(inTest)
    }
  }
  return mergedSet
}

export default {
  getSplitTest,
  getSplitTests,
  getEligiblePrerequisiteNames,
  getPrerequisiteDependents,
  getRuntimeTests,
  splitTestIsPrerequisite,
  createSplitTest,
  updateSplitTestConfig,
  updateSplitTestInfo,
  updateSplitTestBadgeInfo,
  switchToNextPhase,
  revertToPreviousVersion,
  archive,
  replaceSplitTests,
  mergeSplitTests,
  clearCache,
}
