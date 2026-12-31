import { beforeEach, describe, expect, it, vi } from 'vitest'
import Path from 'node:path'
import sinon from 'sinon'
import mongodb from 'mongodb-legacy'

const { ObjectId } = mongodb

const MODULE_PATH = Path.join(
  import.meta.dirname,
  '../../../../app/src/Features/SplitTests/SplitTestSessionHandler'
)

describe('SplitTestSessionHandler', function () {
  beforeEach(async function (ctx) {
    ctx.SplitTestCache = {
      get: sinon.stub().resolves(),
    }
    ctx.SplitTestUserGetter = {}

    ctx.SplitTestCache.get = sinon.stub().resolves(
      new Map(
        Object.entries({
          'anon-test-1': {
            _id: '661f92a4669764bb03f73e37',
            name: 'anon-test-1',
            versions: [
              {
                versionNumber: 1,
                variants: [
                  {
                    name: 'enabled',
                  },
                ],
              },
            ],
          },
          'anon-test-2': {
            _id: '661f92a9d68ea711d6bf2df4',
            name: 'anon-test-2',
            versions: [
              {
                versionNumber: 1,
                variants: [
                  {
                    name: 'v-1',
                  },
                  {
                    name: 'v-2',
                  },
                ],
              },
            ],
          },
        })
      )
    )

    vi.doMock('../../../../app/src/Features/SplitTests/SplitTestCache.mts', () => ({
      default: ctx.SplitTestCache,
    }))

    vi.doMock(
      '../../../../app/src/Features/SplitTests/SplitTestUserGetter.mts',
      () => ({
        default: ctx.SplitTestUserGetter,
      })
    )

    vi.doMock('mongodb-legacy', () => ({
      default: { ObjectId },
    }))

    ctx.SplitTestSessionHandler = (await import(MODULE_PATH)).default
  })

  it('should read from the splitTests field', async function (ctx) {
    const session = {
      splitTests: {
        'anon-test-1': [
          {
            variantName: 'default',
            versionNumber: 1,
            phase: 'release',
            assignedAt: new Date(1712872800000), // 2024-04-11 22:00:00
          },
        ],
        'anon-test-2': [
          {
            variantName: 'default',
            versionNumber: 1,
            phase: 'release',
            assignedAt: new Date(1712307600000), // 2024-04-05 09:00:00
          },
          {
            variantName: 'v-2',
            versionNumber: 2,
            phase: 'release',
            assignedAt: new Date(1712581200000), // 2024-04-08 13:00:00
          },
        ],
      },
      sta: ``,
    }

    const assignments =
      await ctx.SplitTestSessionHandler.promises.getAssignments(session)
    expect(assignments).to.deep.equal({
      'anon-test-1': [
        {
          variantName: 'default',
          versionNumber: 1,
          phase: 'release',
          assignedAt: new Date(1712872800000),
        },
      ],
      'anon-test-2': [
        {
          variantName: 'default',
          versionNumber: 1,
          phase: 'release',
          assignedAt: new Date(1712307600000),
        },
        {
          variantName: 'v-2',
          versionNumber: 2,
          phase: 'release',
          assignedAt: new Date(1712581200000),
        },
      ],
    })
  })

  it('should read from the sta field', async function (ctx) {
    ctx.SplitTestCache.get = sinon.stub().resolves(
      new Map(
        Object.entries({
          'anon-test-1': {
            _id: '661f92a4669764bb03f73e37',
            name: 'anon-test-1',
            versions: [
              {
                versionNumber: 1,
                variants: [
                  {
                    name: 'enabled',
                  },
                ],
              },
            ],
          },
          'anon-test-2': {
            _id: '661f92a9d68ea711d6bf2df4',
            name: 'anon-test-2',
            versions: [
              {
                versionNumber: 1,
                variants: [
                  {
                    name: 'v-1',
                  },
                  {
                    name: 'v-2',
                  },
                ],
              },
            ],
          },
        })
      )
    )
    const session = {
      sta: `Zh+SpGaXZLsD9z43_1=d:sbrvs0;Zh+SqdaOpxHWvy30_1=d:sbtqg0;Zh+SqdaOpxHWvy30_2=1:sbsi00`,
    }

    const assignments =
      await ctx.SplitTestSessionHandler.promises.getAssignments(session)
    expect(assignments).to.deep.equal({
      'anon-test-1': [
        {
          variantName: 'default',
          versionNumber: 1,
          phase: 'release',
          assignedAt: new Date(1712829600000),
        },
      ],
      'anon-test-2': [
        {
          variantName: 'default',
          versionNumber: 1,
          phase: 'release',
          assignedAt: new Date(1712916000000),
        },
        {
          variantName: 'v-2',
          versionNumber: 2,
          phase: 'release',
          assignedAt: new Date(1712858400000),
        },
      ],
    })
  })

  it('should deduplicate entries from the sta field', async function (ctx) {
    ctx.SplitTestCache.get = sinon.stub().resolves(
      new Map(
        Object.entries({
          'anon-test-1': {
            _id: '661f92a4669764bb03f73e37',
            name: 'anon-test-1',
            versions: [
              {
                versionNumber: 1,
                variants: [
                  {
                    name: 'enabled',
                  },
                ],
              },
            ],
          },
          'anon-test-2': {
            _id: '661f92a9d68ea711d6bf2df4',
            name: 'anon-test-2',
            versions: [
              {
                versionNumber: 1,
                variants: [
                  {
                    name: 'v-1',
                  },
                  {
                    name: 'v-2',
                  },
                ],
              },
            ],
          },
        })
      )
    )
    const session = {
      sta: `Zh+SpGaXZLsD9z43_1=d:sbrvs0;Zh+SqdaOpxHWvy30_1=d:sbtqg0;Zh+SqdaOpxHWvy30_1=d:sbtqg0;Zh+SpGaXZLsD9z43_1=d:sbrvs0;Zh+SqdaOpxHWvy30_2=1:sbsi00;Zh+SqdaOpxHWvy30_1=d:sbtqg0`,
    }

    const assignments =
      await ctx.SplitTestSessionHandler.promises.getAssignments(session)
    expect(assignments).to.deep.equal({
      'anon-test-1': [
        {
          variantName: 'default',
          versionNumber: 1,
          phase: 'release',
          assignedAt: new Date(1712829600000),
        },
      ],
      'anon-test-2': [
        {
          variantName: 'default',
          versionNumber: 1,
          phase: 'release',
          assignedAt: new Date(1712916000000),
        },
        {
          variantName: 'v-2',
          versionNumber: 2,
          phase: 'release',
          assignedAt: new Date(1712858400000),
        },
      ],
    })
  })

  it('should merge assignments from both splitTests and sta fields', async function (ctx) {
    const session = {
      splitTests: {
        'anon-test-1': [
          {
            variantName: 'default',
            versionNumber: 1,
            phase: 'release',
            assignedAt: new Date(1712872800000),
          },
        ],
        'anon-test-2': [
          {
            variantName: 'default',
            versionNumber: 1,
            phase: 'release',
            assignedAt: new Date(1712307600000),
          },
        ],
      },
      sta: `Zh+SqdaOpxHWvy30_2=1:sbsi00`,
    }

    const assignments =
      await ctx.SplitTestSessionHandler.promises.getAssignments(session)
    expect(assignments).to.deep.equal({
      'anon-test-1': [
        {
          variantName: 'default',
          versionNumber: 1,
          phase: 'release',
          assignedAt: new Date(1712872800000),
        },
      ],
      'anon-test-2': [
        {
          variantName: 'v-2',
          versionNumber: 2,
          phase: 'release',
          assignedAt: new Date(1712858400000),
        },
        {
          variantName: 'default',
          versionNumber: 1,
          phase: 'release',
          assignedAt: new Date(1712307600000),
        },
      ],
    })
  })

  describe('appendAssignment', function () {
    it('should not append a duplicate token for an already-recorded assignment', async function (ctx) {
      const session = {}
      const assignment = {
        splitTestId: new ObjectId('661f92a4669764bb03f73e37'),
        splitTestName: 'anon-test-1',
        versionNumber: 1,
        variantName: 'enabled',
        assignedAt: new Date(1712872800000),
      }

      await ctx.SplitTestSessionHandler.promises.appendAssignment(
        session,
        assignment
      )
      await ctx.SplitTestSessionHandler.promises.appendAssignment(
        session,
        assignment
      )

      expect(session.sta.split(';')).to.have.lengthOf(1)
    })
  })

  describe('clearCachedVariant', function () {
    it('should remove all cached entries for a given split test name', function (ctx) {
      const session = {
        cachedSplitTestAssignments: {
          'my-test-1': 'variant-1',
          'my-test-2': 'variant-2',
          'other-test-1': 'variant-1',
        },
      }
      ctx.SplitTestSessionHandler.clearCachedVariant(session, 'my-test')
      expect(session.cachedSplitTestAssignments).to.deep.equal({
        'other-test-1': 'variant-1',
      })
    })

    it('should handle split test names with hyphens correctly', function (ctx) {
      const session = {
        cachedSplitTestAssignments: {
          'monthly-texlive-1': 'enabled',
          'monthly-texlive-2': 'enabled',
          'monthly-1': 'variant-1',
        },
      }
      ctx.SplitTestSessionHandler.clearCachedVariant(session, 'monthly-texlive')
      expect(session.cachedSplitTestAssignments).to.deep.equal({
        'monthly-1': 'variant-1',
      })
    })

    it('should do nothing when session has no cached assignments', function (ctx) {
      const session = {}
      ctx.SplitTestSessionHandler.clearCachedVariant(session, 'my-test')
      expect(session.cachedSplitTestAssignments).to.be.undefined
    })

    it('should do nothing when there are no matching entries', function (ctx) {
      const session = {
        cachedSplitTestAssignments: {
          'other-test-1': 'variant-1',
        },
      }
      ctx.SplitTestSessionHandler.clearCachedVariant(session, 'my-test')
      expect(session.cachedSplitTestAssignments).to.deep.equal({
        'other-test-1': 'variant-1',
      })
    })

    it('should remove entries keyed with a prerequisite version suffix', function (ctx) {
      const session = {
        cachedSplitTestAssignments: {
          'monthly-texlive-1:3': 'enabled',
          'monthly-texlive-2:4': 'enabled',
          'monthly-1': 'variant-1',
        },
      }
      ctx.SplitTestSessionHandler.clearCachedVariant(session, 'monthly-texlive')
      expect(session.cachedSplitTestAssignments).to.deep.equal({
        'monthly-1': 'variant-1',
      })
    })
  })

  describe('getCachedVariant and setVariantInCache', function () {
    it('is a hit only when the prerequisite version matches what it was cached with', function (ctx) {
      const session = {}
      ctx.SplitTestSessionHandler.setVariantInCache({
        session,
        splitTestName: 'dependent-test',
        currentVersion: { versionNumber: 1 },
        prerequisiteVersionNumber: 3,
        selectedVariantName: 'variant-1',
        activeForUser: true,
      })

      expect(
        ctx.SplitTestSessionHandler.getCachedVariant(
          session,
          'dependent-test',
          { versionNumber: 1 },
          3
        )
      ).to.equal('variant-1')

      expect(
        ctx.SplitTestSessionHandler.getCachedVariant(
          session,
          'dependent-test',
          { versionNumber: 1 },
          4
        )
      ).to.be.undefined
    })

    it('does not confuse a cache entry with no prerequisite for one with a prerequisite version', function (ctx) {
      const session = {}
      ctx.SplitTestSessionHandler.setVariantInCache({
        session,
        splitTestName: 'plain-test',
        currentVersion: { versionNumber: 1 },
        selectedVariantName: 'variant-1',
        activeForUser: true,
      })

      expect(
        ctx.SplitTestSessionHandler.getCachedVariant(
          session,
          'plain-test',
          { versionNumber: 1 },
          1
        )
      ).to.be.undefined

      expect(
        ctx.SplitTestSessionHandler.getCachedVariant(session, 'plain-test', {
          versionNumber: 1,
        })
      ).to.equal('variant-1')
    })

    it('overwrites a previous entry for the same test when the prerequisite version changes', function (ctx) {
      const session = {}
      ctx.SplitTestSessionHandler.setVariantInCache({
        session,
        splitTestName: 'dependent-test',
        currentVersion: { versionNumber: 1 },
        prerequisiteVersionNumber: 1,
        selectedVariantName: 'variant-1',
        activeForUser: true,
      })
      ctx.SplitTestSessionHandler.setVariantInCache({
        session,
        splitTestName: 'dependent-test',
        currentVersion: { versionNumber: 1 },
        prerequisiteVersionNumber: 2,
        selectedVariantName: 'default',
        activeForUser: false,
      })

      expect(session.cachedSplitTestAssignments).to.deep.equal({
        'dependent-test-1:2': null,
      })
    })
  })
})
