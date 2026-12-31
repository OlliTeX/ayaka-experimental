import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import makeSplitTest from './helpers/makeSplitTest.mjs'
import Metrics from '@overleaf/metrics'
import sinon from 'sinon'
import mongodb from 'mongodb-legacy'
import Path from 'node:path'
import MockRequest from '../helpers/MockRequest.mjs'
import MockResponse from '../helpers/MockResponse.mjs'

const { ObjectId } = mongodb

const MODULE_PATH = Path.join(
  import.meta.dirname,
  '../../../../app/src/Features/SplitTests/SplitTestHandler'
)

function makePrereqFlag(
  rolloutPercent,
  { userLimit, userCount, versionNumber = 1 } = {}
) {
  const variant = {
    name: 'enabled',
    rolloutPercent,
    rolloutStripes:
      rolloutPercent > 0 ? [{ start: 0, end: rolloutPercent }] : [],
  }
  if (userLimit !== undefined) {
    variant.userLimit = userLimit
  }
  if (userCount !== undefined) {
    variant.userCount = userCount
  }
  return {
    name: 'prereq-flag',
    versions: [
      {
        active: true,
        analyticsEnabled: true,
        phase: 'release',
        versionNumber,
        variants: [variant],
      },
    ],
  }
}

describe('prerequisites', function () {
  let AnalyticsManager,
    cachedSplitTests,
    fullUser,
    req,
    res,
    SessionManager,
    splitTests,
    SplitTestCache,
    SplitTestHandler,
    SplitTestSessionHandler,
    SplitTestUserGetter,
    UserUpdater,
    Settings,
    previousOverleaf

  beforeEach(async () => {
    Settings = (await import('@overleaf/settings')).default
    previousOverleaf = Settings.overleaf
    Settings.overleaf = {}

    AnalyticsManager = {
      getIdsFromSession: sinon.stub(),
      setUserPropertyForAnalyticsId: sinon.stub().resolves(),
    }

    SplitTestUserGetter = {
      _getProjection: sinon.stub().returns('the-projection'),
      promises: {
        getUser: sinon.stub().resolves(null),
      },
    }

    SessionManager = {
      isUserLoggedIn: sinon.stub().returns(false),
    }

    UserUpdater = {
      promises: { updateUser: sinon.stub().resolves() },
    }

    SplitTestSessionHandler = {
      CACHE_TOMBSTONE_SPLIT_TEST_NOT_ACTIVE_FOR_USER: null,
      collectSessionStats: sinon.stub(),
      getCachedVariant: sinon.stub(),
      setVariantInCache: sinon.stub(),
      promises: {
        appendAssignment: sinon.stub().resolves(),
        getAssignments: sinon.stub().resolves({}),
      },
    }

    splitTests = [
      makeSplitTest('active-test', { versionNumber: 2 }),
      makeSplitTest('not-active-test', { active: false }),
      makeSplitTest('legacy-test'),
      makeSplitTest('no-analytics-test-1', { analyticsEnabled: false }),
      makeSplitTest('no-analytics-test-2', {
        analyticsEnabled: false,
        versionNumber: 2,
      }),
    ]
    cachedSplitTests = new Map()
    for (const splitTest of splitTests) {
      cachedSplitTests.set(splitTest.name, splitTest)
    }

    SplitTestCache = {
      get: sinon.stub().resolves({}),
    }
    SplitTestCache.get.resolves(cachedSplitTests)

    vi.doMock('../../../../app/src/Features/User/UserUpdater', () => ({
      default: UserUpdater,
    }))

    vi.doMock(
      '../../../../app/src/Features/Analytics/AnalyticsManager',
      () => ({
        default: AnalyticsManager,
      })
    )

    vi.doMock(
      '../../../../app/src/Features/SplitTests/SplitTestSessionHandler.mts',
      () => ({
        default: SplitTestSessionHandler,
      })
    )

    vi.doMock(
      '../../../../app/src/Features/SplitTests/SplitTestUserGetter.mts',
      () => ({
        default: SplitTestUserGetter,
      })
    )

    vi.doMock(
      '../../../../app/src/Features/Authentication/SessionManager',
      () => ({
        default: SessionManager,
      })
    )

    vi.doMock('../../../../app/src/Features/SplitTests/SplitTestCache.mts', () => ({
      default: SplitTestCache,
    }))

    SplitTestHandler = (await import(MODULE_PATH)).default

    req = new MockRequest(vi)
    res = new MockResponse(vi)
  })

  // Mimics a real mongo projection of the splitTests field
  function projectSplitTests(fullUser, requestedNames) {
    const names = Array.isArray(requestedNames)
      ? requestedNames
      : requestedNames
        ? [requestedNames]
        : Object.keys(fullUser.splitTests || {})
    const splitTests = {}
    for (const name of names) {
      if (fullUser.splitTests?.[name] !== undefined) {
        splitTests[name] = fullUser.splitTests[name]
      }
    }
    return { ...fullUser, splitTests }
  }

  beforeEach(function () {
    AnalyticsManager.getIdsFromSession.returns({
      userId: 'abc123abc123',
    })
    SplitTestUserGetter.promises.getUser.resolves({
      _id: new ObjectId('abc123abc123abc123abc123'),
      splitTests: {},
      analyticsId: 'analytics-id',
    })

    // rolloutPercent 0 -> nobody is assigned the 'enabled' variant
    cachedSplitTests.set('prereq-flag', makePrereqFlag(0))
    const dependentTest = makeSplitTest('dependent-test')
    dependentTest.versions[0].prerequisite = 'prereq-flag'
    cachedSplitTests.set('dependent-test', dependentTest)
  })

  afterEach(function () {
    Settings.overleaf = previousOverleaf
  })

  it('returns the default assignment when the user is not enabled for the prerequisite flag', async function () {
    const assignment = await SplitTestHandler.promises.getAssignment(
      req,
      res,
      'dependent-test'
    )

    expect(assignment.variant).to.equal('default')
  })

  it('returns the computed assignment when the user is enabled for the prerequisite flag', async function () {
    cachedSplitTests.set('prereq-flag', makePrereqFlag(100))

    const assignment = await SplitTestHandler.promises.getAssignment(
      req,
      res,
      'dependent-test'
    )

    expect(assignment.variant).to.equal('variant-1')
  })

  it('returns the default assignment when the anonymous user is not enabled for the prerequisite flag', async function () {
    AnalyticsManager.getIdsFromSession.returns({
      analyticsId: 'anonymous-analytics-id',
    })

    const assignment = await SplitTestHandler.promises.getAssignment(
      req,
      res,
      'dependent-test'
    )

    expect(assignment.variant).to.equal('default')
  })

  it('returns the computed assignment when the anonymous user is enabled for the prerequisite flag', async function () {
    AnalyticsManager.getIdsFromSession.returns({
      analyticsId: 'anonymous-analytics-id',
    })
    cachedSplitTests.set('prereq-flag', makePrereqFlag(100))

    const assignment = await SplitTestHandler.promises.getAssignment(
      req,
      res,
      'dependent-test'
    )

    expect(assignment.variant).to.equal('variant-1')
  })

  it('returns the default assignment when the prerequisite variant is full and the user has no existing assignment', async function () {
    // 100% rollout, but the variant's user limit is already reached
    cachedSplitTests.set(
      'prereq-flag',
      makePrereqFlag(100, { userLimit: 1, userCount: 1 })
    )

    const assignment = await SplitTestHandler.promises.getAssignment(
      req,
      res,
      'dependent-test'
    )

    expect(assignment.variant).to.equal('default')
  })

  it('does not return a stale cached assignment once the prerequisite is reconfigured to exclude the user', async function () {
    SessionManager.isUserLoggedIn.returns(true)
    const dependentTest = cachedSplitTests.get('dependent-test')
    const currentVersion = dependentTest.versions[0]

    // Prime the cache, keyed to prereq-flag's version at the time (1).
    // Any real reconfiguration of prereq-flag bumps its versionNumber (see
    // SplitTestManager), so this key can never be hit again once that
    // happens -- there is no live re-check any more, the key itself does
    // the invalidation.
    SplitTestSessionHandler.getCachedVariant
      .withArgs(req.session, 'dependent-test', currentVersion, 1)
      .returns('variant-1')

    // Prereq reconfigured (new version) to now exclude the user.
    cachedSplitTests.set('prereq-flag', makePrereqFlag(0, { versionNumber: 2 }))

    const assignment = await SplitTestHandler.promises.getAssignment(
      req,
      res,
      'dependent-test'
    )

    expect(assignment.variant).to.equal('default')
  })

  it('re-enables the assignment once the prerequisite is reconfigured to include the user', async function () {
    SessionManager.isUserLoggedIn.returns(true)
    const dependentTest = cachedSplitTests.get('dependent-test')
    const currentVersion = dependentTest.versions[0]

    // User not enabled for prereq at its version at the time (1).
    SplitTestSessionHandler.getCachedVariant
      .withArgs(req.session, 'dependent-test', currentVersion, 1)
      .returns(
        SplitTestSessionHandler.CACHE_TOMBSTONE_SPLIT_TEST_NOT_ACTIVE_FOR_USER
      )

    // Prereq reconfigured (new version) to now include the user.
    cachedSplitTests.set(
      'prereq-flag',
      makePrereqFlag(100, { versionNumber: 2 })
    )

    const assignment = await SplitTestHandler.promises.getAssignment(
      req,
      res,
      'dependent-test'
    )

    expect(assignment.variant).to.equal('variant-1')
  })

  it('does not query mongo when revalidating a cache hit for a test with a prerequisite', async function () {
    SessionManager.isUserLoggedIn.returns(true)
    const dependentTest = cachedSplitTests.get('dependent-test')
    const currentVersion = dependentTest.versions[0]
    cachedSplitTests.set('prereq-flag', makePrereqFlag(100))

    // Cache key matches prereq-flag's current version (1): a hit here is
    // trusted outright, with no need to load the user at all.
    SplitTestSessionHandler.getCachedVariant
      .withArgs(req.session, 'dependent-test', currentVersion, 1)
      .returns('variant-1')

    const assignment = await SplitTestHandler.promises.getAssignment(
      req,
      res,
      'dependent-test'
    )

    expect(assignment.variant).to.equal('variant-1')
    expect(SplitTestUserGetter.promises.getUser).to.not.have.been.called
  })

  it("persists the prerequisite's own assignment and fires its analytics property on first resolution", async function () {
    SessionManager.isUserLoggedIn.returns(true)
    cachedSplitTests.set('prereq-flag', makePrereqFlag(100))

    const assignment = await SplitTestHandler.promises.getAssignment(
      req,
      res,
      'dependent-test'
    )
    await SplitTestHandler.promises._flushPendingAssignments()

    expect(assignment.variant).to.equal('variant-1')
    // The prerequisite's assignment gets the same side effects as the dependent
    expect(UserUpdater.promises.updateUser).to.have.been.calledWithMatch(
      sinon.match.any,
      {
        $addToSet: {
          'splitTests.prereq-flag': sinon.match({
            variantName: 'enabled',
            versionNumber: 1,
            phase: 'release',
          }),
        },
      }
    )
    // keyed by its own name and version, not the dependent's.
    expect(
      AnalyticsManager.setUserPropertyForAnalyticsId
    ).to.have.been.calledWith(
      'analytics-id',
      'split-test-prereq-flag-1',
      'enabled'
    )
  })

  it("persists the prerequisite's own assignment even when the dependent test itself is inactive for the user", async function () {
    SessionManager.isUserLoggedIn.returns(true)
    cachedSplitTests.set('prereq-flag', makePrereqFlag(100))
    // Prerequisite is enabled, but the dependent test itself is inactive for the user.
    const dependentTest = cachedSplitTests.get('dependent-test')
    dependentTest.versions[0].phase = 'alpha'

    const assignment = await SplitTestHandler.promises.getAssignment(
      req,
      res,
      'dependent-test'
    )
    await SplitTestHandler.promises._flushPendingAssignments()

    expect(assignment.variant).to.equal('default')
    // The dependent test's own assignment is inactive, so it is not recorded.
    expect(UserUpdater.promises.updateUser).to.not.have.been.calledWithMatch(
      sinon.match.any,
      { $addToSet: { 'splitTests.dependent-test': sinon.match.object } }
    )
    // But the prerequisite's own resolved assignment is recorded regardless.
    expect(UserUpdater.promises.updateUser).to.have.been.calledWithMatch(
      sinon.match.any,
      {
        $addToSet: {
          'splitTests.prereq-flag': sinon.match({
            variantName: 'enabled',
            versionNumber: 1,
            phase: 'release',
          }),
        },
      }
    )
    expect(
      AnalyticsManager.setUserPropertyForAnalyticsId
    ).to.have.been.calledWith(
      'analytics-id',
      'split-test-prereq-flag-1',
      'enabled'
    )
  })

  it("records the prerequisite's own resolved assignment even when that resolution is not 'enabled'", async function () {
    SessionManager.isUserLoggedIn.returns(true)
    const assignment = await SplitTestHandler.promises.getAssignment(
      req,
      res,
      'dependent-test'
    )
    await SplitTestHandler.promises._flushPendingAssignments()

    expect(assignment.variant).to.equal('default')
    // The dependent test is inactive (assignment not recorded)
    expect(UserUpdater.promises.updateUser).to.not.have.been.calledWithMatch(
      sinon.match.any,
      { $addToSet: { 'splitTests.dependent-test': sinon.match.object } }
    )
    // The prerequisite test is active (assignment is recorded)
    expect(UserUpdater.promises.updateUser).to.have.been.calledWithMatch(
      sinon.match.any,
      {
        $addToSet: {
          'splitTests.prereq-flag': sinon.match({
            variantName: 'default',
            versionNumber: 1,
            phase: 'release',
          }),
        },
      }
    )
    expect(
      AnalyticsManager.setUserPropertyForAnalyticsId
    ).to.have.been.calledWith(
      'analytics-id',
      'split-test-prereq-flag-1',
      'default'
    )
  })

  it('does not re-fire the prerequisite analytics property write when revalidating a cache hit', async function () {
    SessionManager.isUserLoggedIn.returns(true)
    const dependentTest = cachedSplitTests.get('dependent-test')
    const currentVersion = dependentTest.versions[0]
    cachedSplitTests.set('prereq-flag', makePrereqFlag(100))
    SplitTestUserGetter.promises.getUser.resolves({
      _id: new ObjectId('abc123abc123abc123abc123'),
      analyticsId: 'analytics-id',
      splitTests: {
        'prereq-flag': [
          {
            variantName: 'enabled',
            versionNumber: 1,
            assignedAt: new Date(),
            phase: 'release',
          },
        ],
      },
    })

    // First resolution: no cache yet, so deriving prereq-flag is legitimate.
    await SplitTestHandler.promises.getAssignment(req, res, 'dependent-test')
    await SplitTestHandler.promises._flushPendingAssignments()

    // Warm the cache: same variant, same prerequisite, nothing changed.
    SplitTestSessionHandler.getCachedVariant
      .withArgs(req.session, 'dependent-test', currentVersion)
      .returns('variant-1')
    AnalyticsManager.setUserPropertyForAnalyticsId.resetHistory()

    // Second resolution hits the cache for 'dependent-test'.
    await SplitTestHandler.promises.getAssignment(req, res, 'dependent-test')

    expect(
      AnalyticsManager.setUserPropertyForAnalyticsId
    ).to.not.have.been.calledWithMatch(
      sinon.match.any,
      'split-test-prereq-flag-1',
      sinon.match.any
    )
  })

  describe('when the prerequisite cannot be evaluated', function () {
    function setInactivePrereqFlag() {
      const prereqFlag = makePrereqFlag(0)
      prereqFlag.versions[0].active = false
      cachedSplitTests.set('prereq-flag', prereqFlag)
    }

    function setArchivedPrereqFlag() {
      const prereqFlag = makePrereqFlag(0)
      prereqFlag.archived = true
      cachedSplitTests.set('prereq-flag', prereqFlag)
    }

    describe('for an anonymous user', function () {
      beforeEach(function () {
        AnalyticsManager.getIdsFromSession.returns({
          analyticsId: 'anonymous-analytics-id',
        })
      })

      it('assigns the dependent test when the prerequisite does not exist', async function () {
        cachedSplitTests.delete('prereq-flag')

        const assignment = await SplitTestHandler.promises.getAssignment(
          req,
          res,
          'dependent-test'
        )

        expect(assignment.variant).to.equal('variant-1')
      })

      it('assigns the dependent test when the prerequisite is archived', async function () {
        setArchivedPrereqFlag()

        const assignment = await SplitTestHandler.promises.getAssignment(
          req,
          res,
          'dependent-test'
        )

        expect(assignment.variant).to.equal('variant-1')
      })

      it('assigns the dependent test when the prerequisite is inactive', async function () {
        setInactivePrereqFlag()

        const assignment = await SplitTestHandler.promises.getAssignment(
          req,
          res,
          'dependent-test'
        )

        expect(assignment.variant).to.equal('variant-1')
      })
    })

    describe('for a logged-in user', function () {
      beforeEach(function () {
        SessionManager.isUserLoggedIn.returns(true)
      })

      it('assigns the dependent test when the prerequisite is archived', async function () {
        setArchivedPrereqFlag()

        const assignment = await SplitTestHandler.promises.getAssignment(
          req,
          res,
          'dependent-test'
        )

        expect(assignment.variant).to.equal('variant-1')
      })

      it('assigns the dependent test when the prerequisite is inactive', async function () {
        // rolloutPercent 0, so this can't come from the prerequisite's stripes
        setInactivePrereqFlag()

        const assignment = await SplitTestHandler.promises.getAssignment(
          req,
          res,
          'dependent-test'
        )

        expect(assignment.variant).to.equal('variant-1')
      })
    })
  })

  describe('with a dev-toolbar override on the prerequisite', function () {
    let Settings, devToolbar

    beforeEach(async function () {
      // the instance SplitTestHandler was imported with
      Settings = (await import('@overleaf/settings')).default
      devToolbar = Settings.devToolbar
      Settings.devToolbar = { ...devToolbar, enabled: true }
    })

    afterEach(function () {
      Settings.devToolbar = devToolbar
    })

    it('assigns the dependent test for a logged-in user when the prerequisite is overridden to enabled', async function () {
      SessionManager.isUserLoggedIn.returns(true)
      req.session.splitTestOverrides = { 'prereq-flag': 'enabled' }

      const assignment = await SplitTestHandler.promises.getAssignment(
        req,
        res,
        'dependent-test'
      )

      expect(assignment.variant).to.equal('variant-1')
    })

    it('gates the dependent test for a logged-in user when the prerequisite is overridden to default', async function () {
      SessionManager.isUserLoggedIn.returns(true)
      cachedSplitTests.set('prereq-flag', makePrereqFlag(100))
      req.session.splitTestOverrides = { 'prereq-flag': 'default' }

      const assignment = await SplitTestHandler.promises.getAssignment(
        req,
        res,
        'dependent-test'
      )

      expect(assignment.variant).to.equal('default')
    })

    it('assigns the dependent test for an anonymous user when the prerequisite is overridden to enabled', async function () {
      AnalyticsManager.getIdsFromSession.returns({
        analyticsId: 'anonymous-analytics-id',
      })
      req.session.splitTestOverrides = { 'prereq-flag': 'enabled' }

      const assignment = await SplitTestHandler.promises.getAssignment(
        req,
        res,
        'dependent-test'
      )

      expect(assignment.variant).to.equal('variant-1')
    })
  })

  it("does not store the prerequisite assignment in the session when a logged-in user's record is missing", async function () {
    SessionManager.isUserLoggedIn.returns(true)
    AnalyticsManager.getIdsFromSession.returns({
      userId: 'abc123abc123',
      analyticsId: 'analytics-id',
    })
    SplitTestUserGetter.promises.getUser.resolves(null)
    cachedSplitTests.set('prereq-flag', makePrereqFlag(100))

    await SplitTestHandler.promises.getAssignment(req, res, 'dependent-test')

    expect(
      SplitTestSessionHandler.promises.appendAssignment
    ).to.not.have.been.calledWithMatch(sinon.match.any, {
      splitTestName: 'prereq-flag',
    })
  })

  describe('projection scoping', function () {
    beforeEach(function () {
      // Only a user with a pre-existing 'enabled' assignment for prereq-flag stays enrolled
      cachedSplitTests.set(
        'prereq-flag',
        makePrereqFlag(100, { userLimit: 1, userCount: 1 })
      )
      fullUser = {
        _id: new ObjectId('abc123abc123abc123abc123'),
        analyticsId: 'analytics-id',
        splitTests: {
          'prereq-flag': [
            {
              variantName: 'enabled',
              versionNumber: 1,
              assignedAt: new Date(),
              phase: 'release',
            },
          ],
        },
      }
      SplitTestUserGetter.promises.getUser.callsFake(
        async (id, splitTestName) => projectSplitTests(fullUser, splitTestName)
      )
    })

    it('fetches the prerequisite field so an existing prerequisite assignment is honoured', async function () {
      const assignment = await SplitTestHandler.promises.getAssignment(
        req,
        res,
        'dependent-test'
      )

      expect(assignment.variant).to.equal('variant-1')
      expect(SplitTestUserGetter.promises.getUser).to.have.been.calledOnce
    })

    it('honours an existing prerequisite assignment when revalidating a cached assignment', async function () {
      SessionManager.isUserLoggedIn.returns(true)
      const dependentTest = cachedSplitTests.get('dependent-test')
      const currentVersion = dependentTest.versions[0]
      SplitTestSessionHandler.getCachedVariant
        .withArgs(req.session, 'dependent-test', currentVersion)
        .returns('variant-1')

      const assignment = await SplitTestHandler.promises.getAssignment(
        req,
        res,
        'dependent-test'
      )

      expect(assignment.variant).to.equal('variant-1')
    })

    it('does not re-record the prerequisite assignment while revalidating a cache hit', async function () {
      SessionManager.isUserLoggedIn.returns(true)
      const dependentTest = cachedSplitTests.get('dependent-test')
      const currentVersion = dependentTest.versions[0]
      SplitTestSessionHandler.getCachedVariant
        .withArgs(req.session, 'dependent-test', currentVersion)
        .returns('variant-1')

      const assignment = await SplitTestHandler.promises.getAssignment(
        req,
        res,
        'dependent-test'
      )
      await SplitTestHandler.promises._flushPendingAssignments()

      expect(assignment.variant).to.equal('variant-1')
      expect(UserUpdater.promises.updateUser).to.not.have.been.calledWithMatch(
        sinon.match.any,
        {
          $addToSet: { 'splitTests.prereq-flag': sinon.match.object },
        }
      )
    })
  })

  describe('getAssignmentForMongoUser with a provided user', function () {
    let existingPrereqAssignment

    beforeEach(function () {
      cachedSplitTests.set('prereq-flag', makePrereqFlag(100))
      existingPrereqAssignment = {
        variantName: 'enabled',
        versionNumber: 1,
        phase: 'release',
        assignedAt: new Date(),
      }
      // The prerequisite assignment genuinely exists for this user...
      fullUser = {
        _id: new ObjectId('abc123abc123abc123abc123'),
        analyticsId: 'analytics-id',
        splitTests: {
          'prereq-flag': [existingPrereqAssignment],
        },
      }
      // ...so a stray fetch would find it.
      SplitTestUserGetter.promises.getUser.callsFake(
        async (id, splitTestName) => projectSplitTests(fullUser, splitTestName)
      )
    })

    it('does not re-record the prerequisite assignment when the full record is provided', async function () {
      const assignment =
        await SplitTestHandler.promises.getAssignmentForMongoUser(
          fullUser,
          'dependent-test'
        )
      await SplitTestHandler.promises._flushPendingAssignments()

      expect(assignment.variant).to.equal('variant-1')
      expect(UserUpdater.promises.updateUser).to.not.have.been.calledWithMatch(
        sinon.match.any,
        {
          $addToSet: { 'splitTests.prereq-flag': sinon.match.object },
        }
      )
    })

    it('does not fetch the user again when the provided user has no prerequisite assignment', async function () {
      const neverAssignedUser = { ...fullUser, splitTests: {} }
      SplitTestUserGetter.promises.getUser.callsFake(
        async (id, splitTestName) =>
          projectSplitTests(neverAssignedUser, splitTestName)
      )

      await SplitTestHandler.promises.getAssignmentForMongoUser(
        neverAssignedUser,
        'dependent-test'
      )
      await SplitTestHandler.promises._flushPendingAssignments()

      expect(SplitTestUserGetter.promises.getUser).to.not.have.been.called
    })
  })

  describe('getProjectionForMongoUser', function () {
    it('includes the prerequisite split test name in the projection', async function () {
      const projection =
        await SplitTestHandler.promises.getProjectionForMongoUser(
          'dependent-test'
        )

      expect(SplitTestUserGetter._getProjection).to.have.been.calledWith([
        'dependent-test',
        'prereq-flag',
      ])
      expect(projection).to.equal('the-projection')
    })

    it('omits the prerequisite from the projection when the split test has none', async function () {
      await SplitTestHandler.promises.getProjectionForMongoUser('active-test')

      expect(SplitTestUserGetter._getProjection).to.have.been.calledWith([
        'active-test',
      ])
    })
  })

  describe('split_test_prerequisite metric', function () {
    beforeEach(function () {
      Metrics.inc.resetHistory()
    })

    function expectOutcome(outcome) {
      expect(Metrics.inc).to.have.been.calledWith(
        'split_test_prerequisite',
        1,
        { prerequisite: 'prereq-flag', outcome }
      )
    }

    it('records satisfied when the user is enabled for the prerequisite', async function () {
      cachedSplitTests.set('prereq-flag', makePrereqFlag(100))

      await SplitTestHandler.promises.getAssignment(req, res, 'dependent-test')

      expectOutcome('satisfied')
    })

    it('records blocked when the user is not enabled for the prerequisite', async function () {
      await SplitTestHandler.promises.getAssignment(req, res, 'dependent-test')

      expectOutcome('blocked')
    })

    it('records missing_or_inactive when the prerequisite does not exist', async function () {
      cachedSplitTests.delete('prereq-flag')

      await SplitTestHandler.promises.getAssignment(req, res, 'dependent-test')

      expectOutcome('missing_or_inactive')
    })

    it('records missing_or_inactive when the prerequisite is inactive', async function () {
      const prereqFlag = makePrereqFlag(0)
      prereqFlag.versions[0].active = false
      cachedSplitTests.set('prereq-flag', prereqFlag)

      await SplitTestHandler.promises.getAssignment(req, res, 'dependent-test')

      expectOutcome('missing_or_inactive')
    })

    it('records override when a dev-toolbar override applies to the prerequisite', async function () {
      const Settings = (await import('@overleaf/settings')).default
      const devToolbar = Settings.devToolbar
      Settings.devToolbar = { ...devToolbar, enabled: true }
      req.session.splitTestOverrides = { 'prereq-flag': 'enabled' }
      try {
        await SplitTestHandler.promises.getAssignment(
          req,
          res,
          'dependent-test'
        )
      } finally {
        Settings.devToolbar = devToolbar
      }

      expectOutcome('override')
    })

    it('does not record the metric for a split test without a prerequisite', async function () {
      await SplitTestHandler.promises.getAssignment(req, res, 'active-test')

      expect(Metrics.inc).to.not.have.been.calledWith('split_test_prerequisite')
    })
  })
})
