// @ts-check
import Metrics from '@overleaf/metrics'
import UserUpdater from '../User/UserUpdater.mjs'
import AnalyticsManager from '../Analytics/AnalyticsManager.mjs'
import LocalsHelper from './LocalsHelper.mts'
import crypto from 'node:crypto'
import _ from 'lodash'
import { callbackify } from 'node:util'
import SplitTestCache from './SplitTestCache.mts'
import { SplitTest } from '../../models/SplitTest.mts'
import Features from '../../infrastructure/Features.mjs'
import Modules from '../../infrastructure/Modules.mjs'
import SplitTestUtils from './SplitTestUtils.mts'
import Settings from '@overleaf/settings'
import SessionManager from '../Authentication/SessionManager.mjs'
import logger from '@overleaf/logger'
import SplitTestSessionHandler from './SplitTestSessionHandler.mts'
import SplitTestUserGetter from './SplitTestUserGetter.mts'
import SplitTestAssignmentContext from './SplitTestAssignmentContext.mts'
import { getRawReqInput } from '../../infrastructure/Validation.mjs'

/**
 * @import { Assignment, SplitTestAssignment, SplitTestObject, SplitTestVariant, SplitTestVersion } from "./types"
 * @import { SplitTestUser } from "./SplitTestUserGetter.mts"
 * @import { Request, Response } from "express"
 */

const DEFAULT_VARIANT = 'default'
const ALPHA_PHASE = 'alpha'
const LABS_PHASE = 'labs'
const BETA_PHASE = 'beta'
const RELEASE_PHASE = 'release'
const DEFAULT_ASSIGNMENT = {
  variant: DEFAULT_VARIANT,
  metadata: {},
}

// Assignment writes are fired and forgotten: nothing in a request depends on
// them having landed. They are tracked here only so that tests can await them
// instead of racing, via _flushPendingAssignments() below.
const pendingAssignments = new Set()

/**
 *
 * @param {Promise<unknown>} promise
 * @param {Record<string, unknown>} logContext
 */
function _recordInBackground(promise, logContext) {
  pendingAssignments.add(promise)
  promise
    .catch(err => {
      logger.warn(
        { err, ...logContext },
        'failed to record split test assignment'
      )
    })
    .finally(() => pendingAssignments.delete(promise))
}

/**
 * Await every in-flight assignment write.
 *
 * For tests only. Assignments are recorded in the background, so a test that
 * asserts on the persisted assignment (or on a variant user count) has to await
 * this first, after the getAssignment call it expects to have triggered a write.
 */
async function _flushPendingAssignments() {
  while (pendingAssignments.size > 0) {
    await Promise.allSettled([...pendingAssignments])
  }
}

/**
 * Get the assignment of a user to a split test and store it in the response locals context
 *
 * @example
 * // Assign user and record an event
 *
 * const assignment = await SplitTestHandler.promises.getAssignment(req, res, 'example-project')
 * if (assignment.variant === 'awesome-new-version') {
 *   // execute my awesome change
 * }
 * else {
 *   // execute the default behaviour (control group)
 * }
 *
 * @param {Request} req the request
 * @param {Response} res the Express response object
 * @param {string} splitTestName the unique name of the split test
 * @param {Object} [options]
 * @param {boolean} [options.includeReferer] For ajax requests and downloads include the split test overrides of the page
 * @param {boolean} [options.ignoreOverrides] Ignore query-string variant overrides (e.g. for backend gating where the user must not be able to force a variant)
 * @returns {Promise<Assignment>}
 */
async function getAssignment(
  req,
  res,
  splitTestName,
  { includeReferer = false, ignoreOverrides = false } = {}
) {
  let assignment

  try {
    if (!Features.hasFeature('saas')) {
      assignment = _getNonSaasAssignment(splitTestName)
    } else {
      await _loadSplitTestInfoInLocals(res.locals, splitTestName, req.session)

      if (!ignoreOverrides) {
        // query keys are caller-supplied and dynamic (one per split test
        // name), so this is read raw rather than by name (case 1: verbatim
        // forwarding)
        let query = getRawReqInput(req).query || {}
        if (includeReferer && req.headers.referer) {
          // Pick up the query of the top-level page, i.e. what's in the browsers address bar, from ajax requests.
          // E.g. /project/:id?split-test=foo -> ajax /project/:id/compile should see split-test=foo.
          // E.g. /project/:id?split-test=foo -> redirect /project/:id/download/zip should see split-test=foo.
          try {
            const u = new URL(req.headers.referer, Settings.siteUrl)
            query = {
              ...Object.fromEntries(u.searchParams.entries()),
              ...query,
            }
          } catch { /* empty */}
        }

        // Check the query string for an override, ignoring an invalid value
        const queryVariant = query[splitTestName]
        if (queryVariant) {
          const variants = await _getVariantNames(splitTestName)
          if (variants.includes(queryVariant)) {
            assignment = {
              variant: queryVariant,
              metadata: {},
            }
          }
        }
      }

      if (!assignment) {
        assignment = await _getAssignment(
          SplitTestAssignmentContext.fromRequest(req, splitTestName)
        )
        SplitTestSessionHandler.collectSessionStats(req.session)
      }
    }
  } catch (error) {
    logger.error({ err: error }, 'Failed to get split test assignment')
    assignment = DEFAULT_ASSIGNMENT
  }

  LocalsHelper.setSplitTestVariant(
    res.locals,
    splitTestName,
    assignment.variant
  )

  return assignment
}

/**
 * Get the assignment of a user to a split test by their user ID.
 *
 * Warning: this does not support query parameters override, nor makes the assignment and split test info available to
 * the frontend through locals. Wherever possible, `getAssignment` should be used instead.
 *
 * @param {string} userId the user ID
 * @param {string} splitTestName the unique name of the split test
 * @returns {Promise<Assignment>}
 */
async function getAssignmentForUser(userId, splitTestName) {
  try {
    if (!Features.hasFeature('saas')) {
      return _getNonSaasAssignment(splitTestName)
    }

    return await _getAssignment(
      await SplitTestAssignmentContext.forUserId(userId, splitTestName)
    )
  } catch (error) {
    logger.error({ err: error }, 'Failed to get split test assignment for user')
    return DEFAULT_ASSIGNMENT
  }
}

/**
 * Get the assignment of a user to a split test from an already-fetched mongo user.
 *
 * The user must include all the relevant fields. Unless you fetch the full user record,
 * build your projection with `getProjectionForMongoUser(splitTestName)`.
 *
 * @param {SplitTestUser} user an already-fetched mongo user
 * @param {string} splitTestName the unique name of the split test
 * @returns {Promise<Assignment>}
 */
async function getAssignmentForMongoUser(user, splitTestName) {
  // throws outside the try/catch: a projection bug must not degrade silently
  const ctx = SplitTestAssignmentContext.fromMongoUser(user, splitTestName)
  try {
    return await _getAssignment(ctx)
  } catch (error) {
    logger.error({ err: error }, 'Failed to get split test assignment for user')
    return DEFAULT_ASSIGNMENT
  }
}

/**
 * @param {string} splitTestName
 * @returns {Promise<object>} a mongo projection
 */
async function getProjectionForMongoUser(splitTestName) {
  const splitTest = await _getSplitTest(splitTestName)
  const prerequisiteName =
    SplitTestUtils.getHighestVersion(splitTest)?.prerequisite
  const splitTestNames = [splitTestName]
  if (prerequisiteName) {
    splitTestNames.push(prerequisiteName)
  }
  return SplitTestUserGetter._getProjection(splitTestNames)
}

/**
 * Returns true if user has already been explicitly assigned to a variant.
 * This will be false if the user **would** be assigned when calling getAssignment but hasn't yet.
 *
 * @param {Request} req express request
 * @param {string} userId the user ID
 * @param {string} splitTestName the unique name of the split test
 * @param {string} variant variant name to check
 * @param {boolean} ignoreVersion users explicitly assigned to a previous version should be treated as if assigned to latest version
 */
async function _hasUserBeenAssignedToVariant(
  req,
  userId,
  splitTestName,
  variant,
  ignoreVersion = false
) {
  try {
    const { session = {} } = req
    // same dynamic caller-supplied key as getAssignment() above (case 1:
    // verbatim forwarding)
    const { query } = getRawReqInput(req)

    const splitTest = await _getSplitTest(splitTestName)
    const currentVersion = SplitTestUtils.getHighestVersion(splitTest)

    if (!userId || !currentVersion?.active) {
      return false
    }

    // Check the query string for an override, ignoring an invalid value
    const queryVariant = query[splitTestName]
    if (queryVariant === variant) {
      const variants = await _getVariantNames(splitTestName)
      if (variants.includes(queryVariant)) {
        return true
      }
    }

    // Allow dev toolbar and session cache to override assignment from DB
    if (Settings.devToolbar.enabled) {
      const override = session?.splitTestOverrides?.[splitTestName]
      if (override === variant) {
        return true
      }
    }

    const canUseSessionCache = session && SessionManager.isUserLoggedIn(session)
    if (canUseSessionCache) {
      const cachedVariant = SplitTestSessionHandler.getCachedVariant(
        session,
        splitTestName,
        currentVersion
      )
      if (cachedVariant === variant) {
        return true
      }
    }

    // get variant from db, including explicit assignments from previous versions if requested
    const assignments = await _getActiveAssignmentsForUser(
      userId,
      true,
      ignoreVersion
    )
    const testAssignment = assignments[splitTestName]

    if (!testAssignment || !testAssignment.assignedAt) {
      return false
    }

    // if variant matches and we can use cache, we should persist it in cache
    if (testAssignment.variantName === variant && testAssignment.assignedAt) {
      if (canUseSessionCache) {
        SplitTestSessionHandler.setVariantInCache({
          session,
          splitTestName,
          currentVersion,
          selectedVariantName: variant,
          activeForUser: true,
        })
      }
      return true
    }
  } catch (error) {
    logger.error({ err: error }, 'Failed to get split test assignment for user')
    return false
  }
}

/**
 * Get a mapping of the active split test assignments for the given user
 * @param {string} userId the ID of the user for whom to get active assignments
 * @param {boolean} [removeArchived] whether to remove archived split tests from the results
 * @param {boolean} [ignoreVersion] whether to ignore the version when fetching assignments
 * @returns {Promise<Record<string, SplitTestAssignment>>}
 */
async function _getActiveAssignmentsForUser(
  userId,
  removeArchived = false,
  ignoreVersion = false
) {
  if (!Features.hasFeature('saas')) {
    return {}
  }

  const user = await SplitTestUserGetter.promises.getUser(
    userId,
    null,
    'getActiveAssignmentsForUser'
  )
  if (user == null) {
    return {}
  }

  return getActiveAssignmentsForMongoUser(user, removeArchived, ignoreVersion)
}

/**
 * Get a mapping of the active split test assignments from an already-fetched mongo user, avoiding a re-fetch. This should be the full user record.
 * @param {SplitTestUser} user
 * @param {boolean} removeArchived
 * @param {boolean} ignoreVersion
 * @returns {Promise<Record<string, SplitTestAssignment>>}
 */
async function getActiveAssignmentsForMongoUser(
  user,
  removeArchived = false,
  ignoreVersion = false
) {
  if (!Features.hasFeature('saas')) {
    return {}
  }

  // throws early. splitTestName is null: this is the full record, reused
  // across every split test below.
  const { analyticsId } = SplitTestAssignmentContext.fromMongoUser(user, null)

  const splitTests = (await SplitTestCache.get('')).values()
  /** @type {Record<string, SplitTestAssignment>} */
  const assignments = {}
  for (const splitTest of splitTests) {
    if (!splitTest.versions[splitTest.versions.length - 1].active) continue
    if (removeArchived && splitTest.archived) continue
    const metadata = await _getAssignmentMetadata(analyticsId, user, splitTest)
    if (metadata.activeForUser) {
      const { selectedVariantName, phase, versionNumber } = metadata
      /** @type {SplitTestAssignment} */
      const assignment = {
        variantName: selectedVariantName,
        versionNumber,
        phase,
      }
      const userAssignments = user.splitTests?.[splitTest.name]
      if (Array.isArray(userAssignments)) {
        let userAssignment
        if (!ignoreVersion) {
          userAssignment = userAssignments.find(
            x => x.versionNumber === versionNumber
          )
        } else {
          userAssignment = userAssignments[0]
        }
        if (userAssignment) {
          assignment.assignedAt = userAssignment.assignedAt
        }
      }
      assignments[splitTest.name] = assignment
    }
  }
  return assignments
}

/**
 * Performs a one-time assignment that is not recorded nor reproducible.
 * To be used only in cases where we need random assignments that are independent of a user or session.
 * If the test is in alpha or beta phase, always returns the default variant.
 * @param {string} splitTestName
 * @returns {Promise<Assignment>}
 */
async function _getOneTimeAssignment(splitTestName) {
  try {
    if (!Features.hasFeature('saas')) {
      return _getNonSaasAssignment(splitTestName)
    }

    const splitTest = await _getSplitTest(splitTestName)
    if (!splitTest) {
      return DEFAULT_ASSIGNMENT
    }
    const currentVersion = SplitTestUtils.getHighestVersion(splitTest)
    if (!currentVersion) {
      return DEFAULT_ASSIGNMENT
    }

    if (currentVersion.phase !== RELEASE_PHASE) {
      return DEFAULT_ASSIGNMENT
    }

    const randomUUID = crypto.randomUUID()
    const metadata = await _getAssignmentMetadata(
      randomUUID,
      undefined,
      splitTest
    )
    if (!metadata.activeForUser) {
      return DEFAULT_ASSIGNMENT
    }
    const { selectedVariantName } = metadata
    return _makeAssignment({
      variant: selectedVariantName,
      currentVersion,
      isFirstNonDefaultAssignment:
        selectedVariantName !== DEFAULT_VARIANT && _isSplitTest(splitTest),
    })
  } catch (error) {
    logger.error({ err: error }, 'Failed to get one time split test assignment')
    return DEFAULT_ASSIGNMENT
  }
}

/**
 * Checks if a feature flag is enabled for a specific user
 *
 * Retrieves the feature flag assignment for a user and determines if the assigned variant is 'enabled'
 *
 * @param {Request} req the request
 * @param {Response} res the Express response object
 * @param {string} splitTestName - The unique name of the feature flag
 * @param {Object} options
 * @param {boolean} options.includeReferer For ajax requests and downloads include the split test overrides of the page
 * @returns {Promise<boolean>} True if the user's assigned variant is 'enabled', false otherwise
 */
async function featureFlagEnabled(
  req,
  res,
  splitTestName,
  { includeReferer = false } = { includeReferer: false }
) {
  const { variant } = await getAssignment(req, res, splitTestName, {
    includeReferer,
  })
  return variant === 'enabled'
}

/**
 * Checks if a feature flag is enabled for a specific user
 *
 * Retrieves the feature flag assignment for a user and determines if the assigned variant is 'enabled'
 *
 * @param {string} userId - The ID of the user to check the feature flag for
 * @param {string} splitTestName - The unique name of the feature flag
 * @returns {Promise<boolean>} True if the user's assigned variant is 'enabled', false otherwise
 */
async function featureFlagEnabledForUser(userId, splitTestName) {
  const { variant } = await getAssignmentForUser(userId, splitTestName)
  return variant === 'enabled'
}

/**
 * Checks if a feature flag is enabled from an already-fetched mongo user
 *
 * See getAssignmentForMongoUser for details on the user.
 *
 * @param {SplitTestUser} user an already-fetched mongo user
 * @param {string} splitTestName - The unique name of the feature flag
 * @returns {Promise<boolean>} True if the user's assigned variant is 'enabled', false otherwise
 */
async function featureFlagEnabledForMongoUser(user, splitTestName) {
  const { variant } = await getAssignmentForMongoUser(user, splitTestName)
  return variant === 'enabled'
}

/**
 * Returns an array of valid variant names for the given split test, including default
 *
 * @param {string} splitTestName
 * @returns {Promise<string[]>}
 * @private
 */
async function _getVariantNames(splitTestName) {
  const splitTest = await _getSplitTest(splitTestName)
  const currentVersion = SplitTestUtils.getHighestVersion(splitTest)
  if (currentVersion?.active) {
    return currentVersion.variants.map(v => v.name).concat([DEFAULT_VARIANT])
  } else {
    return [DEFAULT_VARIANT]
  }
}

/**
 *
 * @param {SplitTestAssignmentContext} ctx
 * @returns {Promise<Assignment>} The assignment object
 */
async function _getAssignment(ctx) {
  const { splitTestName, session, userId } = ctx

  if (!splitTestName) {
    throw new Error('splitTestName is required')
  }

  if (!Features.hasFeature('saas')) {
    return _getNonSaasAssignment(splitTestName)
  }

  if (!ctx.analyticsId && !userId) {
    return DEFAULT_ASSIGNMENT
  }

  const splitTest = await _getSplitTest(splitTestName)
  const currentVersion = SplitTestUtils.getHighestVersion(splitTest)

  if (Settings.devToolbar.enabled && currentVersion) {
    const override = session?.splitTestOverrides?.[splitTestName]
    if (override) {
      return _makeAssignment({ variant: override, currentVersion })
    }
  }

  if (!splitTest || !currentVersion?.active) {
    return DEFAULT_ASSIGNMENT
  }

  let prerequisiteVersionNumber
  if (currentVersion.prerequisite) {
    const prerequisite = await _getSplitTest(currentVersion.prerequisite)
    prerequisiteVersionNumber =
      SplitTestUtils.getHighestVersion(prerequisite)?.versionNumber
  }

  // Do not cache assignments for anonymous users. All the context for their assignments is in the session:
  // They cannot be part of the alpha or beta program, and they will use their analyticsId for assignments.
  const canUseSessionCache = ctx.canUseSessionCache
  if (session && !canUseSessionCache) {
    // Purge the existing cache
    delete session.cachedSplitTestAssignments
  }

  if (canUseSessionCache) {
    const cachedVariant = SplitTestSessionHandler.getCachedVariant(
      session,
      splitTest.name,
      currentVersion,
      prerequisiteVersionNumber
    )

    if (cachedVariant) {
      // The cache key already accounts for the prerequisite's version.
      Metrics.inc('split_test_get_assignment_source', 1, { status: 'cache' })
      const isTombstone =
        cachedVariant ===
        SplitTestSessionHandler.CACHE_TOMBSTONE_SPLIT_TEST_NOT_ACTIVE_FOR_USER
      if (isTombstone) {
        return DEFAULT_ASSIGNMENT
      } else {
        return _makeAssignment({
          variant: cachedVariant,
          currentVersion,
          isFirstNonDefaultAssignment: false,
        })
      }
    }
  }

  // the label is read off the context rather than derived here: loadUser()
  // memoizes, so "was a user passed in?" is no longer answerable at this point
  Metrics.inc('split_test_get_assignment_source', 1, {
    status: ctx.userSource,
  })

  const user = await ctx.loadUser(`_getAssignment:${splitTestName}`)
  const metadata = await _getAssignmentMetadata(
    ctx.analyticsId,
    user,
    splitTest,
    session
  )

  if (canUseSessionCache) {
    SplitTestSessionHandler.setVariantInCache({
      session,
      splitTestName,
      currentVersion,
      prerequisiteVersionNumber,
      selectedVariantName: metadata.activeForUser
        ? metadata.selectedVariantName
        : undefined,
      activeForUser: metadata.activeForUser,
    })
  }

  // Any prerequisite gets the same side effects applied.
  if (metadata.prerequisite) {
    await _applyAssignmentSideEffects(
      ctx,
      metadata.prerequisite.splitTest,
      metadata.prerequisite.metadata
    )
  }

  if (metadata.activeForUser) {
    const { selectedVariantName } = metadata

    await _applyAssignmentSideEffects(ctx, splitTest, metadata)

    let isFirstNonDefaultAssignment
    if (userId) {
      isFirstNonDefaultAssignment = metadata.isFirstNonDefaultAssignment
    } else {
      const assignments =
        await SplitTestSessionHandler.promises.getAssignments(session)
      isFirstNonDefaultAssignment = !assignments?.[splitTestName]
    }

    return _makeAssignment({
      variant: selectedVariantName,
      currentVersion,
      isFirstNonDefaultAssignment,
    })
  }

  return DEFAULT_ASSIGNMENT
}

/**
 * @typedef {object} ActiveAssignmentMetadata
 * @property {true} activeForUser
 * @property {string} selectedVariantName
 * @property {SplitTestVersion['phase']} phase
 * @property {number} versionNumber
 * @property {boolean} isFirstNonDefaultAssignment
 * @property {{splitTest: SplitTestObject, metadata: ActiveAssignmentMetadata} | undefined} [prerequisite]
 */

/**
 * Apply the side effects of an active assignment.
 *
 * @param {SplitTestAssignmentContext} ctx
 * @param {SplitTestObject} splitTest
 * @param {ActiveAssignmentMetadata} metadata
 */
async function _applyAssignmentSideEffects(ctx, splitTest, metadata) {
  const { userId, session } = ctx
  const { selectedVariantName, phase, versionNumber } = metadata
  const splitTestName = splitTest.name
  const hasUserLimit = _currentVersionHasUserLimit(splitTest)

  if (_isSplitTest(splitTest) || hasUserLimit) {
    // if the user is logged in, persist the assignment (and increment user count if needed)
    if (userId) {
      _recordInBackground(
        _recordAssignment(ctx, splitTest, {
          phase,
          versionNumber,
          variantName: selectedVariantName,
        }),
        {
          userId,
          splitTestName,
          phase,
          versionNumber,
          variantName: selectedVariantName,
        }
      )
    }
    // otherwise this is an anonymous user, we store assignments in session to persist them on registration
    else if (_isSplitTest(splitTest)) {
      await SplitTestSessionHandler.promises.appendAssignment(session, {
        splitTestId: splitTest._id,
        splitTestName,
        versionNumber,
        variantName: selectedVariantName,
        assignedAt: new Date(),
      })
    }

    if (_isSplitTest(splitTest)) {
      const effectiveAnalyticsId =
        ctx.user?.analyticsId || ctx.analyticsId || userId
      AnalyticsManager.setUserPropertyForAnalyticsId(
        effectiveAnalyticsId,
        `split-test-${splitTestName}-${versionNumber}`,
        selectedVariantName
      ).catch(err => {
        logger.warn(
          {
            err,
            analyticsId: effectiveAnalyticsId,
            splitTest: splitTestName,
            versionNumber,
            variant: selectedVariantName,
          },
          'failed to set user property for analytics id'
        )
      })
    }
  }
}

/**
 * Resolve whether a prerequisite is satisfied, and its own metadata.
 *
 * @param {string} prerequisiteName
 * @param {object} options
 * @param {string | undefined} options.analyticsId
 * @param {SplitTestUser | undefined} options.user
 * @param {Request['session'] | undefined} options.session
 * @returns {Promise<{enabled: boolean, splitTest?: SplitTestObject, metadata?: ActiveAssignmentMetadata}>}
 */
async function _getPrerequisiteMetadata(
  prerequisiteName,
  { analyticsId, user, session }
) {
  /** @param {'override' | 'missing_or_inactive' | 'satisfied' | 'blocked'} outcome */
  const recordOutcome = outcome =>
    Metrics.inc('split_test_prerequisite', 1, {
      prerequisite: prerequisiteName,
      outcome,
    })

  const splitTest = await _getSplitTest(prerequisiteName)
  const currentVersion = SplitTestUtils.getHighestVersion(splitTest)

  if (Settings.devToolbar.enabled && currentVersion) {
    const override = session?.splitTestOverrides?.[prerequisiteName]
    if (override) {
      recordOutcome('override')
      return {
        enabled: override === 'enabled',
      }
    }
  }

  if (!splitTest || !currentVersion?.active) {
    // The split test doesn't exist or is not active, so we treat the prerequisite as satisfied.
    logger.warn(
      { analyticsId, prerequisiteName, found: Boolean(splitTest) },
      'Prerequisite split test not found or inactive'
    )
    recordOutcome('missing_or_inactive')
    return { enabled: true }
  }
  const metadata = await _getAssignmentMetadata(
    analyticsId,
    user,
    splitTest,
    session
  )
  const enabled =
    metadata.activeForUser && metadata.selectedVariantName === 'enabled'
  recordOutcome(enabled ? 'satisfied' : 'blocked')
  return {
    enabled,
    splitTest,
    metadata: metadata.activeForUser ? metadata : undefined,
  }
}

/**
 *
 * @param {string | undefined} analyticsId
 * @param {SplitTestUser | undefined} user
 * @param {SplitTestObject} splitTest
 * @param {Request['session'] | undefined} [session]
 * @returns {Promise<ActiveAssignmentMetadata | {activeForUser: false, prerequisite?: {splitTest: SplitTestObject, metadata: ActiveAssignmentMetadata}}>}
 */
async function _getAssignmentMetadata(analyticsId, user, splitTest, session) {
  const currentVersion = SplitTestUtils.getHighestVersion(splitTest)
  if (!currentVersion) {
    return { activeForUser: false }
  }
  const versionNumber = currentVersion.versionNumber
  const phase = currentVersion.phase

  /** @type {{splitTest: SplitTestObject, metadata: ActiveAssignmentMetadata} | undefined} */
  let prerequisite
  if (currentVersion?.prerequisite) {
    const prerequisiteResult = await _getPrerequisiteMetadata(
      currentVersion.prerequisite,
      { analyticsId, session, user }
    )
    if (prerequisiteResult.splitTest && prerequisiteResult.metadata) {
      prerequisite = {
        splitTest: prerequisiteResult.splitTest,
        metadata: prerequisiteResult.metadata,
      }
    }
    if (!prerequisiteResult.enabled) {
      return {
        activeForUser: false,
        ...(prerequisite ? { prerequisite } : {}),
      }
    }
  }

  /** @param {ActiveAssignmentMetadata|{activeForUser: false}} result */
  const withPrerequisite = result =>
    prerequisite ? { ...result, prerequisite } : result

  // For continuity on phase rollout for gradual rollouts, we keep all users from the previous phase enrolled to the variant.
  // In beta, all alpha and labs users are cohorted to the variant, and the same in release phase all alpha, labs & beta users.
  if (
    _isGradualRollout(splitTest) &&
    ((phase === BETA_PHASE && user?.alphaProgram) ||
      (phase === RELEASE_PHASE &&
        (user?.alphaProgram ||
          user?.betaProgram ||
          (user?.labsProgram &&
            user?.labsExperiments?.includes(splitTest.name)))))
  ) {
    return withPrerequisite({
      activeForUser: true,
      selectedVariantName: currentVersion.variants[0].name,
      phase,
      versionNumber,
      isFirstNonDefaultAssignment: false,
    })
  }

  // Labs phase: user must be in labs program AND have opted into this experiment.
  // The userCount/userLimit check is enforced at enrollment time (see
  // incrementLabsVariantCounterIfBelowLimit), so we trust the enrollment here.
  if (phase === LABS_PHASE) {
    if (user?.labsProgram && user?.labsExperiments?.includes(splitTest.name)) {
      const selectedVariant = currentVersion.variants[0]
      const selectedVariantName = selectedVariant.name

      return withPrerequisite({
        activeForUser: true,
        selectedVariantName,
        phase,
        versionNumber,
        isFirstNonDefaultAssignment: false,
      })
    }
    return withPrerequisite({
      activeForUser: false,
    })
  }

  if (
    (phase === ALPHA_PHASE && !user?.alphaProgram) ||
    (phase === BETA_PHASE && !user?.betaProgram)
  ) {
    return withPrerequisite({
      activeForUser: false,
    })
  }

  const userId = user?._id.toString()
  const percentile = getPercentile(analyticsId || userId, splitTest.name, phase)
  let selectedVariantName =
    _getVariantFromPercentile(currentVersion.variants, percentile) ||
    DEFAULT_VARIANT

  // Some variants may have a limit on the number of users that can be assigned
  if (selectedVariantName !== DEFAULT_VARIANT) {
    const selectedVariant = currentVersion.variants.find(
      variant => variant.name === selectedVariantName
    )
    const userLimit = selectedVariant?.userLimit

    if (userLimit && typeof userLimit === 'number') {
      const userAssignments = user?.splitTests?.[splitTest.name]
      const existingAssignment = Array.isArray(userAssignments)
        ? userAssignments.find(
            assignment =>
              assignment.phase === phase &&
              assignment.variantName === selectedVariantName
          )
        : null

      if (!existingAssignment) {
        const currentCount = selectedVariant.userCount ?? 0

        if (currentCount >= userLimit) {
          selectedVariantName = DEFAULT_VARIANT
        }
      }
    }
  }
  const existingAssignments = user?.splitTests?.[splitTest.name]
  return withPrerequisite({
    activeForUser: true,
    selectedVariantName,
    phase,
    versionNumber,
    isFirstNonDefaultAssignment:
      selectedVariantName !== DEFAULT_VARIANT &&
      _isSplitTest(splitTest) &&
      (!Array.isArray(existingAssignments) ||
        !existingAssignments.some(
          assignment => assignment.variantName !== DEFAULT_VARIANT
        )),
  })
}

/**
 *
 * @param {string | undefined} analyticsId
 * @param {string} splitTestName
 * @param {string} splitTestPhase
 * @returns {number}
 */
function getPercentile(analyticsId, splitTestName, splitTestPhase) {
  const hash = crypto
    .createHash('md5')
    .update(analyticsId + splitTestName + splitTestPhase)
    .digest('hex')
  const hashPrefix = hash.substr(0, 8)
  return Math.floor(
    ((parseInt(hashPrefix, 16) % 0xffffffff) / 0xffffffff) * 100
  )
}

/**
 *
 * @param {Request['session']} session
 * @param {string} splitTestName
 * @param {string} variantName
 * @returns {void}
 */
function setOverrideInSession(session, splitTestName, variantName) {
  if (!Settings.devToolbar.enabled) {
    return
  }
  if (!session.splitTestOverrides) {
    session.splitTestOverrides = {}
  }
  session.splitTestOverrides[splitTestName] = variantName
}

/**
 *
 * @param {Request['session']} session
 * @returns {void}
 */
function clearOverridesInSession(session) {
  delete session.splitTestOverrides
}

/**
 * @param {SplitTestVariant[]} variants
 * @param {number} percentile
 * @returns {string | undefined}
 */
function _getVariantFromPercentile(variants, percentile) {
  for (const variant of variants) {
    for (const stripe of variant.rolloutStripes) {
      if (percentile >= stripe.start && percentile < stripe.end) {
        return variant.name
      }
    }
  }
}

/**
 * @param {SplitTestAssignmentContext} ctx
 * @param {SplitTestObject} splitTest
 * @param {object} details
 * @param {string} details.phase
 * @param {number} details.versionNumber
 * @param {string} details.variantName
 */
async function _recordAssignment(
  ctx,
  splitTest,
  { phase, versionNumber, variantName }
) {
  const { userId } = ctx
  const splitTestName = splitTest.name
  const persistedAssignment = {
    variantName,
    versionNumber,
    phase,
    assignedAt: new Date(),
  }
  const user = await ctx.loadUser(`_recordAssignment:${splitTestName}`)
  if (user) {
    const assignedSplitTests = user.splitTests || []
    const assignmentLog = assignedSplitTests[splitTestName] || []
    const existingAssignment = _.find(assignmentLog, { versionNumber })
    if (!existingAssignment) {
      const shouldIncrementCounter = await _shouldIncrementVariantCounter(
        splitTest,
        { variantName, phase, user }
      )

      /** @type {Promise<unknown>[]} */
      const updatePromises = [
        UserUpdater.promises.updateUser(userId, {
          $addToSet: {
            [`splitTests.${splitTestName}`]: persistedAssignment,
          },
        }),
      ]

      if (shouldIncrementCounter) {
        updatePromises.push(
          _incrementVariantCounter(splitTestName, variantName, versionNumber)
        )
      }

      await Promise.all(updatePromises)
    }
  }
}

/**
 * Check if the variant counter should be incremented for this assignment
 * Only increment for tests with user limits and when user hasn't been assigned to this variant in this phase before
 * @param {SplitTestObject} splitTest
 * @param {object} details
 * @param {string} details.variantName - The name of the variant
 * @param {string} details.phase - The phase of the split test
 * @param {SplitTestUser | undefined} details.user - The user object
 * @returns {Promise<boolean>} Whether the counter should be incremented
 */
async function _shouldIncrementVariantCounter(
  splitTest,
  { variantName, phase, user }
) {
  if (variantName === DEFAULT_VARIANT) {
    return false
  }

  // Labs variant counters are managed at enrollment/unenrollment time,
  // not at assignment time.
  if (phase === LABS_PHASE) {
    return false
  }

  const currentVersion = SplitTestUtils.getHighestVersion(splitTest)
  if (!currentVersion) {
    return false
  }

  const variant = currentVersion.variants.find(v => v.name === variantName)
  const hasUserLimit =
    variant?.userLimit && typeof variant.userLimit === 'number'

  if (!hasUserLimit) {
    return false
  }

  const userAssignments = user?.splitTests?.[splitTest.name]
  const existingPhaseAssignment = Array.isArray(userAssignments)
    ? userAssignments.find(
        assignment =>
          assignment.phase === phase && assignment.variantName === variantName
      )
    : null

  // Only increment if user hasn't been assigned to this variant in this phase before
  return !existingPhaseAssignment
}

/**
 * @param {object} options
 * @param {string} options.variant
 * @param {SplitTestVersion} options.currentVersion
 * @param {boolean} [options.isFirstNonDefaultAssignment]
 * @returns {Assignment} The assignment object
 */
function _makeAssignment({
  variant,
  currentVersion,
  isFirstNonDefaultAssignment,
}) {
  return {
    variant,
    metadata: {
      phase: currentVersion.phase,
      versionNumber: currentVersion.versionNumber,
      isFirstNonDefaultAssignment,
    },
  }
}

/**
 *
 * @param {Response['locals']} locals
 * @param {string} splitTestName
 * @param {Request['session']} session
 * @returns
 */
async function _loadSplitTestInfoInLocals(locals, splitTestName, session) {
  const splitTest = await _getSplitTest(splitTestName)
  if (splitTest) {
    const override = session?.splitTestOverrides?.[splitTestName]

    const currentVersion = SplitTestUtils.getHighestVersion(splitTest)
    if (!currentVersion) {
      return
    }
    if (!currentVersion.active && !Settings.devToolbar.enabled) {
      return
    }

    const phase = currentVersion.phase
    /** @type {Record<string, unknown>} */
    const info = {
      phase,
      badgeInfo: splitTest.badgeInfo?.[phase],
    }

    if (
      phase === 'labs' &&
      (await userMeetsLabsRequirements(splitTest, session))
    ) {
      const variant = currentVersion.variants?.[0]
      info.labsDetails = {
        title: splitTest.labsTitle || '',
        description: splitTest.labsDescription || '',
        icon: splitTest.labsIcon || '',
        surveyLink: splitTest.badgeInfo?.labs?.url || '',
        successNotification: {
          content: splitTest.labsSuccessNotification?.content || '',
          buttonLabel: splitTest.labsSuccessNotification?.buttonLabel || '',
          buttonUrl: splitTest.labsSuccessNotification?.buttonUrl || '',
        },
        isFull: SplitTestUtils.isExperimentFull(variant),
        versionCreatedAt:
          currentVersion.createdAt instanceof Date
            ? currentVersion.createdAt.toISOString()
            : currentVersion.createdAt,
      }
    }

    if (Settings.devToolbar.enabled) {
      info.active = currentVersion.active
      info.variants = currentVersion.variants.map(variant => ({
        name: variant.name,
        rolloutPercent: variant.rolloutPercent,
      }))
      info.hasOverride = !!override
    }
    LocalsHelper.setSplitTestInfo(locals, splitTestName, info)
  } else if (Settings.devToolbar.enabled) {
    LocalsHelper.setSplitTestInfo(locals, splitTestName, {
      missing: true,
    })
  }
}

/**
 * Whether the user meets the requirements a labs experiment declares, e.g.
 * having premium compiles available.
 *
 * Modules declare requirements through the userMeetsLabsExperimentRequirements
 * hook, and every one must allow the experiment: the labs module checks the
 * requirements set on the split test, and a feature's own module can add
 * more. With no module loaded this is a no-op. Experiments the user does not
 * qualify for are left out of the labs details, and so never reach the
 * frontend.
 *
 * @param {SplitTestObject} splitTest a labs-phase split test
 * @param {Request['session']} session the request session
 * @returns {Promise<boolean>}
 */
async function userMeetsLabsRequirements(splitTest, session) {
  try {
    const results = await Modules.promises.hooks.fire(
      'userMeetsLabsExperimentRequirements',
      session,
      splitTest
    )
    return results.every(result => result !== false)
  } catch (error) {
    // leave the experiment out rather than advertise one the user may not be
    // able to opt into. The opt-in endpoint enforces the same requirements.
    logger.warn(
      { err: error, splitTestName: splitTest.name },
      'failed to check labs experiment requirements'
    )
    return false
  }
}

/**
 *
 * @param {string} splitTestName
 * @returns {{variant: string, metadata: object}}
 */
function _getNonSaasAssignment(splitTestName) {
  if (Settings.splitTestOverrides?.[splitTestName]) {
    return {
      variant: Settings.splitTestOverrides?.[splitTestName],
      metadata: {},
    }
  }
  return DEFAULT_ASSIGNMENT
}

/**
 *
 * @param {string|undefined} name
 * @returns {Promise<SplitTestObject|undefined>}
 */
async function _getSplitTest(name) {
  if (!name) {
    return
  }
  const splitTests = await SplitTestCache.get('')
  const splitTest = splitTests?.get(name)
  if (splitTest && !splitTest.archived) {
    return splitTest
  }
}

/**
 *
 * @param {SplitTestObject} featureFlag
 * @returns {boolean}
 */
function _isSplitTest(featureFlag) {
  return !!SplitTestUtils.getHighestVersion(featureFlag)?.analyticsEnabled
}

/**
 *
 * @param {SplitTestObject} featureFlag
 * @returns {boolean}
 */
function _isGradualRollout(featureFlag) {
  return !SplitTestUtils.getHighestVersion(featureFlag)?.analyticsEnabled
}

/**
 *
 * @param {SplitTestObject} featureFlag
 * @returns {boolean}
 */
function _currentVersionHasUserLimit(featureFlag) {
  const currentVersion = SplitTestUtils.getHighestVersion(featureFlag)
  return !!currentVersion?.variants.some(
    v => v.userLimit && typeof v.userLimit === 'number'
  )
}

/**
 * Increment the user counter for a specific variant
 * @param {string} splitTestName - The name of the split test
 * @param {string} variantName - The name of the variant
 * @param {number} versionNumber - The version to update
 */
async function _incrementVariantCounter(
  splitTestName,
  variantName,
  versionNumber
) {
  try {
    await SplitTest.updateOne(
      {
        name: splitTestName,
        'versions.versionNumber': versionNumber,
        'versions.variants.name': variantName,
      },
      {
        $inc: {
          'versions.$.variants.$[variant].userCount': 1,
        },
      },
      {
        arrayFilters: [{ 'variant.name': variantName }],
      }
    ).exec()
  } catch (error) {
    logger.error(
      { err: error, splitTestName, variantName, versionNumber },
      'Failed to increment variant counter'
    )
  }
}

/**
 * Atomically increment the labs variant counter only if below the user limit.
 * Returns true if a slot was claimed, false if the limit has been reached.
 * When there is no userLimit, enrollment is always allowed (returns true).
 * @param {string} splitTestName
 * @returns {Promise<boolean>}
 */
async function incrementLabsVariantCounterIfBelowLimit(splitTestName) {
  const splitTest = await _getSplitTest(splitTestName)
  if (!splitTest) return false

  const currentVersion = SplitTestUtils.getHighestVersion(splitTest)
  if (!currentVersion || currentVersion.phase !== LABS_PHASE) return false

  const variant = currentVersion.variants[0]
  if (!variant) return false

  if (!variant.userLimit || typeof variant.userLimit !== 'number') {
    return true
  }

  const result = await SplitTest.updateOne(
    {
      name: splitTestName,
      'versions.versionNumber': currentVersion.versionNumber,
    },
    {
      $inc: {
        'versions.$.variants.$[variant].userCount': 1,
      },
    },
    {
      arrayFilters: [
        {
          'variant.name': variant.name,
          'variant.userCount': { $not: { $gte: variant.userLimit } },
        },
      ],
    }
  ).exec()

  return result.modifiedCount > 0
}

/**
 * Decrement the user counter for a labs experiment when a user opts out.
 * This frees up a slot so another user can enroll.
 * @param {string} splitTestName
 */
async function decrementLabsVariantCounter(splitTestName) {
  const splitTest = await _getSplitTest(splitTestName)
  if (!splitTest) return

  const currentVersion = SplitTestUtils.getHighestVersion(splitTest)
  if (!currentVersion || currentVersion.phase !== LABS_PHASE) return

  const variant = currentVersion.variants[0]
  if (!variant?.userLimit || typeof variant.userLimit !== 'number') return
  if (!variant.userCount || variant.userCount <= 0) return

  try {
    const result = await SplitTest.updateOne(
      {
        name: splitTestName,
        'versions.versionNumber': currentVersion.versionNumber,
        'versions.variants.name': variant.name,
      },
      {
        $inc: {
          'versions.$.variants.$[variant].userCount': -1,
        },
      },
      {
        arrayFilters: [{ 'variant.name': variant.name }],
      }
    ).exec()
    if (result.modifiedCount === 0) {
      logger.warn(
        { splitTestName },
        'Labs variant counter decrement matched no documents'
      )
    }
  } catch (error) {
    logger.error(
      { err: error, splitTestName },
      'Failed to decrement labs variant counter'
    )
  }
}

/**
 * @param {SplitTestUser} user
 */
async function userMaintenanceOnLogin(user) {
  const splitTests = (await SplitTestCache.get('')).values()
  /** @type {Record<string, 1>} */
  const toCleanup = {}
  for (const splitTest of splitTests) {
    if (splitTest.archived && user.splitTests?.[splitTest.name]) {
      toCleanup[`splitTests.${splitTest.name}`] = 1
    }
  }
  if (Object.keys(toCleanup).length > 0) {
    await UserUpdater.promises.updateUser(user._id, {
      $unset: toCleanup,
    })
  }
}

export default {
  getPercentile,
  // The only remaining callback caller is ProjectDownloadsController, which is
  // still a callback pyramid. Everything else uses `promises` below.
  featureFlagEnabled: callbackify(featureFlagEnabled),
  setOverrideInSession,
  clearOverridesInSession,
  promises: {
    getAssignment,
    getAssignmentForUser,
    getAssignmentForMongoUser,
    getProjectionForMongoUser,
    featureFlagEnabled,
    featureFlagEnabledForUser,
    featureFlagEnabledForMongoUser,
    _getOneTimeAssignment,
    _getActiveAssignmentsForUser,
    getActiveAssignmentsForMongoUser,
    _hasUserBeenAssignedToVariant,
    decrementLabsVariantCounter,
    incrementLabsVariantCounterIfBelowLimit,
    userMeetsLabsRequirements,
    userMaintenanceOnLogin,
    _flushPendingAssignments,
    /**
     * Low-level entry point for callers that already have a
     * SplitTestAssignmentContext (see that module's factories).
     * Request handlers should prefer getAssignment so query overrides and
     * response locals are handled.
     *
     * Unlike the three legacy getters above this does not swallow errors into
     * the default assignment — the caller handles its own failures.
     */
    getAssignmentForContext: _getAssignment,
  },
}
