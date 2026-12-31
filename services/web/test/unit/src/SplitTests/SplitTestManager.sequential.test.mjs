import { describe, afterAll, beforeAll, beforeEach, it, expect } from 'vitest'
import mongodb from 'mongodb-legacy'
import {
  cleanupTestDatabase,
  closeConnectionForTests,
  waitForDb,
} from '../../../../app/src/infrastructure/mongodb.mjs'
import { SplitTest } from '../../../../app/src/models/SplitTest.mts'
import SplitTestManager from '../../../../app/src/Features/SplitTests/SplitTestManager.mts'
import SplitTestUtils from '../../../../app/src/Features/SplitTests/SplitTestUtils.mts'
import Errors from '../../../../app/src/Features/Errors/Errors.js'

const { ObjectId } = mongodb

function activeVersion(overrides = {}) {
  return {
    versionNumber: 1,
    phase: 'release',
    active: true,
    variants: [
      {
        name: 'enabled',
        rolloutPercent: 50,
      },
    ],
    ...overrides,
  }
}

describe('SplitTestManager', function () {
  beforeAll(async function () {
    await waitForDb()
  })
  beforeAll(cleanupTestDatabase)

  afterAll(closeConnectionForTests)

  beforeEach(async function () {
    // The global test bootstrap deregisters every mongoose model after each
    // test, so 'User' needs re-registering before every test that calls
    // SplitTestManager code that populates 'archivedBy' / 'versions.author'.
    await import('../../../../app/src/models/User.mjs')
    await SplitTest.deleteMany({}).exec()
  })

  describe('getEligiblePrerequisiteNames', function () {
    beforeEach(async function () {
      await SplitTest.create([
        { name: 'flag-a', versions: [activeVersion()] },
        { name: 'flag-b', versions: [activeVersion()] },
        { name: 'flag-archived', archived: true, versions: [activeVersion()] },
        { name: 'flag-inactive', versions: [activeVersion({ active: false })] },
        {
          name: 'flag-with-prerequisite',
          versions: [activeVersion({ prerequisite: 'flag-a' })],
        },
      ])
    })

    it('only returns non-archived split tests whose active version has no prerequisite', async function () {
      const names = await SplitTestManager.getEligiblePrerequisiteNames()
      expect(names).to.deep.equal(['flag-a', 'flag-b'])
    })

    it('excludes a split test whose current version has a prerequisite', async function () {
      await SplitTest.create({
        name: 'flag-now-gated',
        versions: [
          activeVersion({ versionNumber: 1 }),
          activeVersion({ versionNumber: 2, prerequisite: 'flag-a' }),
        ],
      })

      const names = await SplitTestManager.getEligiblePrerequisiteNames()
      expect(names).not.to.include('flag-now-gated')
    })

    it('excludes a split test whose current version is inactive', async function () {
      await SplitTest.create({
        name: 'flag-now-inactive',
        versions: [
          activeVersion({ versionNumber: 1 }),
          activeVersion({ versionNumber: 2, active: false }),
        ],
      })

      const names = await SplitTestManager.getEligiblePrerequisiteNames()
      expect(names).not.to.include('flag-now-inactive')
    })
  })

  describe('createSplitTest with a prerequisite', function () {
    it('rejects a prerequisite that itself has a prerequisite', async function () {
      // 'chained-flag' already depends on another flag
      await SplitTest.create({
        name: 'chained-flag',
        versions: [activeVersion({ prerequisite: 'root-flag' })],
      })

      await expect(
        SplitTestManager.createSplitTest(
          {
            name: 'new-flag',
            configuration: {
              phase: 'release',
              active: true,
              analyticsEnabled: true,
              variants: [{ name: 'enabled', rolloutPercent: 100 }],
              prerequisite: 'chained-flag',
            },
          },
          new ObjectId()
        )
      ).to.eventually.be.rejectedWith(Errors.InvalidError)
    })

    it('rejects a flag being set as its own prerequisite', async function () {
      await expect(
        SplitTestManager.createSplitTest(
          {
            name: 'new-flag',
            configuration: {
              phase: 'release',
              active: true,
              analyticsEnabled: true,
              variants: [{ name: 'enabled', rolloutPercent: 100 }],
              prerequisite: 'new-flag',
            },
          },
          new ObjectId()
        )
      ).to.eventually.be.rejectedWith(Errors.InvalidError)
    })
  })

  describe('updateSplitTestConfig with a prerequisite', function () {
    it('rejects a prerequisite that itself has a prerequisite', async function () {
      // 'chained-flag' already depends on another flag
      await SplitTest.create([
        { name: 'dependent-flag', versions: [activeVersion()] },
        {
          name: 'chained-flag',
          versions: [activeVersion({ prerequisite: 'root-flag' })],
        },
      ])

      await expect(
        SplitTestManager.updateSplitTestConfig({
          name: 'dependent-flag',
          configuration: {
            phase: 'release',
            variants: [],
            prerequisite: 'chained-flag',
          },
        })
      ).to.eventually.be.rejectedWith(Errors.InvalidError)
    })

    it('rejects a flag being set as its own prerequisite', async function () {
      await SplitTest.create({
        name: 'self-flag',
        versions: [activeVersion()],
      })

      await expect(
        SplitTestManager.updateSplitTestConfig({
          name: 'self-flag',
          configuration: {
            phase: 'release',
            variants: [],
            prerequisite: 'self-flag',
          },
        })
      ).to.eventually.be.rejectedWith(Errors.InvalidError)
    })

    it('rejects deactivating a flag that another active flag depends on as a prerequisite', async function () {
      await SplitTest.create([
        { name: 'prereq-flag', versions: [activeVersion()] },
        {
          name: 'dependent-flag',
          versions: [activeVersion({ prerequisite: 'prereq-flag' })],
        },
      ])

      await expect(
        SplitTestManager.updateSplitTestConfig({
          name: 'prereq-flag',
          configuration: {
            phase: 'release',
            active: false,
            variants: [],
          },
        })
      ).to.eventually.be.rejectedWith(Errors.InvalidError)
    })

    it('allows deactivating a flag once no active flag depends on it', async function () {
      await SplitTest.create({
        name: 'prereq-flag',
        versions: [activeVersion()],
      })

      const updated = await SplitTestManager.updateSplitTestConfig(
        {
          name: 'prereq-flag',
          configuration: {
            phase: 'release',
            active: false,
            analyticsEnabled: true,
            variants: [{ name: 'enabled', rolloutPercent: 50 }],
          },
        },
        new ObjectId()
      )

      expect(SplitTestUtils.getHighestVersion(updated).active).to.be.false
    })
  })

  describe('archive', function () {
    it('rejects archiving a flag that another active flag depends on as a prerequisite', async function () {
      await SplitTest.create([
        { name: 'prereq-flag', versions: [activeVersion()] },
        {
          name: 'dependent-flag',
          versions: [activeVersion({ prerequisite: 'prereq-flag' })],
        },
      ])

      await expect(
        SplitTestManager.archive('prereq-flag', new ObjectId())
      ).to.eventually.be.rejectedWith(Errors.InvalidError)
    })

    it('allows archiving a flag once no active flag depends on it', async function () {
      await SplitTest.create({
        name: 'prereq-flag',
        versions: [activeVersion()],
      })

      const archived = await SplitTestManager.archive(
        'prereq-flag',
        new ObjectId()
      )

      expect(archived.archived).to.be.true
    })

    it('allows archiving a flag once a dependent flag drops it as a prerequisite in a later version', async function () {
      await SplitTestManager.createSplitTest(
        {
          name: 'prereq-flag',
          configuration: {
            phase: 'release',
            active: true,
            analyticsEnabled: true,
            variants: [{ name: 'enabled', rolloutPercent: 100 }],
          },
        },
        new ObjectId()
      )
      await SplitTestManager.createSplitTest(
        {
          name: 'dependent-flag',
          configuration: {
            phase: 'release',
            active: true,
            analyticsEnabled: true,
            variants: [{ name: 'enabled', rolloutPercent: 100 }],
            prerequisite: 'prereq-flag',
          },
        },
        new ObjectId()
      )

      // v2 of 'dependent-flag' drops the prerequisite
      await SplitTestManager.updateSplitTestConfig(
        {
          name: 'dependent-flag',
          configuration: {
            phase: 'release',
            active: true,
            analyticsEnabled: true,
            variants: [{ name: 'enabled', rolloutPercent: 100 }],
          },
        },
        new ObjectId()
      )

      const archived = await SplitTestManager.archive(
        'prereq-flag',
        new ObjectId()
      )

      expect(archived.archived).to.be.true
    })
  })

  describe('revertToPreviousVersion with a prerequisite', function () {
    it('allows reverting to a version whose prerequisite is still eligible', async function () {
      await SplitTestManager.createSplitTest(
        {
          name: 'prereq-flag',
          configuration: {
            phase: 'release',
            active: true,
            analyticsEnabled: true,
            variants: [{ name: 'enabled', rolloutPercent: 100 }],
          },
        },
        new ObjectId()
      )
      await SplitTestManager.createSplitTest(
        {
          name: 'dependent-flag',
          configuration: {
            phase: 'release',
            active: true,
            analyticsEnabled: true,
            variants: [{ name: 'enabled', rolloutPercent: 100 }],
            prerequisite: 'prereq-flag',
          },
        },
        new ObjectId()
      )

      // v2 of 'dependent-flag' drops the prerequisite
      await SplitTestManager.updateSplitTestConfig(
        {
          name: 'dependent-flag',
          configuration: {
            phase: 'release',
            active: true,
            analyticsEnabled: true,
            variants: [{ name: 'enabled', rolloutPercent: 100 }],
          },
        },
        new ObjectId()
      )

      // revert back to v1, which has the still-eligible 'prereq-flag' prerequisite
      const reverted = await SplitTestManager.revertToPreviousVersion(
        { name: 'dependent-flag', versionNumber: 1 },
        new ObjectId()
      )

      const newVersion = SplitTestUtils.getHighestVersion(reverted)
      expect(newVersion.prerequisite).to.equal('prereq-flag')
    })

    it('rejects reverting to a version whose prerequisite is no longer eligible', async function () {
      await SplitTestManager.createSplitTest(
        {
          name: 'prereq-flag',
          configuration: {
            phase: 'release',
            active: true,
            analyticsEnabled: true,
            variants: [{ name: 'enabled', rolloutPercent: 100 }],
          },
        },
        new ObjectId()
      )
      await SplitTestManager.createSplitTest(
        {
          name: 'dependent-flag',
          configuration: {
            phase: 'release',
            active: true,
            analyticsEnabled: true,
            variants: [{ name: 'enabled', rolloutPercent: 100 }],
            prerequisite: 'prereq-flag',
          },
        },
        new ObjectId()
      )

      // v2 of 'dependent-flag' drops the prerequisite
      await SplitTestManager.updateSplitTestConfig(
        {
          name: 'dependent-flag',
          configuration: {
            phase: 'release',
            active: true,
            analyticsEnabled: true,
            variants: [{ name: 'enabled', rolloutPercent: 100 }],
          },
        },
        new ObjectId()
      )

      // archive the prerequisite
      await SplitTestManager.archive('prereq-flag', new ObjectId())

      await expect(
        SplitTestManager.revertToPreviousVersion(
          { name: 'dependent-flag', versionNumber: 1 },
          new ObjectId()
        )
      ).to.eventually.be.rejectedWith(Errors.InvalidError)
    })
  })
})
