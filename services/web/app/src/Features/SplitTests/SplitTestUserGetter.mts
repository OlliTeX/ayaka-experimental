import Metrics from '@overleaf/metrics'
import UserGetter from '../User/UserGetter.mjs'
import type { ObjectId } from 'mongodb'
import type { SplitTestAssignment } from './types.d.ts'

/**
 * A mongo user fetched with the projection from `getFullProjection` or
 * `SplitTestHandler.getProjectionForMongoUser`, carrying the
 * fields the split test assignment logic reads. This is the shape the
 * `*ForMongoUser` SplitTestHandler methods expect.
 */
export type SplitTestUser = {
  _id: ObjectId
  analyticsId: string
  alphaProgram?: boolean
  betaProgram?: boolean
  labsProgram: boolean
  labsExperiments?: string[]
  splitTests?: Record<string, SplitTestAssignment[]>
}

type SplitTestProjection = Partial<
  Record<keyof SplitTestUser | `splitTests.${string}`, 1>
>

/**
 * `splitTestName` restricts the `splitTests` sub-document to one or more named tests;
 * omit it to fetch all assignments.
 *
 * External callers should use getFullProjection or getProjectionForMongoUser instead of this function.
 */
function _getProjection(splitTestName?: string | string[] | null) {
  const projection: SplitTestProjection = {
    analyticsId: 1,
    alphaProgram: 1,
    betaProgram: 1,
    labsProgram: 1,
    labsExperiments: 1,
  }
  if (splitTestName) {
    if (Array.isArray(splitTestName)) {
      splitTestName.forEach(name => {
        projection[`splitTests.${name}`] = 1
      })
    } else {
      projection[`splitTests.${splitTestName}`] = 1
    }
  } else {
    projection.splitTests = 1
  }
  return projection
}

/**
 * Build the mongo projection needed to compute split test assignments for a
 * user, including every split test's assignments.
 */
function getFullProjection() {
  return _getProjection()
}

async function getUser(
  id: string | ObjectId,
  splitTestName: string | string[] | null | undefined,
  path: string
) {
  Metrics.inc('split_test_get_user', 1, { path })
  const projection = _getProjection(splitTestName)
  const user = await UserGetter.promises.getUser(id, projection)
  Metrics.histogram(
    'split_test_get_user_from_mongo_size',
    JSON.stringify(user).length,
    [0, 100, 500, 1000, 2000, 5000, 10000, 15000, 20000, 50000, 100000]
  )
  return user
}

export default {
  getFullProjection,
  _getProjection,
  promises: {
    getUser,
  },
}
