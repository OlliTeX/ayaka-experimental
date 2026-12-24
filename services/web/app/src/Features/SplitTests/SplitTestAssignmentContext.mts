import type { Request } from 'express'
import AnalyticsManager from '../Analytics/AnalyticsManager.mjs'
import UserAnalyticsDataCache from '../Analytics/UserAnalyticsDataCache.mjs'
import SessionManager from '../Authentication/SessionManager.mjs'
import SplitTestCache from './SplitTestCache.mts'
import SplitTestUtils from './SplitTestUtils.mts'
import SplitTestUserGetter from './SplitTestUserGetter.mts'
import type { SplitTestUser } from './SplitTestUserGetter.mts'

/**
 * Where the user record for a resolution comes from.
 *
 * This is frozen at construction and is the label of the
 * `split_test_get_assignment_source` metric. It must never be re-derived from
 * whether the user happens to be loaded: a context memoizes the user part-way
 * through a resolution, and that must not change the label.
 */
type UserSource = 'provided' | 'mongo' | 'none'

type SplitTestAssignmentContextOptions = {
  splitTestName: string | null
  analyticsId?: string
  userId?: string
  user?: SplitTestUser
  session?: Request['session']
  userSource: UserSource
}

/**
 * Everything needed to resolve one split test for one subject: a logged-in
 * user, an anonymous session, or a bare id.
 *
 * This owns the contract that `SplitTestHandler.getProjectionForMongoUser`
 * documents — that a user fetched for one split test only carries that split
 * test's assignments, and its prerequisite's. A context is scoped to `splitTestName`, and that name is both
 * the mongo projection scope and the memoization key for the user, so the two
 * cannot drift apart.
 *
 * The context also resolves its own prerequisite: a split test's
 * prerequisite can't itself have a prerequisite (enforced in
 * SplitTestManager), so a context only ever needs to know about the test
 * being resolved and its prerequisite.
 */
export default class SplitTestAssignmentContext {
  #user: SplitTestUser | undefined
  #prerequisiteName: string | null | undefined

  splitTestName: string | null
  analyticsId: string | undefined
  userId: string | undefined
  session: Request['session'] | undefined
  userSource: UserSource

  /** Use one of the static factories instead. */
  constructor({
    splitTestName,
    analyticsId,
    userId,
    user,
    session,
    userSource,
  }: SplitTestAssignmentContextOptions) {
    this.splitTestName = splitTestName
    this.analyticsId = analyticsId
    this.userId = userId
    this.session = session
    this.userSource = userSource
    this.#user = user
  }

  /**
   * From an express request: the subject is whoever the session says it is.
   * Anonymous sessions have an analyticsId but no userId.
   */
  static fromRequest(req: Request, splitTestName: string | null) {
    const { userId, analyticsId } = AnalyticsManager.getIdsFromSession(
      req.session
    )
    return new SplitTestAssignmentContext({
      splitTestName,
      analyticsId,
      userId,
      session: req.session,
      // no pre-fetched user on this path, so this mirrors the old
      // `if (user) ... else if (userId) ... else ...` chain
      userSource: userId ? 'mongo' : 'none',
    })
  }

  /**
   * From a user id. The analyticsId lookup is eager, as it was before this
   * existed: it happens even when the split test turns out to be inactive.
   */
  static async forUserId(
    userId: string,
    splitTestName: string | null
  ): Promise<SplitTestAssignmentContext> {
    const analyticsId = await UserAnalyticsDataCache.getAnalyticsId(
      userId,
      `getAssignmentForUser:${splitTestName}`
    )
    return new SplitTestAssignmentContext({
      splitTestName,
      analyticsId,
      userId,
      userSource: userId ? 'mongo' : 'none',
    })
  }

  /**
   * From an already-fetched mongo user. Throws when the projection is missing
   * an id, so callers build this outside their try/catch: a projection bug has
   * to be loud rather than silently degrade to the default variant.
   *
   * @param splitTestName pass null when `user` holds the full record and the
   *   context is reused across split tests.
   */
  static fromMongoUser(user: SplitTestUser, splitTestName: string | null) {
    const userId = user?._id?.toString()
    if (!userId) {
      throw new Error('bug: include db.users._id in projection')
    }
    const analyticsId = user?.analyticsId
    if (!analyticsId) {
      throw new Error('bug: include db.users.analyticsId in projection')
    }
    return new SplitTestAssignmentContext({
      splitTestName,
      analyticsId,
      userId,
      user,
      userSource: 'provided',
    })
  }

  /** The user, if supplied or already loaded. Never fetches. */
  get user() {
    return this.#user
  }

  get canUseSessionCache() {
    // Anonymous users are not cached: all the context for their assignments is
    // in the session, they cannot be in the alpha or beta program, and they use
    // their analyticsId for assignments.
    return Boolean(this.session) && SessionManager.isUserLoggedIn(this.session)
  }

  async #getPrerequisiteName(): Promise<string | null> {
    if (this.#prerequisiteName === undefined) {
      const splitTests = this.splitTestName
        ? await SplitTestCache.get('')
        : undefined
      const splitTest = splitTests?.get(this.splitTestName as string)
      this.#prerequisiteName =
        SplitTestUtils.getHighestVersion(splitTest)?.prerequisite ?? null
    }
    return this.#prerequisiteName
  }

  /**
   * Fetch the user if needed, scoped to this context's split test and any prerequisite
   * it has.
   *
   * A provided user must have been fetched with `SplitTestHandler.getProjectionForMongoUser`,
   * which includes the prerequisite.
   *
   * Only a found user is memoized. A missing user is looked up again by the
   * next caller, which is what the assignment path and the recording path did
   * separately before this existed — each under its own `path` metric label —
   * and what the acceptance metrics tests assert.
   *
   * @param reason the `path` label of `split_test_get_user`
   */
  async loadUser(reason: string) {
    if (this.#user || !this.userId) {
      return this.#user
    }
    const prerequisiteName = await this.#getPrerequisiteName()
    const splitTestNames = [this.splitTestName, prerequisiteName].filter(
      (name): name is string => Boolean(name)
    )
    const user = await SplitTestUserGetter.promises.getUser(
      this.userId,
      splitTestNames,
      reason
    )
    if (user) {
      this.#user = user
    }
    return user
  }
}
