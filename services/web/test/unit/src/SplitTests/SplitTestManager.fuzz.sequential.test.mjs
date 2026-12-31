import {
  describe,
  afterAll,
  beforeAll,
  beforeEach,
  afterEach,
  it,
  expect,
} from 'vitest'
import mongodb from 'mongodb-legacy'
import sinon from 'sinon'
import {
  db,
  waitForDb,
  cleanupTestDatabase,
  closeConnectionForTests,
} from '../../../../app/src/infrastructure/mongodb.mjs'
import { SplitTest } from '../../../../app/src/models/SplitTest.mts'
import SplitTestManager from '../../../../app/src/Features/SplitTests/SplitTestManager.mts'
import SplitTestHandler from '../../../../app/src/Features/SplitTests/SplitTestHandler.mjs'
import SplitTestAssignmentContext from '../../../../app/src/Features/SplitTests/SplitTestAssignmentContext.mts'
import SplitTestUserGetter from '../../../../app/src/Features/SplitTests/SplitTestUserGetter.mts'
import Settings from '@overleaf/settings'

const { ObjectId } = mongodb

// Fuzzes create/update/switch-phase/revert/archive operations against real
// SplitTestManager + Mongo, and checks 3 properties after every mutation:
//
//   P1 - assignment: for every (user, active test), the variant returned by
//        SplitTestHandler matches an oracle computed independently from the
//        stored version data.
//   P2 - prerequisite graph: no active test's prerequisite chain has depth
//        > 1 ("a split test cannot serve as a prerequisite if it has a
//        prerequisite itself").
//   P3 - archive contract: archiving a test succeeds iff no unarchived
//        test's *current* version names it as a prerequisite.
//
//
// Reproducibility: FUZZ_SEED controls the PRNG (and picks a fresh corner of
// the state space per run without losing determinism), FUZZ_ITERATIONS/
// FUZZ_USERS/FUZZ_FLAGS scale the run. On any property violation the test
// throws with the seed and the full operation log, which is enough to turn
// the failure into a minimal fixed test.
const SEED = Number(process.env.FUZZ_SEED ?? 42)
const ITERATIONS = Number(process.env.FUZZ_ITERATIONS ?? 60)
const NUM_USERS = Number(process.env.FUZZ_USERS ?? 20)
const NUM_FLAGS = Number(process.env.FUZZ_FLAGS ?? 15)

// Minimum number of tests that were created with a prerequisite relationship.
const MIN_PREREQ_GATE_PASSES = 3
const PHASES = ['alpha', 'beta', 'release']

// Checks that we covered all of the functionality paths.
const coverage = {
  prereqGatePassed: 0,
  enabledAvailableTotal: 0,
  iterationsWithEnabledAvailable: 0,
}

function countEnabledAvailable(testsByName) {
  let count = 0
  for (const test of testsByName.values()) {
    if (test.archived) continue
    const version = currentVersionOf(test)
    if (!version) continue
    const hasEnabled = version.variants.some(
      v => v.name === 'enabled' && (v.rolloutStripes?.length ?? 0) > 0
    )
    if (hasEnabled) count++
  }
  return count
}

describe('SplitTestManagerFuzz', function () {
  beforeAll(async function () {
    await waitForDb()
  })
  beforeAll(cleanupTestDatabase)
  afterAll(closeConnectionForTests)

  // Ensure that 'saas' mode is enabled so that we use the real logic.
  let previousOverleafSetting
  beforeEach(async function () {
    // The global test bootstrap deregisters every mongoose model after each
    // test, so 'User' needs re-registering before SplitTestManager code that
    // populates 'archivedBy' / 'versions.author'.
    await import('../../../../app/src/models/User.mjs')
    await SplitTest.deleteMany({}).exec()
    await db.users.deleteMany({})
    await SplitTestManager.clearCache()

    previousOverleafSetting = Settings.overleaf
    Settings.overleaf = Settings.overleaf || {}
  })

  afterEach(function () {
    Settings.overleaf = previousOverleafSetting
  })

  it(`explores ${ITERATIONS} operations (seed=${SEED}, users=${NUM_USERS}, flags=${NUM_FLAGS})`, async function () {
    const rng = mulberry32(SEED)
    const users = makeSyntheticUsers(rng, NUM_USERS, SEED)
    await db.users.insertMany(users)

    const flagPool = Array.from(
      { length: NUM_FLAGS },
      (_, i) => `fuzz-flag-${i}`
    )
    const opLog = []
    let testsByName = new Map()

    coverage.prereqGatePassed = 0
    coverage.enabledAvailableTotal = 0
    coverage.iterationsWithEnabledAvailable = 0

    async function refresh() {
      await SplitTestManager.clearCache()
      const raw = await SplitTest.find({}).lean().exec()
      testsByName = new Map(raw.map(t => [t.name, t]))
    }

    for (let i = 0; i < ITERATIONS; i++) {
      const kinds = availableOpKinds(flagPool, testsByName)
      if (kinds.length === 0) continue
      const kind = randChoice(rng, kinds)
      const userId = new ObjectId()

      let op
      if (kind === 'create') {
        op = await doCreate(rng, flagPool, testsByName, userId)
      } else if (kind === 'update') {
        op = await doUpdate(rng, testsByName, userId)
      } else if (kind === 'switchPhase') {
        op = await doSwitchPhase(rng, testsByName, userId)
      } else if (kind === 'revert') {
        op = await doRevert(rng, testsByName, userId)
      } else {
        op = await doArchive(rng, testsByName, userId)
      }
      if (!op) continue
      opLog.push(op)

      if (kind === 'archive') {
        const actualArchivable = op.result === 'applied'
        if (actualArchivable !== op.oracleArchivable) {
          throwFailure(
            `P3 (archive contract) violated at iteration ${i} for '${op.name}': ` +
              `oracle says archivable=${op.oracleArchivable}, actual=${actualArchivable}` +
              (op.error ? ` (error: ${op.error})` : ''),
            opLog
          )
        }
      }

      if (op.result !== 'applied') continue

      await refresh()

      const enabledAvailable = countEnabledAvailable(testsByName)
      coverage.enabledAvailableTotal += enabledAvailable
      if (enabledAvailable > 0) coverage.iterationsWithEnabledAvailable++

      const p2violations = checkPrerequisiteInvariants(testsByName)
      if (p2violations.length > 0) {
        throwFailure(
          `P2 (prerequisite graph) violated at iteration ${i}:\n${p2violations.join('\n')}`,
          opLog
        )
      }

      for (const test of testsByName.values()) {
        if (test.archived) continue
        const version = currentVersionOf(test)
        if (!version?.active) continue
        for (const user of users) {
          const expected = computeAssignment(
            testsByName,
            test.name,
            user
          ).variant
          const { variant: actual } =
            await SplitTestHandler.promises.getAssignmentForMongoUser(
              user,
              test.name,
              { sync: true }
            )

          if (actual !== expected) {
            const percentile = SplitTestHandler.getPercentile(
              user.analyticsId,
              test.name,
              version.phase
            )
            throwFailure(
              `P1 (assignment) violated at iteration ${i}: user ${user._id} ` +
                `test '${test.name}' expected '${expected}', got '${actual}'\n` +
                `user: ${JSON.stringify({ analyticsId: user.analyticsId, alphaProgram: user.alphaProgram, betaProgram: user.betaProgram })}\n` +
                `percentile: ${percentile}\n` +
                `version: ${JSON.stringify(version)}`,
              opLog
            )
          }
        }
      }
    }

    if (coverage.prereqGatePassed < MIN_PREREQ_GATE_PASSES) {
      throwFailure(
        `Coverage guard: the prerequisite gate only resolved to 'enabled' ` +
          `${coverage.prereqGatePassed} time(s) (need >= ${MIN_PREREQ_GATE_PASSES}). ` +
          `P1's handling of the positive prerequisite case ("prerequisite enabled ` +
          `for user") went untested this run.`,
        opLog
      )
    }
  }, 120_000)

  it('keeps a session-cached prerequisite assignment in sync with the prerequisite version', async function () {
    const authorId = new ObjectId()
    const prereqConfig = {
      phase: 'release',
      active: true,
      analyticsEnabled: true,
      variants: [{ name: 'enabled', rolloutPercent: 100 }],
    }

    await SplitTestManager.createSplitTest(
      { name: 'cache-prereq-flag', configuration: prereqConfig },
      authorId
    )
    await SplitTestManager.createSplitTest(
      {
        name: 'cache-dependent-flag',
        configuration: { ...prereqConfig, prerequisite: 'cache-prereq-flag' },
      },
      authorId
    )
    await SplitTestManager.clearCache()

    const [user] = makeSyntheticUsers(mulberry32(SEED), 1, SEED)
    await db.users.insertMany([user])

    // A logged-in session
    const session = { analyticsId: user.analyticsId, user: { _id: user._id } }

    const getUserSpy = sinon.spy(SplitTestUserGetter.promises, 'getUser')
    try {
      const getAssignment = () =>
        SplitTestHandler.promises.getAssignmentForContext(
          SplitTestAssignmentContext.fromRequest(
            { session },
            'cache-dependent-flag'
          )
        )

      // First call: a cache miss, so it has to load the user from Mongo.
      const first = await getAssignment()
      expect(first.variant).to.equal('enabled')
      expect(getUserSpy.callCount).to.equal(1)
      expect(Object.keys(session.cachedSplitTestAssignments)).to.deep.equal([
        'cache-dependent-flag-1:1',
      ])

      // Second call, same session, nothing changed: served from cache
      const second = await getAssignment()
      expect(second.variant).to.equal('enabled')
      expect(getUserSpy.callCount).to.equal(1)

      // Bump the prerequisite's version without touching the dependent test's own version.
      await SplitTestManager.updateSplitTestConfig(
        { name: 'cache-prereq-flag', configuration: prereqConfig },
        authorId
      )
      await SplitTestManager.clearCache()

      // This must be a fresh miss (another user load), not a stale cache hit.
      const third = await getAssignment()
      expect(third.variant).to.equal('enabled')
      expect(getUserSpy.callCount).to.equal(2)
      expect(Object.keys(session.cachedSplitTestAssignments)).to.deep.equal([
        'cache-dependent-flag-1:2',
      ])
    } finally {
      getUserSpy.restore()
    }
  })
})

function throwFailure(message, opLog) {
  const tail = opLog.slice(-40)
  throw new Error(
    `${message}\nSeed: ${SEED}\nLast ${tail.length} operation(s) (of ${opLog.length} total):\n` +
      JSON.stringify(tail, null, 2)
  )
}

// --- deterministic PRNG + generators ---------------------------------------

function mulberry32(seed) {
  let state = seed
  return function () {
    state |= 0
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function randInt(rng, min, max) {
  return min + Math.floor(rng() * (max - min + 1))
}

function randBool(rng, pTrue = 0.5) {
  return rng() < pTrue
}

function randChoice(rng, arr) {
  return arr[randInt(rng, 0, arr.length - 1)]
}

function makeSyntheticUsers(rng, n, seed) {
  const users = []
  for (let i = 0; i < n; i++) {
    users.push({
      _id: new ObjectId(),
      email: `fuzz-${seed}-user-${i}@example.invalid`,
      analyticsId: `fuzz-${seed}-user-${i}`,
      splitTests: {},
      alphaProgram: randBool(rng, 0.3),
      betaProgram: randBool(rng, 0.3),
    })
  }
  return users
}

function generateVariants(rng, { gradual }) {
  const count = gradual ? 1 : randInt(rng, 1, 3)
  let remaining = 100
  const variants = []
  for (let i = 0; i < count; i++) {
    const name = i === 0 && randBool(rng, 0.6) ? 'enabled' : `variant-${i + 1}`
    const isLast = i === count - 1
    const pct = isLast
      ? randInt(rng, 0, remaining)
      : randInt(rng, 0, Math.min(remaining, 60))
    remaining -= pct
    variants.push({ name, rolloutPercent: pct })
  }
  return variants
}

function generateUpdateVariants(rng, existingVariants, gradual) {
  const updated = existingVariants.map(v => ({
    name: v.name,
    rolloutPercent: v.rolloutPercent,
  }))
  let total = updated.reduce((s, v) => s + v.rolloutPercent, 0)
  let room = 100 - total

  // only ever increase an existing variant's rollout - never decrease
  if (room > 0 && randBool(rng, 0.7)) {
    const idx = randInt(rng, 0, updated.length - 1)
    const bump = randInt(rng, 0, room)
    updated[idx].rolloutPercent += bump
    room -= bump
  }
  // occasionally add a brand new variant, only for split tests (not gradual
  // rollouts, which are constrained to a single variant)
  if (!gradual && updated.length < 3 && room > 0 && randBool(rng, 0.3)) {
    const bump = randInt(rng, 0, room)
    updated.push({
      name: `variant-extra-${updated.length + 1}-${randInt(rng, 100, 999)}`,
      rolloutPercent: bump,
    })
  }
  return updated
}

function pickPrerequisite(rng, testsByName, excludeName) {
  const candidates = [...testsByName.values()].filter(
    t => !t.archived && t.name !== excludeName
  )
  // Biased toward actually forming prerequisite relationships
  if (candidates.length === 0 || !randBool(rng, 0.75)) return undefined

  // Bias toward prerequisites that can actually be effective right now
  const canBeEnabled = candidates.filter(t => {
    const version = currentVersionOf(t)
    return version?.variants.some(
      v => v.name === 'enabled' && (v.rolloutStripes?.length ?? 0) > 0
    )
  })
  const pool =
    canBeEnabled.length > 0 && randBool(rng, 0.9) ? canBeEnabled : candidates
  return randChoice(rng, pool).name
}

// --- fuzz operations ---------------------------------------------------------

const OP_KIND_WEIGHTS = {
  create: 3,
  update: 3,
  archive: 1,
  switchPhase: 2,
  revert: 2,
}

function availableOpKinds(flagPool, testsByName) {
  const kinds = []
  if (flagPool.some(n => !testsByName.has(n))) {
    kinds.push(...Array(OP_KIND_WEIGHTS.create).fill('create'))
  }
  const nonArchived = [...testsByName.values()].filter(t => !t.archived)
  if (nonArchived.length > 0) {
    kinds.push(...Array(OP_KIND_WEIGHTS.update).fill('update'))
    kinds.push(...Array(OP_KIND_WEIGHTS.archive).fill('archive'))
  }
  if (nonArchived.some(t => currentVersionOf(t).phase !== 'release')) {
    kinds.push(...Array(OP_KIND_WEIGHTS.switchPhase).fill('switchPhase'))
  }
  if (nonArchived.some(t => t.versions.length >= 2)) {
    kinds.push(...Array(OP_KIND_WEIGHTS.revert).fill('revert'))
  }
  return kinds
}

async function doCreate(rng, flagPool, testsByName, userId) {
  const freeNames = flagPool.filter(n => !testsByName.has(n))
  if (freeNames.length === 0) return null
  const name = randChoice(rng, freeNames)
  const gradual = randBool(rng, 0.3)
  const configuration = {
    phase: randChoice(rng, PHASES),
    active: true,
    analyticsEnabled: !gradual,
    variants: generateVariants(rng, { gradual }),
  }
  const prerequisite = pickPrerequisite(rng, testsByName, name)
  if (prerequisite) configuration.prerequisite = prerequisite

  const op = { kind: 'create', name, configuration }
  try {
    await SplitTestManager.createSplitTest({ name, configuration }, userId)
    op.result = 'applied'
  } catch (err) {
    op.result = 'rejected'
    op.error = err.message
  }
  return op
}

async function doUpdate(rng, testsByName, userId) {
  const candidates = [...testsByName.values()].filter(t => !t.archived)
  if (candidates.length === 0) return null
  const test = randChoice(rng, candidates)
  const lastVersion = currentVersionOf(test)
  const gradual = lastVersion.analyticsEnabled === false

  const configuration = {
    phase: lastVersion.phase,
    active: true,
    analyticsEnabled: lastVersion.analyticsEnabled,
    variants: generateUpdateVariants(rng, lastVersion.variants, gradual),
  }
  const prerequisite = pickPrerequisite(rng, testsByName, test.name)
  if (prerequisite) configuration.prerequisite = prerequisite

  const op = { kind: 'update', name: test.name, configuration }
  try {
    await SplitTestManager.updateSplitTestConfig(
      { name: test.name, configuration },
      userId
    )
    op.result = 'applied'
  } catch (err) {
    op.result = 'rejected'
    op.error = err.message
  }
  return op
}

async function doSwitchPhase(rng, testsByName, userId) {
  const candidates = [...testsByName.values()].filter(
    t => !t.archived && currentVersionOf(t).phase !== 'release'
  )
  if (candidates.length === 0) return null
  const test = randChoice(rng, candidates)
  const op = { kind: 'switchPhase', name: test.name }
  try {
    await SplitTestManager.switchToNextPhase({ name: test.name }, userId)
    op.result = 'applied'
  } catch (err) {
    op.result = 'rejected'
    op.error = err.message
  }
  return op
}

async function doRevert(rng, testsByName, userId) {
  const candidates = [...testsByName.values()].filter(
    t => !t.archived && t.versions.length >= 2
  )
  if (candidates.length === 0) return null
  const test = randChoice(rng, candidates)
  const target = randChoice(rng, test.versions)
  const op = {
    kind: 'revert',
    name: test.name,
    versionNumber: target.versionNumber,
  }
  try {
    await SplitTestManager.revertToPreviousVersion(
      { name: test.name, versionNumber: target.versionNumber },
      userId
    )
    op.result = 'applied'
  } catch (err) {
    op.result = 'rejected'
    op.error = err.message
  }
  return op
}

async function doArchive(rng, testsByName, userId) {
  const candidates = [...testsByName.values()].filter(t => !t.archived)
  if (candidates.length === 0) return null
  const test = randChoice(rng, candidates)
  const oracleArchivable = isArchivableByOracle(test.name, testsByName)
  const op = { kind: 'archive', name: test.name, oracleArchivable }
  try {
    await SplitTestManager.archive(test.name, userId)
    op.result = 'applied'
  } catch (err) {
    op.result = 'rejected'
    op.error = err.message
  }
  return op
}

// --- independent oracle -------------------------------------------------
// Reimplemented of split test assignment logic to avoid tautology

function currentVersionOf(test) {
  return test.versions.reduce(
    (best, v) =>
      best === null || v.versionNumber > best.versionNumber ? v : best,
    null
  )
}

function variantFromStripes(variants, percentile) {
  for (const variant of variants) {
    for (const stripe of variant.rolloutStripes || []) {
      if (percentile >= stripe.start && percentile < stripe.end) {
        return variant.name
      }
    }
  }
  return null
}

function computeAssignment(testsByName, name, user, depth = 0, maxDepth = 8) {
  if (depth > maxDepth) {
    // A real bug (unbounded/cyclic prerequisite chain) should show up as a P2 violation
    return { variant: 'default', depthExceeded: true }
  }
  const test = testsByName.get(name)
  if (!test || test.archived) return { variant: 'default' }

  const version = currentVersionOf(test)
  if (!version || !version.active) return { variant: 'default' }

  if (version.prerequisite) {
    const prereqResult = computeAssignment(
      testsByName,
      version.prerequisite,
      user,
      depth + 1,
      maxDepth
    )
    if (prereqResult.depthExceeded)
      return { variant: 'default', depthExceeded: true }
    if (prereqResult.variant !== 'enabled') return { variant: 'default' }
    coverage.prereqGatePassed++
  }

  const isGradualRollout = version.analyticsEnabled === false
  const phase = version.phase

  if (isGradualRollout) {
    const carriedOver =
      (phase === 'beta' && user.alphaProgram) ||
      (phase === 'release' && (user.alphaProgram || user.betaProgram))
    if (carriedOver) {
      return { variant: version.variants[0]?.name ?? 'default' }
    }
  }

  if (phase === 'alpha' && !user.alphaProgram) return { variant: 'default' }
  if (phase === 'beta' && !user.betaProgram) return { variant: 'default' }

  const percentile = SplitTestHandler.getPercentile(
    user.analyticsId,
    name,
    phase
  )
  const variant = variantFromStripes(version.variants, percentile)
  return { variant: variant ?? 'default' }
}

function checkPrerequisiteInvariants(testsByName) {
  const violations = []
  for (const test of testsByName.values()) {
    if (test.archived) continue
    const version = currentVersionOf(test)
    if (!version?.active || !version.prerequisite) continue

    const prereqName = version.prerequisite
    if (prereqName === test.name) {
      violations.push(`'${test.name}' is its own prerequisite`)
      continue
    }
    const prereq = testsByName.get(prereqName)
    if (!prereq) continue // dangling reference: not this invariant's concern
    const prereqVersion = currentVersionOf(prereq)
    if (prereqVersion?.prerequisite) {
      violations.push(
        `'${test.name}' depends on '${prereqName}', which itself depends on ` +
          `'${prereqVersion.prerequisite}' (chain depth > 1)`
      )
    }
  }
  return violations
}

function isArchivableByOracle(name, testsByName) {
  for (const test of testsByName.values()) {
    if (test.name === name || test.archived) continue
    const version = currentVersionOf(test)
    if (version?.active && version.prerequisite === name) {
      return false
    }
  }
  return true
}
