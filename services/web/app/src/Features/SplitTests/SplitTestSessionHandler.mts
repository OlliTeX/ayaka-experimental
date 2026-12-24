import _ from 'lodash'
import mongodb from 'mongodb-legacy'
import logger from '@overleaf/logger'
import Metrics from '@overleaf/metrics'
import SessionManager from '../Authentication/SessionManager.mjs'
import SplitTestCache from './SplitTestCache.mts'
import SplitTestUtils from './SplitTestUtils.mts'
import SplitTestUserGetter from './SplitTestUserGetter.mts'
import type { Request } from 'express'
import type { ObjectId as ObjectIdType } from 'mongodb'
import type { SplitTestObject, SplitTestVersion } from './types.d.ts'
import type { SplitTestUser } from './SplitTestUserGetter.mts'

const { ObjectId } = mongodb

type Session = Request['session']
type SessionSplitTestAssignment = NonNullable<
  Session['splitTests']
>[string][number]

const CACHE_TOMBSTONE_SPLIT_TEST_NOT_ACTIVE_FOR_USER = null
const TOKEN_SEP = ';'
// this is safe to use as a separator adjacent to a base64 string because Mongo object IDs
// do not generate any padding when converted (24 hex digits = 12 bytes => multiple of 6),
// thus do not contain any trailing `=`
const KEY_VALUE_SEP = '='
const ID_VERSION_SEP = '_'
const VARIANT_DATE_SEP = ':'

async function getAssignments(
  session: Session
): Promise<Record<string, SessionSplitTestAssignment[]> | undefined> {
  await _convertAnonymousAssignmentsIfNeeded(session)

  if (!session.sta) {
    return undefined
  }

  const assignments: Record<string, SessionSplitTestAssignment[]> = {}
  const tokens = session.sta.split(TOKEN_SEP)
  const splitTests = Array.from((await SplitTestCache.get('')).values())
  for (const token of tokens) {
    try {
      if (!token.length) {
        continue
      }
      const [splitTestNameVersion, info] = token.split(KEY_VALUE_SEP)
      const [splitTestId64, versionStr] =
        splitTestNameVersion.split(ID_VERSION_SEP)

      const splitTest = splitTests.find(
        test => splitTestId64 === _convertIdToBase64(test._id)
      )
      if (!splitTest) {
        continue
      }

      const splitTestName = splitTest.name
      const versionNumber = parseInt(versionStr)
      const [variantChar, timestampStr36] = info.split(VARIANT_DATE_SEP)
      const assignedAt = new Date(parseInt(timestampStr36, 36) * 1000)
      let variantName
      if (variantChar === 'd') {
        variantName = 'default'
      } else {
        const variantIndex = parseInt(variantChar)
        variantName =
          SplitTestUtils.getHighestVersion(splitTest)!.variants[variantIndex]
            .name
      }

      if (!assignments[splitTestName]) {
        assignments[splitTestName] = []
      }
      if (
        !_.find(assignments[splitTestName], {
          versionNumber,
          variantName,
        })
      )
        assignments[splitTestName].push({
          versionNumber,
          variantName,
          phase: 'release', // anonymous users can only be exposed to tests in release phase
          assignedAt,
        })
    } catch (error) {
      logger.error(
        { err: error, token },
        'Failed to resolve cached anonymous split test assignments from session'
      )
    }
  }

  return assignments
}

type AppendAssignmentInput = {
  splitTestId: ObjectIdType
  splitTestName: string
  versionNumber: number
  variantName: string
  assignedAt: Date
}

async function appendAssignment(
  session: Session,
  assignment: AppendAssignmentInput
) {
  await _convertAnonymousAssignmentsIfNeeded(session)

  if (
    !_hasExistingAssignment(
      session,
      assignment.splitTestId,
      assignment.versionNumber
    )
  ) {
    if (!session.sta) {
      session.sta = ''
    }
    const splitTests = await SplitTestCache.get('')
    const splitTest = splitTests.get(assignment.splitTestName)!
    const assignmentString = _buildAssignmentString(splitTest, assignment)
    const separator = session.sta.length > 0 ? TOKEN_SEP : ''
    session.sta += `${separator}${assignmentString}`
  }
}

/**
 * The cache key now incorporates the prerequisite version (if it exists) so that changes
 * to the prerequisite will cause the cache to be invalidated. `:` separates the
 * prerequisite version from the rest of the cache key, which is built as
 * `${splitTestName}-${versionNumber}`.
 */
function _buildCacheKey(
  splitTestName: string,
  versionNumber: number,
  prerequisiteVersionNumber: number | undefined
) {
  const base = `${splitTestName}-${versionNumber}`
  return prerequisiteVersionNumber === undefined
    ? base
    : `${base}:${prerequisiteVersionNumber}`
}

function _splitTestNameFromCacheKey(cacheKey: string) {
  const [base] = cacheKey.split(':')
  return base.split('-').slice(0, -1).join('-')
}

function getCachedVariant(
  session: Session,
  splitTestName: string,
  currentVersion: Pick<SplitTestVersion, 'versionNumber'>,
  prerequisiteVersionNumber?: number
) {
  if (!session.cachedSplitTestAssignments) {
    session.cachedSplitTestAssignments = {}
  }
  const cacheKey = _buildCacheKey(
    splitTestName,
    currentVersion.versionNumber,
    prerequisiteVersionNumber
  )
  return session.cachedSplitTestAssignments[cacheKey]
}

function clearCachedVariant(session: Session, splitTestName: string) {
  if (!session.cachedSplitTestAssignments) return
  for (const cacheKey of Object.keys(session.cachedSplitTestAssignments)) {
    if (_splitTestNameFromCacheKey(cacheKey) === splitTestName) {
      delete session.cachedSplitTestAssignments[cacheKey]
    }
  }
}

function setVariantInCache({
  session,
  splitTestName,
  currentVersion,
  prerequisiteVersionNumber,
  selectedVariantName,
  activeForUser,
}: {
  session: Session
  splitTestName: string
  currentVersion: Pick<SplitTestVersion, 'versionNumber'>
  prerequisiteVersionNumber?: number
  // only read when activeForUser is true
  selectedVariantName: string | undefined
  activeForUser: boolean
}) {
  if (!session.cachedSplitTestAssignments) {
    session.cachedSplitTestAssignments = {}
  }

  // clean up previous entries from this split test
  for (const cacheKey of Object.keys(session.cachedSplitTestAssignments)) {
    if (_splitTestNameFromCacheKey(cacheKey) === splitTestName) {
      delete session.cachedSplitTestAssignments[cacheKey]
    }
  }

  const cacheKey = _buildCacheKey(
    splitTestName,
    currentVersion.versionNumber,
    prerequisiteVersionNumber
  )
  if (activeForUser) {
    session.cachedSplitTestAssignments[cacheKey] = selectedVariantName
  } else {
    session.cachedSplitTestAssignments[cacheKey] =
      CACHE_TOMBSTONE_SPLIT_TEST_NOT_ACTIVE_FOR_USER
  }
}

async function sessionMaintenance(
  req: Request,
  user: SplitTestUser | null
): Promise<void> {
  const session = req.session
  const sessionUser = SessionManager.getSessionUser(session)

  Metrics.inc('split_test_session_maintenance', 1, { status: 'start' })
  if (sessionUser) {
    const fetchedUser =
      user ||
      (await SplitTestUserGetter.promises.getUser(
        sessionUser._id,
        null,
        `sessionMaintenance:${Metrics.http.getRoutePath(req)}`
      ))
    // Trusting the fetch to find the user, as the pre-TS code did.
    user = fetchedUser as SplitTestUser
    if (
      Boolean(sessionUser.alphaProgram) !== Boolean(user.alphaProgram) ||
      Boolean(sessionUser.betaProgram) !== Boolean(user.betaProgram)
    ) {
      Metrics.inc('split_test_session_maintenance', 1, {
        status: 'program-change',
      })
      sessionUser.alphaProgram = user.alphaProgram || undefined // only store if set
      sessionUser.betaProgram = user.betaProgram || undefined // only store if set
      session.cachedSplitTestAssignments = {}
    }
  }

  // TODO: After changing the split test config fetching: remove split test assignments for archived split tests
}

function collectSessionStats(session: Session) {
  if (session.cachedSplitTestAssignments) {
    Metrics.summary(
      'split_test_session_cache_count',
      Object.keys(session.cachedSplitTestAssignments).length
    )
    Metrics.summary(
      'split_test_session_cache_size',
      JSON.stringify(session.cachedSplitTestAssignments).length
    )
  }
  if (session.sta) {
    Metrics.summary(
      'split_test_session_storage_count',
      (session.sta || '').split(';').length
    )
    Metrics.summary(
      'split_test_session_storage_size',
      (session.sta || '').length
    )
  }
}

async function _convertAnonymousAssignmentsIfNeeded(session: Session) {
  if (session.splitTests) {
    const splitTests = await SplitTestCache.get('')
    if (!session.sta) {
      session.sta = ''
    }
    const sessionSplitTests: Record<string, SessionSplitTestAssignment[]> =
      session.splitTests
    for (const [splitTestName, assignments] of Object.entries(
      sessionSplitTests
    )) {
      const splitTest = splitTests.get(splitTestName)!
      for (const assignment of assignments) {
        const assignmentString = _buildAssignmentString(splitTest, assignment)
        const separator = session.sta.length > 0 ? TOKEN_SEP : ''
        if (!session.sta.includes(assignmentString)) {
          session.sta += `${separator}${assignmentString}`
        }
      }
    }
    delete session.splitTests
  }
}

function _hasExistingAssignment(
  session: Session,
  splitTestId: ObjectIdType,
  versionNumber: number
) {
  if (!session.sta) {
    return false
  }
  const index = session.sta.indexOf(
    `${_convertIdToBase64(splitTestId)}${ID_VERSION_SEP}${versionNumber}=`
  )
  return index >= 0
}

function _buildAssignmentString(
  splitTest: SplitTestObject,
  assignment: Pick<
    AppendAssignmentInput,
    'versionNumber' | 'variantName' | 'assignedAt'
  >
) {
  const { versionNumber, variantName, assignedAt } = assignment
  const variants = SplitTestUtils.getHighestVersion(splitTest)!.variants
  const splitTestId = _convertIdToBase64(splitTest._id)
  const variantChar =
    variantName === 'default'
      ? 'd'
      : _.findIndex(variants, { name: variantName })
  const timestamp = Math.floor(new Date(assignedAt).getTime() / 1000).toString(
    36
  )
  return `${splitTestId}${ID_VERSION_SEP}${versionNumber}${KEY_VALUE_SEP}${variantChar}${VARIANT_DATE_SEP}${timestamp}`
}

function _convertIdToBase64(id: ObjectIdType) {
  return new ObjectId(id).toString('base64')
}

export default {
  getCachedVariant,
  clearCachedVariant,
  setVariantInCache,
  collectSessionStats,
  CACHE_TOMBSTONE_SPLIT_TEST_NOT_ACTIVE_FOR_USER,
  promises: {
    getAssignments,
    appendAssignment,
    sessionMaintenance,
  },
}
