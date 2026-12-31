import { beforeEach, describe, expect, it, vi } from 'vitest'

const modulePath =
  '../../../../modules/admin-tools/app/src/AdminUserListManager.mjs'

describe('AdminUserListManager', () => {
  beforeEach(async ctx => {
    vi.resetModules()

    ctx.User = {
      countDocuments: vi.fn().mockResolvedValue(3),
      distinct: vi.fn().mockResolvedValue([]),
      estimatedDocumentCount: vi.fn().mockResolvedValue(10),
    }
    ctx.DeletedUser = {
      countDocuments: vi.fn().mockResolvedValue(0),
      distinct: vi.fn().mockResolvedValue([]),
    }

    vi.doMock('@overleaf/settings', () => ({
      default: {
        oidc: { providerId: 'oidc' },
        oauthProviders: {},
        ldap: { enable: false },
        saml: { enable: false },
      },
    }))
    vi.doMock('../../../../app/src/models/User.mjs', () => ({
      User: ctx.User,
    }))
    vi.doMock('../../../../app/src/models/DeletedUser.mjs', () => ({
      DeletedUser: ctx.DeletedUser,
    }))
    vi.doMock('../../../../app/src/Features/Errors/Errors.js', () => ({
      default: {},
    }))
    vi.doMock('../../../../app/src/Features/User/UserSessionsManager.mjs', () => ({
      default: { promises: {} },
    }))
    vi.doMock(
      '../../../../modules/oauth2-server/app/src/OAuthPersonalAccessTokenManager.mjs',
      () => ({ default: { promises: {} } }),
    )
    vi.doMock(
      '../../../../modules/admin-tools/app/src/AdminQueryHelper.mjs',
      () => ({
        aggregatePage: vi.fn(),
        countOptions: vi.fn().mockResolvedValue({}),
        findPage: vi.fn().mockResolvedValue({ rows: [], page: 1, total: 0 }),
        idMatches: vi.fn().mockReturnValue([]),
        matchedSecondaryEmails: vi.fn().mockReturnValue([]),
        nameOrEmailMatches: vi.fn().mockReturnValue([]),
        PAGE_SIZES: [10, 25, 50],
        parseOrder: vi.fn().mockReturnValue('desc'),
        parsePaging: vi.fn().mockReturnValue({ page: 1, pageSize: 10 }),
        sortBy: vi.fn().mockReturnValue([]),
      }),
    )

    ctx.manager = (await import(modulePath)).default
  })

  it('counts only active, non-suspended users using the list predicate', async ctx => {
    await ctx.manager.getUsersPage({})

    const activeCall = ctx.User.countDocuments.mock.calls.find(
      ([query]) => query?.suspended?.$ne === true,
    )
    expect(activeCall).toBeDefined()
    const [query] = activeCall
    expect(query).toMatchObject({
      suspended: { $ne: true },
      loginCount: { $gt: 0 },
    })
    expect(query.$or).toEqual(
      expect.arrayContaining([
        { lastActive: { $gte: expect.any(Date) } },
        { lastLoggedIn: { $gte: expect.any(Date) } },
      ]),
    )
  })
})
