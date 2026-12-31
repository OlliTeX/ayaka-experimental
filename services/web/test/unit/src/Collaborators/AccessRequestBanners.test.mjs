import { beforeEach, describe, expect, it, vi } from 'vitest'
import Path from 'node:path'
import sinon from 'sinon'
import mongodb from 'mongodb-legacy'

const { ObjectId } = mongodb
const MODULE_PATH = Path.join(
  import.meta.dirname,
  '../../../../app/src/Features/Collaborators/AccessRequestBanners',
)

describe('AccessRequestBanners', function () {
  beforeEach(async function (ctx) {
    vi.resetModules()
    ctx.ownerId = new ObjectId()
    ctx.requesterId = new ObjectId()
    ctx.otherRequesterId = new ObjectId()
    ctx.UserGetter = {
      promises: {
        getUsers: sinon.stub(),
      },
    }
    vi.doMock('../../../../app/src/Features/User/UserGetter', () => ({
      default: ctx.UserGetter,
    }))
    ctx.AccessRequestBanners = (await import(MODULE_PATH)).default
  })

  function project(overrides = {}) {
    return {
      _id: new ObjectId(),
      name: 'Thesis',
      editAccessRequests: [],
      ...overrides,
    }
  }

  function request(ctx, overrides = {}) {
    return {
      userId: ctx.requesterId,
      privilegeLevel: 'readAndWrite',
      requestedAt: new Date('2026-01-02T00:00:00.000Z'),
      ...overrides,
    }
  }

  it('builds a single-request banner with the requester details', async function (ctx) {
    ctx.UserGetter.promises.getUsers.resolves([
      { _id: ctx.requesterId, email: 'alice@example.com' },
    ])
    const ownedProject = project({
      editAccessRequests: [request(ctx)],
    })

    const result = await ctx.AccessRequestBanners.build(ctx.ownerId, [
      ownedProject,
    ])

    expect(result).to.deep.equal([
      {
        projectId: ownedProject._id.toString(),
        projectName: 'Thesis',
        count: 1,
        request: {
          userId: ctx.requesterId.toString(),
          email: 'alice@example.com',
          privilegeLevel: 'readAndWrite',
        },
      },
    ])
  })

  it('counts multiple requests without adding a single-request action', async function (ctx) {
    ctx.UserGetter.promises.getUsers.resolves([
      { _id: ctx.requesterId, email: 'alice@example.com' },
      { _id: ctx.otherRequesterId, email: 'bob@example.com' },
    ])
    const ownedProject = project({
      editAccessRequests: [
        request(ctx),
        request(ctx, {
          userId: ctx.otherRequesterId,
          privilegeLevel: 'review',
          requestedAt: new Date('2026-01-01T00:00:00.000Z'),
        }),
      ],
    })

    const result = await ctx.AccessRequestBanners.build(ctx.ownerId, [
      ownedProject,
    ])

    expect(result).to.deep.equal([
      {
        projectId: ownedProject._id.toString(),
        projectName: 'Thesis',
        count: 2,
      },
    ])
  })

  it('sorts projects by their newest request', async function (ctx) {
    ctx.UserGetter.promises.getUsers.resolves([
      { _id: ctx.requesterId, email: 'alice@example.com' },
      { _id: ctx.otherRequesterId, email: 'bob@example.com' },
    ])
    const olderProject = project({
      name: 'Older',
      editAccessRequests: [
        request(ctx, { requestedAt: new Date('2026-01-01T00:00:00.000Z') }),
      ],
    })
    const newerProject = project({
      name: 'Newer',
      editAccessRequests: [
        request(ctx, {
          userId: ctx.otherRequesterId,
          requestedAt: new Date('2026-01-03T00:00:00.000Z'),
        }),
      ],
    })

    const result = await ctx.AccessRequestBanners.build(ctx.ownerId, [
      olderProject,
      newerProject,
    ])

    expect(result.map((banner) => banner.projectName)).to.deep.equal([
      'Newer',
      'Older',
    ])
  })

  it('filters trashed projects, workspace-trashed projects, and missing users', async function (ctx) {
    ctx.UserGetter.promises.getUsers.resolves([
      { _id: ctx.requesterId, email: 'alice@example.com' },
    ])
    const trashedProject = project({
      trashed: [ctx.ownerId],
      editAccessRequests: [request(ctx)],
    })
    const workspaceTrashedProject = project({
      workspaceTrashed: new Date(),
      editAccessRequests: [request(ctx)],
    })
    const missingUserProject = project({
      name: 'Missing user',
      editAccessRequests: [request(ctx, { userId: ctx.otherRequesterId })],
    })
    const validProject = project({ editAccessRequests: [request(ctx)] })

    const result = await ctx.AccessRequestBanners.build(ctx.ownerId, [
      trashedProject,
      workspaceTrashedProject,
      missingUserProject,
      validProject,
    ])

    expect(result).to.have.length(1)
    expect(result[0].projectId).to.equal(validProject._id.toString())
  })

  it('returns no banners and does not query users when there are no requests', async function (ctx) {
    const result = await ctx.AccessRequestBanners.build(ctx.ownerId, [
      project(),
    ])

    expect(result).to.deep.equal([])
    expect(ctx.UserGetter.promises.getUsers.called).to.be.false
  })
})
