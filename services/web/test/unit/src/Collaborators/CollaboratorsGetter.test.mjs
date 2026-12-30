import { beforeEach, describe, expect, it, vi } from 'vitest'
import Path from 'node:path'
import sinon from 'sinon'
import mongodb from 'mongodb-legacy'
import { HISTORY_FILE_TREE_STAGE } from '@overleaf/editor-core'
import { Project } from '../../../../app/src/models/Project.mjs'
import Errors from '../../../../app/src/Features/Errors/Errors.js'

const { ObjectId } = mongodb

vi.mock('../../../../app/src/Features/Errors/Errors.js', () =>
  vi.importActual('../../../../app/src/Features/Errors/Errors.js')
)

const MODULE_PATH = Path.join(
  import.meta.dirname,
  '../../../../app/src/Features/Collaborators/CollaboratorsGetter'
)

function sharingLinks(items) {
  return new Map(
    items.map(({ projectId, ...sharingLink }) => [
      projectId.toString(),
      sharingLink,
    ])
  )
}

describe('CollaboratorsGetter', function () {
  beforeEach(async function (ctx) {
    ctx.userId = 'efb93a186e9a06f15fea5abd'
    ctx.ownerRef = new ObjectId()
    ctx.readOnlyRef1 = new ObjectId()
    ctx.readOnlyRef2 = new ObjectId()
    ctx.pendingEditorRef = new ObjectId()
    ctx.pendingReviewerRef = new ObjectId()
    ctx.readWriteRef1 = new ObjectId()
    ctx.readWriteRef2 = new ObjectId()
    ctx.reviewer1Ref = new ObjectId()
    ctx.reviewer2Ref = new ObjectId()
    ctx.readOnlyTokenRef = new ObjectId()
    ctx.readWriteTokenRef = new ObjectId()
    ctx.nonMemberRef = new ObjectId()
    ctx.project = {
      _id: new ObjectId(),
      owner_ref: [ctx.ownerRef],
      readOnly_refs: [
        ctx.readOnlyRef1,
        ctx.readOnlyRef2,
        ctx.pendingEditorRef,
        ctx.pendingReviewerRef,
      ],
      pendingEditor_refs: [ctx.pendingEditorRef],
      pendingReviewer_refs: [ctx.pendingReviewerRef],
      collaberator_refs: [ctx.readWriteRef1, ctx.readWriteRef2],
      reviewer_refs: [ctx.reviewer1Ref, ctx.reviewer2Ref],
      tokenAccessReadAndWrite_refs: [ctx.readWriteTokenRef],
      tokenAccessReadOnly_refs: [ctx.readOnlyTokenRef],
      publicAccesLevel: 'tokenBased',
      tokens: {
        readOnly: 'ro',
        readAndWrite: 'rw',
        readAndWritePrefix: 'pre',
      },
    }

    ctx.UserGetter = {
      promises: {
        getUser: sinon.stub().resolves(null),
        getUsers: sinon.stub().resolves([]),
      },
    }
    ctx.ProjectGetter = {
      promises: {
        getProject: sinon.stub().resolves(ctx.project),
      },
    }
    ctx.ProjectEditorHandler = {
      buildUserModelView: sinon.stub(),
    }

    vi.doMock('@overleaf/metrics', () => ({
      default: { inc: sinon.stub() },
    }))

    vi.doMock('mongodb-legacy', () => ({
      default: { ObjectId },
    }))

    vi.doMock('../../../../app/src/Features/User/UserGetter', () => ({
      default: ctx.UserGetter,
    }))

    vi.doMock('../../../../app/src/models/Project', () => ({
      Project,
    }))

    vi.doMock('../../../../app/src/Features/Project/ProjectGetter', () => ({
      default: ctx.ProjectGetter,
    }))

    vi.doMock(
      '../../../../app/src/Features/Project/ProjectEditorHandler',
      () => ({
        default: ctx.ProjectEditorHandler,
      })
    )

    ctx.SharingLinkGetter = {
      promises: {
        getSharingLinkForProject: sinon.stub().resolves(null),
        getSharingLinksForProjects: sinon.stub().resolves(new Map()),
      },
    }
    vi.doMock(
      '../../../../app/src/Features/Collaborators/SharingLinkGetter',
      () => ({
        default: ctx.SharingLinkGetter,
      })
    )

    ctx.SubscriptionLocator = {
      promises: {
        getSubscriptionByMemberIdAndId: sinon.stub().resolves(null),
        getMemberSubscriptions: sinon.stub().resolves([]),
        hasActiveProfessionalGroupSubscription: sinon.stub().resolves(true),
      },
    }
    vi.doMock(
      '../../../../app/src/Features/Subscription/SubscriptionLocator',
      () => ({
        default: ctx.SubscriptionLocator,
      })
    )

    ctx.workspaceAccess = null
    ctx.hooksFire = sinon.stub().callsFake(async name => {
      if (name === 'getWorkspaceAccess') {
        return [ctx.workspaceAccess]
      }
      return []
    })
    ctx.Modules = { promises: { hooks: { fire: ctx.hooksFire } } }

    vi.doMock('../../../../app/src/infrastructure/Modules', () => ({
      default: ctx.Modules,
    }))

    ctx.CollaboratorsGetter = (await import(MODULE_PATH)).default
  })
  describe('getMemberIdsWithPrivilegeLevels', function () {
    describe('with project', function () {
      it('should return an array of member ids with their privilege levels', async function (ctx) {
        const result =
          await ctx.CollaboratorsGetter.promises.getMemberIdsWithPrivilegeLevels(
            ctx.project._id
          )
        expect(result).to.have.deep.members([
          {
            id: ctx.ownerRef.toString(),
            privilegeLevel: 'owner',
            source: 'owner',
          },
          {
            id: ctx.readWriteRef1.toString(),
            privilegeLevel: 'readAndWrite',
            source: 'invite',
          },
          {
            id: ctx.readWriteRef2.toString(),
            privilegeLevel: 'readAndWrite',
            source: 'invite',
          },
          {
            id: ctx.readOnlyRef1.toString(),
            privilegeLevel: 'readOnly',
            source: 'invite',
          },
          {
            id: ctx.readOnlyRef2.toString(),
            privilegeLevel: 'readOnly',
            source: 'invite',
          },
          {
            id: ctx.pendingEditorRef.toString(),
            privilegeLevel: 'readOnly',
            source: 'invite',
            pendingEditor: true,
          },
          {
            id: ctx.pendingReviewerRef.toString(),
            privilegeLevel: 'readOnly',
            source: 'invite',
            pendingReviewer: true,
          },
          {
            id: ctx.readOnlyTokenRef.toString(),
            privilegeLevel: 'readOnly',
            source: 'token',
          },
          {
            id: ctx.readWriteTokenRef.toString(),
            privilegeLevel: 'readAndWrite',
            source: 'token',
          },
          {
            id: ctx.reviewer1Ref.toString(),
            privilegeLevel: 'review',
            source: 'invite',
          },
          {
            id: ctx.reviewer2Ref.toString(),
            privilegeLevel: 'review',
            source: 'invite',
          },
        ])
      })
    })

    describe('with a missing project', function () {
      beforeEach(function (ctx) {
        ctx.ProjectGetter.promises.getProject.resolves(null)
      })

      it('should return a NotFoundError', async function (ctx) {
        await expect(
          ctx.CollaboratorsGetter.promises.getMemberIdsWithPrivilegeLevels(
            ctx.project._id
          )
        ).to.be.rejectedWith(Errors.NotFoundError)
      })
    })
  })

  describe('getMemberIds', function () {
    it('should return the ids', async function (ctx) {
      const memberIds = await ctx.CollaboratorsGetter.promises.getMemberIds(
        ctx.project._id
      )
      expect(memberIds).to.have.members([
        ctx.ownerRef.toString(),
        ctx.readOnlyRef1.toString(),
        ctx.readOnlyRef2.toString(),
        ctx.readWriteRef1.toString(),
        ctx.readWriteRef2.toString(),
        ctx.pendingEditorRef.toString(),
        ctx.pendingReviewerRef.toString(),
        ctx.readWriteTokenRef.toString(),
        ctx.readOnlyTokenRef.toString(),
        ctx.reviewer1Ref.toString(),
        ctx.reviewer2Ref.toString(),
      ])
    })
  })

  describe('getInvitedMemberIds', function () {
    it('should return the invited ids', async function (ctx) {
      const memberIds =
        await ctx.CollaboratorsGetter.promises.getInvitedMemberIds(
          ctx.project._id
        )
      expect(memberIds).to.have.members([
        ctx.ownerRef.toString(),
        ctx.readOnlyRef1.toString(),
        ctx.readOnlyRef2.toString(),
        ctx.readWriteRef1.toString(),
        ctx.readWriteRef2.toString(),
        ctx.pendingEditorRef.toString(),
        ctx.pendingReviewerRef.toString(),
        ctx.reviewer1Ref.toString(),
        ctx.reviewer2Ref.toString(),
      ])
    })
  })

  describe('getMemberIdPrivilegeLevel', function () {
    it('should return the privilege level if it exists', async function (ctx) {
      const level =
        await ctx.CollaboratorsGetter.promises.getMemberIdPrivilegeLevel(
          ctx.readOnlyRef1,
          ctx.project._id
        )
      expect(level).to.equal('readOnly')
    })

    it('should return review privilege level', async function (ctx) {
      const level =
        await ctx.CollaboratorsGetter.promises.getMemberIdPrivilegeLevel(
          ctx.reviewer1Ref,
          ctx.project._id
        )
      expect(level).to.equal('review')
    })

    it('should return false if the member has no privilege level', async function (ctx) {
      const level =
        await ctx.CollaboratorsGetter.promises.getMemberIdPrivilegeLevel(
          ctx.nonMemberRef,
          ctx.project._id
        )
      expect(level).to.equal(false)
    })

    it('should return review privilege level when user is both reviewer and token member', async function (ctx) {
      const userWhoIsBothReviewerAndToken = new ObjectId()

      const projectWithDuplicateUser = {
        ...ctx.project,
        reviewer_refs: [userWhoIsBothReviewerAndToken],
        tokenAccessReadAndWrite_refs: [userWhoIsBothReviewerAndToken],
      }

      ctx.ProjectGetter.promises.getProject.resolves(projectWithDuplicateUser)

      const level =
        await ctx.CollaboratorsGetter.promises.getMemberIdPrivilegeLevel(
          userWhoIsBothReviewerAndToken,
          ctx.project._id
        )

      expect(level).to.equal('review')
    })
  })

  describe('isUserInvitedMemberOfProject', function () {
    describe('when user is a member of the project', function () {
      it('should return true and the privilegeLevel', async function (ctx) {
        const isMember =
          await ctx.CollaboratorsGetter.promises.isUserInvitedMemberOfProject(
            ctx.readOnlyRef1
          )
        expect(isMember).to.equal(true)
      })
    })

    describe('when user is not a member of the project', function () {
      it('should return false', async function (ctx) {
        const isMember =
          await ctx.CollaboratorsGetter.promises.isUserInvitedMemberOfProject(
            ctx.nonMemberRef
          )
        expect(isMember).to.equal(false)
      })
    })
  })

  describe('isUserInvitedReadWriteMemberOfProject', function () {
    describe('when user is a read write member of the project', function () {
      it('should return true', async function (ctx) {
        const isMember =
          await ctx.CollaboratorsGetter.promises.isUserInvitedReadWriteMemberOfProject(
            ctx.readWriteRef1
          )
        expect(isMember).to.equal(true)
      })
    })

    describe('when user is a read only member of the project', function () {
      it('should return false', async function (ctx) {
        const isMember =
          await ctx.CollaboratorsGetter.promises.isUserInvitedReadWriteMemberOfProject(
            ctx.readOnlyRef1
          )
        expect(isMember).to.equal(false)
      })
    })

    describe('when user is not a member of the project', function () {
      it('should return false', async function (ctx) {
        const isMember =
          await ctx.CollaboratorsGetter.promises.isUserInvitedReadWriteMemberOfProject(
            ctx.nonMemberRef
          )
        expect(isMember).to.equal(false)
      })
    })
  })

  describe('getProjectsUserIsMemberOf', function () {
    beforeEach(function (ctx) {
      ctx.fields = 'mock fields'
      ctx.readAndWriteExecStub = sinon
        .stub()
        .resolves(['mock-read-write-project-1', 'mock-read-write-project-2'])
      ctx.reviewExecStub = sinon
        .stub()
        .resolves(['mock-review-project-1', 'mock-review-project-2'])
      ctx.readOnlyExecStub = sinon
        .stub()
        .resolves(['mock-read-only-project-1', 'mock-read-only-project-2'])
      ctx.tokenReadAndWriteExecStub = sinon
        .stub()
        .resolves([
          'mock-token-read-write-project-1',
          'mock-token-read-write-project-2',
        ])
      ctx.tokenReadOnlyExecStub = sinon
        .stub()
        .resolves([
          'mock-token-read-only-project-1',
          'mock-token-read-only-project-2',
        ])
      ctx.candidateFields = 'mock fields owner_ref sharingLink'
      ctx.linkSharingProject1 = { _id: new ObjectId(), owner_ref: ctx.ownerRef }
      ctx.linkSharingProject2 = { _id: new ObjectId(), owner_ref: ctx.ownerRef }
      ctx.linkSharingExecStub = sinon
        .stub()
        .resolves([ctx.linkSharingProject1, ctx.linkSharingProject2])
      ctx.findStub = sinon.stub(Project, 'find')
      ctx.findStub
        .withArgs({ collaberator_refs: ctx.userId }, ctx.fields)
        .returns({ exec: ctx.readAndWriteExecStub })
      ctx.findStub
        .withArgs({ readOnly_refs: ctx.userId }, ctx.fields)
        .returns({ exec: ctx.readOnlyExecStub })
      ctx.findStub
        .withArgs({ reviewer_refs: ctx.userId }, ctx.fields)
        .returns({ exec: ctx.reviewExecStub })
      ctx.findStub
        .withArgs(
          {
            tokenAccessReadAndWrite_refs: ctx.userId,
            publicAccesLevel: 'tokenBased',
          },
          ctx.fields
        )
        .returns({ exec: ctx.tokenReadAndWriteExecStub })
      ctx.findStub
        .withArgs(
          {
            tokenAccessReadOnly_refs: ctx.userId,
            publicAccesLevel: 'tokenBased',
          },
          ctx.fields
        )
        .returns({ exec: ctx.tokenReadOnlyExecStub })
      ctx.findStub
        .withArgs(
          {
            tokenAccessReadOnly_refs: ctx.userId,
            publicAccesLevel: { $ne: 'tokenBased' },
          },
          ctx.candidateFields
        )
        .returns({ exec: sinon.stub().resolves([]) })
      ctx.findStub
        .withArgs({ linkSharingMember_refs: ctx.userId }, ctx.candidateFields)
        .returns({ exec: ctx.linkSharingExecStub })
      // the sharing link still grants access, so both link-sharing projects
      // survive the access filter
      ctx.SharingLinkGetter.promises.getSharingLinksForProjects.resolves(
        sharingLinks([
          { projectId: ctx.linkSharingProject1._id, privileges: 'readOnly' },
          { projectId: ctx.linkSharingProject2._id, privileges: 'readOnly' },
        ])
      )
    })

    it('should call the callback with the projects', async function (ctx) {
      const projects =
        await ctx.CollaboratorsGetter.promises.getProjectsUserIsMemberOf(
          ctx.userId,
          ctx.fields
        )
      expect(projects).to.deep.equal({
        readAndWrite: [
          'mock-read-write-project-1',
          'mock-read-write-project-2',
        ],
        readOnly: ['mock-read-only-project-1', 'mock-read-only-project-2'],
        tokenReadAndWrite: [
          'mock-token-read-write-project-1',
          'mock-token-read-write-project-2',
        ],
        tokenReadOnly: [
          'mock-token-read-only-project-1',
          'mock-token-read-only-project-2',
        ],
        review: ['mock-review-project-1', 'mock-review-project-2'],
        linkSharing: [ctx.linkSharingProject1, ctx.linkSharingProject2],
      })
      expect(ctx.readAndWriteExecStub).to.have.been.called
      expect(ctx.reviewExecStub).to.have.been.called
      expect(ctx.readOnlyExecStub).to.have.been.called
      expect(ctx.tokenReadAndWriteExecStub).to.have.been.called
      expect(ctx.tokenReadOnlyExecStub).to.have.been.called
      expect(ctx.linkSharingExecStub).to.have.been.called
    })
  })

  describe('getProjectsUserIsMemberOf link-sharing access filtering', function () {
    beforeEach(function (ctx) {
      ctx.fields = 'mock fields'
      ctx.candidateFields = 'mock fields owner_ref sharingLink'
      ctx.linkProjectOpen = { _id: new ObjectId(), owner_ref: ctx.ownerRef }
      ctx.linkProjectOff = { _id: new ObjectId(), owner_ref: ctx.nonMemberRef }
      ctx.linkProjectGroup = { _id: new ObjectId(), owner_ref: ctx.ownerRef }
      ctx.findStub = sinon.stub(Project, 'find')
      // the other buckets are empty in these tests
      for (const query of [
        { collaberator_refs: ctx.userId },
        { reviewer_refs: ctx.userId },
        { readOnly_refs: ctx.userId },
        {
          tokenAccessReadAndWrite_refs: ctx.userId,
          publicAccesLevel: 'tokenBased',
        },
        {
          tokenAccessReadOnly_refs: ctx.userId,
          publicAccesLevel: 'tokenBased',
        },
      ]) {
        ctx.findStub.withArgs(query, ctx.fields).returns({
          exec: sinon.stub().resolves([]),
        })
      }
      ctx.findStub
        .withArgs(
          {
            tokenAccessReadOnly_refs: ctx.userId,
            publicAccesLevel: { $ne: 'tokenBased' },
          },
          ctx.candidateFields
        )
        .returns({ exec: sinon.stub().resolves([]) })
      ctx.linkSharingExecStub = sinon
        .stub()
        .resolves([
          ctx.linkProjectOpen,
          ctx.linkProjectOff,
          ctx.linkProjectGroup,
        ])
      ctx.findStub
        .withArgs({ linkSharingMember_refs: ctx.userId }, ctx.candidateFields)
        .returns({ exec: ctx.linkSharingExecStub })
    })

    it('drops a group-scoped project whose owner has left the group', async function (ctx) {
      const subscriptionId = new ObjectId()
      ctx.SharingLinkGetter.promises.getSharingLinksForProjects.resolves(
        sharingLinks([
          { projectId: ctx.linkProjectOpen._id, privileges: 'readOnly' },
          {
            projectId: ctx.linkProjectGroup._id,
            privileges: 'readOnly',
            subscriptionId,
          },
        ])
      )
      ctx.SubscriptionLocator.promises.getMemberSubscriptions
        .withArgs(ctx.userId)
        .resolves([{ _id: subscriptionId }])
      ctx.SubscriptionLocator.promises.hasActiveProfessionalGroupSubscription
        .withArgs(ctx.ownerRef.toString(), subscriptionId)
        .resolves(false)

      const projects =
        await ctx.CollaboratorsGetter.promises.getProjectsUserIsMemberOf(
          ctx.userId,
          ctx.fields
        )

      expect(projects.linkSharing).to.deep.equal([ctx.linkProjectOpen])
    })

    it('keeps projects whose sharing link still grants access and drops the rest', async function (ctx) {
      const subscriptionId = new ObjectId()
      ctx.SharingLinkGetter.promises.getSharingLinksForProjects.resolves(
        sharingLinks([
          { projectId: ctx.linkProjectOpen._id, privileges: 'readOnly' },
          { projectId: ctx.linkProjectOff._id, privileges: false },
          {
            projectId: ctx.linkProjectGroup._id,
            privileges: 'readAndWrite',
            subscriptionId,
          },
        ])
      )
      ctx.SubscriptionLocator.promises.getMemberSubscriptions
        .withArgs(ctx.userId)
        .resolves([{ _id: subscriptionId }])

      const projects =
        await ctx.CollaboratorsGetter.promises.getProjectsUserIsMemberOf(
          ctx.userId,
          ctx.fields
        )

      expect(projects.linkSharing).to.deep.equal([
        ctx.linkProjectOpen,
        ctx.linkProjectGroup,
      ])
    })

    it('drops group-scoped projects when the user is no longer in the group', async function (ctx) {
      ctx.SharingLinkGetter.promises.getSharingLinksForProjects.resolves(
        sharingLinks([
          {
            projectId: ctx.linkProjectOpen._id,
            privileges: 'readAndWrite',
            subscriptionId: new ObjectId(),
          },
          {
            projectId: ctx.linkProjectOff._id,
            privileges: 'readAndWrite',
            subscriptionId: new ObjectId(),
          },
          {
            projectId: ctx.linkProjectGroup._id,
            privileges: 'readAndWrite',
            subscriptionId: new ObjectId(),
          },
        ])
      )
      ctx.SubscriptionLocator.promises.getMemberSubscriptions.resolves([])

      const projects =
        await ctx.CollaboratorsGetter.promises.getProjectsUserIsMemberOf(
          ctx.userId,
          ctx.fields
        )

      expect(projects.linkSharing).to.deep.equal([])
    })
  })

  describe('getAllInvitedMembers', function () {
    beforeEach(async function (ctx) {
      ctx.owningUser = {
        _id: ctx.ownerRef,
        email: 'owner@example.com',
        features: { a: 1 },
      }
      ctx.readWriteUser = {
        _id: ctx.readWriteRef1,
        email: 'readwrite@example.com',
      }
      ctx.reviewUser = {
        _id: ctx.reviewer1Ref,
        email: 'review@example.com',
      }
      ctx.members = [
        { user: ctx.owningUser, privilegeLevel: 'owner', source: 'owner' },
        {
          user: ctx.readWriteUser,
          privilegeLevel: 'readAndWrite',
          source: 'invite',
        },
        { user: ctx.reviewUser, privilegeLevel: 'review', source: 'invite' },
      ]
      ctx.memberViews = [
        { _id: ctx.readWriteUser._id, email: ctx.readWriteUser.email },
        { _id: ctx.reviewUser._id, email: ctx.reviewUser.email },
      ]
      ctx.UserGetter.promises.getUsers.resolves([
        ctx.owningUser,
        ctx.readWriteUser,
        ctx.reviewUser,
      ])
      ctx.ProjectEditorHandler.buildUserModelView
        .withArgs(ctx.members[1])
        .returns(ctx.memberViews[0])
      ctx.ProjectEditorHandler.buildUserModelView
        .withArgs(ctx.members[2])
        .returns(ctx.memberViews[1])
      ctx.result = await ctx.CollaboratorsGetter.promises.getAllInvitedMembers(
        ctx.project._id
      )
    })

    it('should produce a list of members', function (ctx) {
      expect(ctx.result).to.deep.equal(ctx.memberViews)
    })

    it('should call ProjectEditorHandler.buildUserModelView', function (ctx) {
      expect(ctx.ProjectEditorHandler.buildUserModelView).to.have.been
        .calledTwice
      expect(
        ctx.ProjectEditorHandler.buildUserModelView
      ).to.have.been.calledWith(ctx.members[1])
      expect(
        ctx.ProjectEditorHandler.buildUserModelView
      ).to.have.been.calledWith(ctx.members[2])
    })
  })

  describe('userIsTokenMember', function () {
    it('should return true when the project is found', async function (ctx) {
      ctx.findOneExecStub = sinon.stub().resolves(ctx.project)
      ctx.findOneStub = sinon.stub(Project, 'findOne').returns({
        exec: ctx.findOneExecStub,
      })
      const isMember = await ctx.CollaboratorsGetter.promises.userIsTokenMember(
        ctx.userId,
        ctx.project._id
      )
      expect(isMember).to.be.true
      expect(ctx.findOneStub).to.have.been.called
      expect(ctx.findOneExecStub).to.have.been.called
    })

    it('should return false when the project is not found', async function (ctx) {
      ctx.findOneExecStub = sinon.stub().resolves(null)
      ctx.findOneStub = sinon.stub(Project, 'findOne').returns({
        exec: ctx.findOneExecStub,
      })
      const isMember = await ctx.CollaboratorsGetter.promises.userIsTokenMember(
        ctx.userId,
        ctx.project._id
      )
      expect(isMember).to.be.false
      expect(ctx.findOneStub).to.have.been.called
      expect(ctx.findOneExecStub).to.have.been.called
    })
  })

  describe('userIsReadWriteTokenMember', function () {
    it('should return true when the project is found', async function (ctx) {
      ctx.findOneExecStub = sinon.stub().resolves(ctx.project)
      ctx.findOneStub = sinon.stub(Project, 'findOne').returns({
        exec: ctx.findOneExecStub,
      })
      const isMember =
        await ctx.CollaboratorsGetter.promises.userIsReadWriteTokenMember(
          ctx.userId,
          ctx.project._id
        )
      expect(isMember).to.be.true
      expect(ctx.findOneStub).to.have.been.called
      expect(ctx.findOneExecStub).to.have.been.called
    })

    it('should return false when the project is not found', async function (ctx) {
      ctx.findOneExecStub = sinon.stub().resolves(null)
      ctx.findOneStub = sinon.stub(Project, 'findOne').returns({
        exec: ctx.findOneExecStub,
      })
      const isMember =
        await ctx.CollaboratorsGetter.promises.userIsReadWriteTokenMember(
          ctx.userId,
          ctx.project._id
        )
      expect(isMember).to.be.false
      expect(ctx.findOneStub).to.have.been.called
      expect(ctx.findOneExecStub).to.have.been.called
    })
  })

  describe('getPublicShareTokens', function () {
    const userMock = new ObjectId()

    it('should return null when the project is not found', async function (ctx) {
      ctx.findOneExecStub = sinon.stub().resolves(undefined)
      ctx.findOneLeanStub = sinon.stub().returns({ exec: ctx.findOneExecStub })
      ctx.findOneStub = sinon.stub(Project, 'findOne').returns({
        lean: ctx.findOneLeanStub,
      })
      const tokens =
        await ctx.CollaboratorsGetter.promises.getPublicShareTokens(
          userMock,
          ctx.project._id
        )
      expect(tokens).to.be.null
      expect(ctx.findOneStub).to.have.been.called
      expect(ctx.findOneLeanStub).to.have.been.called
      expect(ctx.findOneExecStub).to.have.been.called
    })

    it('should return an empty object when the user is not owner or read-only collaborator', async function (ctx) {
      ctx.findOneExecStub = sinon.stub().resolves(ctx.project)
      ctx.findOneLeanStub = sinon.stub().returns({ exec: ctx.findOneExecStub })
      ctx.findOneStub = sinon.stub(Project, 'findOne').returns({
        lean: ctx.findOneLeanStub,
      })
      const tokens =
        await ctx.CollaboratorsGetter.promises.getPublicShareTokens(
          userMock,
          ctx.project._id
        )
      expect(tokens).to.deep.equal({})
      expect(ctx.findOneStub).to.have.been.called
      expect(ctx.findOneLeanStub).to.have.been.called
      expect(ctx.findOneExecStub).to.have.been.called
    })

    describe('when the user is a read-only token collaborator', function () {
      it('should return the read-only token', async function (ctx) {
        ctx.findOneExecStub = sinon
          .stub()
          .resolves({ hasTokenReadOnlyAccess: true, ...ctx.project })
        ctx.findOneLeanStub = sinon
          .stub()
          .returns({ exec: ctx.findOneExecStub })
        ctx.findOneStub = sinon.stub(Project, 'findOne').returns({
          lean: ctx.findOneLeanStub,
        })

        const tokens =
          await ctx.CollaboratorsGetter.promises.getPublicShareTokens(
            userMock,
            ctx.project._id
          )
        expect(tokens).to.deep.equal({ readOnly: tokens.readOnly })
        expect(ctx.findOneStub).to.have.been.called
        expect(ctx.findOneLeanStub).to.have.been.called
        expect(ctx.findOneExecStub).to.have.been.called
      })
    })

    describe('when the user is the owner of the project', function () {
      beforeEach(function (ctx) {
        ctx.findOneExecStub = sinon
          .stub()
          .resolves({ isOwner: true, ...ctx.project })
        ctx.findOneLeanStub = sinon
          .stub()
          .returns({ exec: ctx.findOneExecStub })
        ctx.findOneStub = sinon.stub(Project, 'findOne').returns({
          lean: ctx.findOneLeanStub,
        })
      })

      it('should return all the tokens', async function (ctx) {
        const tokens =
          await ctx.CollaboratorsGetter.promises.getPublicShareTokens(
            userMock,
            ctx.project._id
          )
        expect(tokens).to.deep.equal(tokens)
        expect(ctx.findOneStub).to.have.been.called
        expect(ctx.findOneLeanStub).to.have.been.called
        expect(ctx.findOneExecStub).to.have.been.called
      })
    })
  })

  describe('getInvitedEditCollaboratorCount', function () {
    it('should return the count of invited edit collaborators (readAndWrite, review)', async function (ctx) {
      const count =
        await ctx.CollaboratorsGetter.promises.getInvitedEditCollaboratorCount(
          ctx.project._id
        )
      expect(count).to.equal(4)
    })
  })

  describe('getInvitedPendingEditorCount', function () {
    it('should return the count of pending editors and reviewers', async function (ctx) {
      const count =
        await ctx.CollaboratorsGetter.promises.getInvitedPendingEditorCount(
          ctx.project._id
        )
      expect(count).to.equal(2)
    })
  })

  describe('ProjectAccess', function () {
    describe('privilegeLevelForUser', function () {
      it('should return reviewer privilege when user is both reviewer and token member', function (ctx) {
        const userWhoIsBothReviewerAndToken = new ObjectId()

        const projectWithDuplicateUser = {
          owner_ref: ctx.ownerRef,
          collaberator_refs: [],
          readOnly_refs: [],
          tokenAccessReadAndWrite_refs: [userWhoIsBothReviewerAndToken],
          tokenAccessReadOnly_refs: [],
          publicAccesLevel: 'tokenBased',
          pendingEditor_refs: [],
          reviewer_refs: [userWhoIsBothReviewerAndToken],
          pendingReviewer_refs: [],
        }

        const projectAccess = new ctx.CollaboratorsGetter.ProjectAccess(
          projectWithDuplicateUser
        )
        const privilegeLevel = projectAccess.privilegeLevelForUser(
          userWhoIsBothReviewerAndToken
        )

        expect(privilegeLevel).to.equal('review')
      })

      it('should return readOnly privilege when user is both readOnly and token readAndWrite member', function (ctx) {
        const userWhoIsBothReadOnlyAndTokenRW = new ObjectId()

        const projectWithDuplicateUser = {
          owner_ref: ctx.ownerRef,
          collaberator_refs: [],
          readOnly_refs: [userWhoIsBothReadOnlyAndTokenRW],
          tokenAccessReadAndWrite_refs: [userWhoIsBothReadOnlyAndTokenRW],
          tokenAccessReadOnly_refs: [],
          publicAccesLevel: 'tokenBased',
          pendingEditor_refs: [],
          reviewer_refs: [],
          pendingReviewer_refs: [],
        }

        const projectAccess = new ctx.CollaboratorsGetter.ProjectAccess(
          projectWithDuplicateUser
        )
        const privilegeLevel = projectAccess.privilegeLevelForUser(
          userWhoIsBothReadOnlyAndTokenRW
        )

        // Should return 'readOnly' from invite, not 'readAndWrite' from token access
        expect(privilegeLevel).to.equal('readOnly')
      })

      it('should return false for non-members', function (ctx) {
        const projectAccess = new ctx.CollaboratorsGetter.ProjectAccess(
          ctx.project
        )
        const privilegeLevel = projectAccess.privilegeLevelForUser(
          ctx.nonMemberRef
        )

        expect(privilegeLevel).to.equal(false)
      })
    })

    describe('getLinkSharingMembership', function () {
      const emptyRefs = {
        collaberator_refs: [],
        readOnly_refs: [],
        tokenAccessReadAndWrite_refs: [],
        tokenAccessReadOnly_refs: [],
        publicAccesLevel: 'private',
        pendingEditor_refs: [],
        reviewer_refs: [],
        pendingReviewer_refs: [],
      }

      it('returns null for a user who is not a link-sharing member', function (ctx) {
        const projectAccess = new ctx.CollaboratorsGetter.ProjectAccess({
          owner_ref: ctx.ownerRef,
          ...emptyRefs,
          linkSharingMember_refs: [],
        })
        expect(
          projectAccess.getLinkSharingMembership(ctx.nonMemberRef)
        ).to.equal(null)
      })

      it('derives privileges and subscriptionId from the sharing-link invite', function (ctx) {
        const linkMemberRef = new ObjectId()
        const subscriptionId = new ObjectId()
        const projectAccess = new ctx.CollaboratorsGetter.ProjectAccess(
          {
            owner_ref: ctx.ownerRef,
            ...emptyRefs,
            linkSharingMember_refs: [linkMemberRef],
          },
          { privileges: 'readAndWrite', subscriptionId }
        )
        expect(
          projectAccess.getLinkSharingMembership(linkMemberRef)
        ).to.deep.equal({ privileges: 'readAndWrite', subscriptionId })
      })

      it('returns null when there is no current sharing-link invite', function (ctx) {
        const linkMemberRef = new ObjectId()
        const projectAccess = new ctx.CollaboratorsGetter.ProjectAccess({
          owner_ref: ctx.ownerRef,
          ...emptyRefs,
          linkSharingMember_refs: [linkMemberRef],
        })
        expect(projectAccess.getLinkSharingMembership(linkMemberRef)).to.equal(
          null
        )
      })

      it('returns null when the sharing-link invite grants no privilege', function (ctx) {
        const linkMemberRef = new ObjectId()
        const projectAccess = new ctx.CollaboratorsGetter.ProjectAccess(
          {
            owner_ref: ctx.ownerRef,
            ...emptyRefs,
            linkSharingMember_refs: [linkMemberRef],
          },
          { privileges: false }
        )
        expect(projectAccess.getLinkSharingMembership(linkMemberRef)).to.equal(
          null
        )
      })

      it('keeps link-sharing members out of privilegeLevelForUser (privilege is derived in the auth layer)', function (ctx) {
        const linkMemberRef = new ObjectId()
        const projectAccess = new ctx.CollaboratorsGetter.ProjectAccess(
          {
            owner_ref: ctx.ownerRef,
            ...emptyRefs,
            linkSharingMember_refs: [linkMemberRef],
          },
          { privileges: 'readAndWrite' }
        )
        expect(projectAccess.privilegeLevelForUser(linkMemberRef)).to.equal(
          false
        )
      })

      it('caps the derived privilege at readOnly when the member is downgraded due to the limit', function (ctx) {
        const linkMemberRef = new ObjectId()
        const projectAccess = new ctx.CollaboratorsGetter.ProjectAccess(
          {
            owner_ref: ctx.ownerRef,
            ...emptyRefs,
            linkSharingMember_refs: [linkMemberRef],
            linkSharingMemberDowngraded_refs: [linkMemberRef],
          },
          { privileges: 'readAndWrite' }
        )
        expect(
          projectAccess.getLinkSharingMembership(linkMemberRef)
        ).to.deep.equal({ privileges: 'readOnly', subscriptionId: null })
      })

      it('keeps the edit privilege for a member who is not in the downgraded set (first-come-first-served)', function (ctx) {
        const keptEditor = new ObjectId()
        const overflow = new ObjectId()
        const projectAccess = new ctx.CollaboratorsGetter.ProjectAccess(
          {
            owner_ref: ctx.ownerRef,
            ...emptyRefs,
            linkSharingMember_refs: [keptEditor, overflow],
            // only the later joiner is downgraded
            linkSharingMemberDowngraded_refs: [overflow],
          },
          { privileges: 'readAndWrite' }
        )
        expect(
          projectAccess.getLinkSharingMembership(keptEditor)
        ).to.deep.equal({ privileges: 'readAndWrite', subscriptionId: null })
        expect(projectAccess.getLinkSharingMembership(overflow)).to.deep.equal({
          privileges: 'readOnly',
          subscriptionId: null,
        })
      })
    })

    describe('sharingLinkPrivilegeForUser', function () {
      const emptyRefs = {
        collaberator_refs: [],
        readOnly_refs: [],
        tokenAccessReadAndWrite_refs: [],
        tokenAccessReadOnly_refs: [],
        publicAccesLevel: 'private',
        pendingEditor_refs: [],
        reviewer_refs: [],
        pendingReviewer_refs: [],
      }

      function build(ctx, invite, options) {
        return new ctx.CollaboratorsGetter.ProjectAccess(
          { owner_ref: ctx.ownerRef, ...emptyRefs },
          invite,
          options
        )
      }

      it('returns the link privilege for an unscoped link', async function (ctx) {
        const projectAccess = build(ctx, { privileges: 'readAndWrite' })
        expect(
          await projectAccess.sharingLinkPrivilegeForUser(ctx.nonMemberRef)
        ).to.equal('readAndWrite')
        expect(ctx.SubscriptionLocator.promises.getSubscriptionByMemberIdAndId)
          .to.not.have.been.called
      })

      it('returns null without a link, with the link off, or without a user', async function (ctx) {
        expect(
          await build(ctx, null).sharingLinkPrivilegeForUser(ctx.nonMemberRef)
        ).to.equal(null)
        expect(
          await build(ctx, { privileges: false }).sharingLinkPrivilegeForUser(
            ctx.nonMemberRef
          )
        ).to.equal(null)
        expect(
          await build(ctx, {
            privileges: 'readOnly',
          }).sharingLinkPrivilegeForUser(null)
        ).to.equal(null)
      })

      describe('for a group-scoped link', function () {
        beforeEach(function (ctx) {
          ctx.subscriptionId = new ObjectId()
          ctx.invite = {
            privileges: 'readAndWrite',
            subscriptionId: ctx.subscriptionId,
          }
        })

        it('grants the privilege to a group member', async function (ctx) {
          ctx.SubscriptionLocator.promises.getSubscriptionByMemberIdAndId
            .withArgs(ctx.nonMemberRef, ctx.subscriptionId)
            .resolves({ _id: ctx.subscriptionId })
          const projectAccess = build(ctx, ctx.invite)
          expect(
            await projectAccess.sharingLinkPrivilegeForUser(ctx.nonMemberRef)
          ).to.equal('readAndWrite')
        })

        it('returns null for a user outside the group', async function (ctx) {
          const projectAccess = build(ctx, ctx.invite)
          expect(
            await projectAccess.sharingLinkPrivilegeForUser(ctx.nonMemberRef)
          ).to.equal(null)
        })

        it('returns null when the owner may no longer share with the group', async function (ctx) {
          ctx.SubscriptionLocator.promises.getSubscriptionByMemberIdAndId.resolves(
            { _id: ctx.subscriptionId }
          )
          const projectAccess = build(ctx, ctx.invite, {
            ownerMayShareWithGroup: false,
          })
          expect(
            await projectAccess.sharingLinkPrivilegeForUser(ctx.nonMemberRef)
          ).to.equal(null)
          expect(
            ctx.SubscriptionLocator.promises.getSubscriptionByMemberIdAndId
          ).to.not.have.been.called
        })

        it('looks up group membership once per user', async function (ctx) {
          const projectAccess = build(ctx, ctx.invite)
          await projectAccess.sharingLinkPrivilegeForUser(ctx.nonMemberRef)
          await projectAccess.sharingLinkPrivilegeForUser(
            ctx.nonMemberRef.toString()
          )
          expect(
            ctx.SubscriptionLocator.promises.getSubscriptionByMemberIdAndId
          ).to.have.been.calledOnce
        })
      })
    })

    describe('linkPrivilegeLevelForUser', function () {
      const emptyRefs = {
        collaberator_refs: [],
        readOnly_refs: [],
        tokenAccessReadAndWrite_refs: [],
        tokenAccessReadOnly_refs: [],
        publicAccesLevel: 'private',
        pendingEditor_refs: [],
        reviewer_refs: [],
        pendingReviewer_refs: [],
      }

      beforeEach(function (ctx) {
        ctx.linkMemberRef = new ObjectId()
        ctx.legacyViewerRef = new ObjectId()
      })

      function build(ctx, invite, projectOverrides = {}, options) {
        return new ctx.CollaboratorsGetter.ProjectAccess(
          {
            owner_ref: ctx.ownerRef,
            ...emptyRefs,
            linkSharingMember_refs: [ctx.linkMemberRef],
            tokenAccessReadOnly_refs: [ctx.legacyViewerRef],
            ...projectOverrides,
          },
          invite,
          options
        )
      }

      it('grants a link member what the link grants', async function (ctx) {
        const projectAccess = build(ctx, { privileges: 'readAndWrite' })
        expect(
          await projectAccess.linkPrivilegeLevelForUser(ctx.linkMemberRef)
        ).to.equal('readAndWrite')
      })

      it('caps a downgraded link member at readOnly', async function (ctx) {
        const projectAccess = build(
          ctx,
          { privileges: 'readAndWrite' },
          { linkSharingMemberDowngraded_refs: [ctx.linkMemberRef] }
        )
        expect(
          await projectAccess.linkPrivilegeLevelForUser(ctx.linkMemberRef)
        ).to.equal('readOnly')
      })

      it('grants readOnly to a legacy read-only token member on a private project', async function (ctx) {
        const projectAccess = build(ctx, { privileges: 'readAndWrite' })
        expect(
          await projectAccess.linkPrivilegeLevelForUser(ctx.legacyViewerRef)
        ).to.equal('readOnly')
      })

      it('leaves a legacy token member alone while the project is still token-based', async function (ctx) {
        const projectAccess = build(
          ctx,
          { privileges: 'readAndWrite' },
          { publicAccesLevel: 'tokenBased' }
        )
        expect(
          await projectAccess.linkPrivilegeLevelForUser(ctx.legacyViewerRef)
        ).to.equal(false)
      })

      it('returns NONE when the link grants nothing', async function (ctx) {
        for (const invite of [null, { privileges: false }]) {
          const projectAccess = build(ctx, invite)
          expect(
            await projectAccess.linkPrivilegeLevelForUser(ctx.linkMemberRef)
          ).to.equal(false)
          expect(
            await projectAccess.linkPrivilegeLevelForUser(ctx.legacyViewerRef)
          ).to.equal(false)
        }
      })

      it('returns NONE for a group-scoped link when the member left the group', async function (ctx) {
        const projectAccess = build(ctx, {
          privileges: 'readAndWrite',
          subscriptionId: new ObjectId(),
        })
        expect(
          await projectAccess.linkPrivilegeLevelForUser(ctx.linkMemberRef)
        ).to.equal(false)
      })

      it('returns NONE for anyone else without touching the group lookup', async function (ctx) {
        const projectAccess = build(ctx, {
          privileges: 'readAndWrite',
          subscriptionId: new ObjectId(),
        })
        expect(
          await projectAccess.linkPrivilegeLevelForUser(ctx.nonMemberRef)
        ).to.equal(false)
        expect(await projectAccess.linkPrivilegeLevelForUser(null)).to.equal(
          false
        )
        expect(ctx.SubscriptionLocator.promises.getSubscriptionByMemberIdAndId)
          .to.not.have.been.called
      })
    })

    describe('countLinkSharingEditors / downgraded members', function () {
      const emptyRefs = {
        collaberator_refs: [],
        readOnly_refs: [],
        tokenAccessReadAndWrite_refs: [],
        tokenAccessReadOnly_refs: [],
        publicAccesLevel: 'private',
        pendingEditor_refs: [],
        reviewer_refs: [],
        pendingReviewer_refs: [],
      }
      const linkMembers = [new ObjectId(), new ObjectId()]

      it('counts link members as editors when the link grants edit', function (ctx) {
        for (const privileges of ['readAndWrite', 'review']) {
          const projectAccess = new ctx.CollaboratorsGetter.ProjectAccess(
            {
              owner_ref: ctx.ownerRef,
              ...emptyRefs,
              linkSharingMember_refs: linkMembers,
            },
            { privileges }
          )
          expect(projectAccess.countLinkSharingEditors()).to.equal(2)
        }
      })

      it('counts zero link editors for a viewer link, no invite, or while downgraded count uses intended privileges', function (ctx) {
        const viewer = new ctx.CollaboratorsGetter.ProjectAccess(
          {
            owner_ref: ctx.ownerRef,
            ...emptyRefs,
            linkSharingMember_refs: linkMembers,
          },
          { privileges: 'readOnly' }
        )
        expect(viewer.countLinkSharingEditors()).to.equal(0)

        const noInvite = new ctx.CollaboratorsGetter.ProjectAccess({
          owner_ref: ctx.ownerRef,
          ...emptyRefs,
          linkSharingMember_refs: linkMembers,
        })
        expect(noInvite.countLinkSharingEditors()).to.equal(0)

        // the count uses the invite's intended privileges and ignores who is
        // currently downgraded, so the limit logic can decide the overflow
        const downgraded = new ctx.CollaboratorsGetter.ProjectAccess(
          {
            owner_ref: ctx.ownerRef,
            ...emptyRefs,
            linkSharingMember_refs: linkMembers,
            linkSharingMemberDowngraded_refs: linkMembers,
          },
          { privileges: 'readAndWrite' }
        )
        expect(downgraded.countLinkSharingEditors()).to.equal(2)
      })

      it('exposes the join-ordered members and the downgraded subset', function (ctx) {
        const projectAccess = new ctx.CollaboratorsGetter.ProjectAccess(
          {
            owner_ref: ctx.ownerRef,
            ...emptyRefs,
            linkSharingMember_refs: linkMembers,
            linkSharingMemberDowngraded_refs: [linkMembers[1]],
          },
          { privileges: 'readAndWrite' }
        )
        expect(projectAccess.getLinkSharingMemberIds()).to.deep.equal(
          linkMembers.map(id => id.toString())
        )
        expect(projectAccess.getLinkSharingDowngradedMemberIds()).to.deep.equal(
          [linkMembers[1].toString()]
        )
        expect(
          projectAccess.isUserLinkSharingMemberDowngraded(linkMembers[1])
        ).to.equal(true)
        expect(
          projectAccess.isUserLinkSharingMemberDowngraded(linkMembers[0])
        ).to.equal(false)
      })
    })
  })

  describe('ProjectAccess fileTreeIsInHistory', function () {
    it('is true from the stage history owns the file tree', function (ctx) {
      const projectAccess = new ctx.CollaboratorsGetter.ProjectAccess({
        ...ctx.project,
        overleaf: {
          history: { otMigrationStage: HISTORY_FILE_TREE_STAGE },
        },
      })
      expect(projectAccess.fileTreeIsInHistory()).to.equal(true)
    })

    it('is false before that stage', function (ctx) {
      const projectAccess = new ctx.CollaboratorsGetter.ProjectAccess({
        ...ctx.project,
        overleaf: {
          history: { otMigrationStage: HISTORY_FILE_TREE_STAGE - 1 },
        },
      })
      expect(projectAccess.fileTreeIsInHistory()).to.equal(false)
    })

    it('is part of what getProjectAccess loads', function (ctx) {
      expect(ctx.CollaboratorsGetter.ProjectAccess.PROJECTION).to.include({
        overleaf: 1,
      })
    })
  })

  describe('ProjectAccess access-request helpers', function () {
    beforeEach(function (ctx) {
      ctx.requestedAt = new Date()
      ctx.requesterA = new ObjectId()
      ctx.requesterB = new ObjectId()
      ctx.projectWithRequests = {
        ...ctx.project,
        owner_ref: ctx.ownerRef,
        editAccessRequests: [
          {
            userId: ctx.requesterA,
            privilegeLevel: 'readAndWrite',
            requestedAt: ctx.requestedAt,
          },
          {
            userId: ctx.requesterB,
            privilegeLevel: 'review',
            requestedAt: ctx.requestedAt,
          },
        ],
      }
    })

    it('returns the count of pending requests', function (ctx) {
      const access = new ctx.CollaboratorsGetter.ProjectAccess(
        ctx.projectWithRequests
      )
      expect(access.accessRequestCount()).to.equal(2)
    })

    it('treats an empty/missing array as zero requests', function (ctx) {
      const access = new ctx.CollaboratorsGetter.ProjectAccess({
        ...ctx.project,
        owner_ref: ctx.ownerRef,
      })
      expect(access.accessRequestCount()).to.equal(0)
      expect(access.getAccessRequestForUser(ctx.requesterA)).to.be.null
    })

    it('looks up a single request without firing a user fetch', function (ctx) {
      const access = new ctx.CollaboratorsGetter.ProjectAccess(
        ctx.projectWithRequests
      )
      const result = access.getAccessRequestForUser(ctx.requesterB)
      expect(result).to.deep.equal({
        privilegeLevel: 'review',
        requestedAt: ctx.requestedAt,
      })
      expect(ctx.UserGetter.promises.getUsers).to.not.have.been.called
    })

    it('returns null when the user has no pending request', function (ctx) {
      const access = new ctx.CollaboratorsGetter.ProjectAccess(
        ctx.projectWithRequests
      )
      expect(access.getAccessRequestForUser(ctx.nonMemberRef)).to.be.null
      expect(access.getAccessRequestForUser(null)).to.be.null
    })

    it('batches user lookups and threads privilege/requestedAt through', async function (ctx) {
      const userA = {
        _id: ctx.requesterA,
        email: 'a@example.com',
        first_name: 'A',
        last_name: 'One',
      }
      const userB = {
        _id: ctx.requesterB,
        email: 'b@example.com',
        first_name: 'B',
        last_name: 'Two',
      }
      ctx.UserGetter.promises.getUsers.resolves([userA, userB])
      const access = new ctx.CollaboratorsGetter.ProjectAccess(
        ctx.projectWithRequests
      )
      const loaded = await access.loadAccessRequests()
      expect(ctx.UserGetter.promises.getUsers).to.have.been.calledOnce
      expect(loaded).to.have.lengthOf(2)
      expect(loaded[0]).to.deep.equal({
        user: userA,
        privilegeLevel: 'readAndWrite',
        requestedAt: ctx.requestedAt,
      })
      expect(loaded[1]).to.deep.equal({
        user: userB,
        privilegeLevel: 'review',
        requestedAt: ctx.requestedAt,
      })
    })

    it('drops requests whose user was deleted in the meantime', async function (ctx) {
      ctx.UserGetter.promises.getUsers.resolves([
        {
          _id: ctx.requesterA,
          email: 'a@example.com',
          first_name: 'A',
          last_name: 'One',
        },
      ])
      const access = new ctx.CollaboratorsGetter.ProjectAccess(
        ctx.projectWithRequests
      )
      const loaded = await access.loadAccessRequests()
      expect(loaded).to.have.lengthOf(1)
      expect(loaded[0].privilegeLevel).to.equal('readAndWrite')
    })

    it('builds the owner view with each requester’s current privilege level', async function (ctx) {
      const projectForView = {
        ...ctx.project,
        owner_ref: ctx.ownerRef,
        readOnly_refs: [ctx.requesterA],
        editAccessRequests: [
          {
            userId: ctx.requesterA,
            privilegeLevel: 'readAndWrite',
            requestedAt: ctx.requestedAt,
          },
        ],
      }
      ctx.UserGetter.promises.getUsers.resolves([
        {
          _id: ctx.requesterA,
          email: 'a@example.com',
          first_name: 'A',
          last_name: 'One',
        },
      ])
      const access = new ctx.CollaboratorsGetter.ProjectAccess(projectForView)
      const view = await access.loadAccessRequestsView()
      expect(view).to.deep.equal([
        {
          _id: ctx.requesterA,
          email: 'a@example.com',
          first_name: 'A',
          last_name: 'One',
          privilegeLevel: 'readAndWrite',
          currentPrivilegeLevel: 'readOnly',
          hasWorkspaceAccess: false,
          requestedAt: ctx.requestedAt,
        },
      ])
    })

    it('marks a requester who is not on the invited list as notInvited', async function (ctx) {
      const projectForView = {
        ...ctx.project,
        owner_ref: ctx.ownerRef,
        readOnly_refs: [],
        linkSharingMember_refs: [ctx.requesterA],
        editAccessRequests: [
          {
            userId: ctx.requesterA,
            privilegeLevel: 'readAndWrite',
            requestedAt: ctx.requestedAt,
          },
        ],
      }
      ctx.UserGetter.promises.getUsers.resolves([
        {
          _id: ctx.requesterA,
          email: 'a@example.com',
          first_name: 'A',
          last_name: 'One',
        },
      ])
      const access = new ctx.CollaboratorsGetter.ProjectAccess(projectForView)
      const view = await access.loadAccessRequestsView()
      expect(view[0].currentPrivilegeLevel).to.equal('notInvited')
    })

    it("leaves out the viewer's own request", async function (ctx) {
      const projectForView = {
        ...ctx.project,
        owner_ref: ctx.ownerRef,
        readOnly_refs: [ctx.requesterA],
        editAccessRequests: [
          {
            userId: ctx.requesterA,
            privilegeLevel: 'readAndWrite',
            requestedAt: ctx.requestedAt,
          },
        ],
      }
      ctx.UserGetter.promises.getUsers.resolves([
        {
          _id: ctx.requesterA,
          email: 'a@example.com',
          first_name: 'A',
          last_name: 'One',
        },
      ])
      const access = new ctx.CollaboratorsGetter.ProjectAccess(projectForView)

      const view = await access.loadAccessRequestsView(
        ctx.requesterA.toString()
      )

      expect(view).to.deep.equal([])
    })
  })
  describe('with a shared workspace', function () {
    beforeEach(function (ctx) {
      ctx.workspaceRef = new ObjectId()
      ctx.workspaceOnlyRef = new ObjectId()
      ctx.unrecordedMemberRef = new ObjectId()
      ctx.exGroupMemberRef = new ObjectId()

      ctx.project.workspace_ref = ctx.workspaceRef
      ctx.project.workspaceMember_refs = [
        ctx.workspaceOnlyRef,
        ctx.exGroupMemberRef,
        ctx.readOnlyRef1,
        ctx.readWriteRef1,
      ]
      ctx.workspaceAccess = {
        privilegeLevel: 'review',
        name: 'Acme Corp',
        subscriptionId: 'subscription-1',
        memberIds: [
          ctx.workspaceOnlyRef.toString(),
          ctx.unrecordedMemberRef.toString(),
          ctx.readOnlyRef1.toString(),
          ctx.readWriteRef1.toString(),
          ctx.ownerRef.toString(),
        ],
      }
    })

    async function getProjectAccess(ctx) {
      return await ctx.CollaboratorsGetter.promises.getProjectAccess(
        ctx.project._id
      )
    }

    describe('privilegeLevelForUser', function () {
      it('grants the workspace level to a group member with no grant of their own', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        expect(
          projectAccess.privilegeLevelForUser(ctx.workspaceOnlyRef)
        ).to.equal('review')
      })

      it('grants the workspace level to a group member who has never opened the project', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        expect(
          projectAccess.privilegeLevelForUser(ctx.unrecordedMemberRef)
        ).to.equal('review')
      })

      it('raises a lower named level to the workspace level', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        expect(projectAccess.privilegeLevelForUser(ctx.readOnlyRef1)).to.equal(
          'review'
        )
      })

      it('leaves a higher named level alone', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        expect(projectAccess.privilegeLevelForUser(ctx.readWriteRef1)).to.equal(
          'readAndWrite'
        )
      })

      it('leaves the owner alone', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        expect(projectAccess.privilegeLevelForUser(ctx.ownerRef)).to.equal(
          'owner'
        )
      })

      it('grants nothing to a recorded member who has left the group', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        expect(
          projectAccess.privilegeLevelForUser(ctx.exGroupMemberRef)
        ).to.equal(false)
      })

      it('grants nothing to a user unrelated to the project or the group', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        expect(projectAccess.privilegeLevelForUser(ctx.nonMemberRef)).to.equal(
          false
        )
      })

      it('ignores a workspace level outside the enum', async function (ctx) {
        ctx.workspaceAccess.privilegeLevel = 'owner'

        const projectAccess = await getProjectAccess(ctx)

        expect(
          projectAccess.privilegeLevelForUser(ctx.workspaceOnlyRef)
        ).to.equal(false)
      })

      it('grants nothing when the workspace resolves no access', async function (ctx) {
        ctx.workspaceAccess = null

        const projectAccess = await getProjectAccess(ctx)

        expect(
          projectAccess.privilegeLevelForUser(ctx.workspaceOnlyRef)
        ).to.equal(false)
      })
    })

    describe('namedPrivilegeLevelForUser', function () {
      it('ignores the workspace entirely', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        expect(
          projectAccess.namedPrivilegeLevelForUser(ctx.workspaceOnlyRef)
        ).to.equal(false)
        expect(
          projectAccess.namedPrivilegeLevelForUser(ctx.readOnlyRef1)
        ).to.equal('readOnly')
      })

      it('still reports the owner', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        expect(projectAccess.namedPrivilegeLevelForUser(ctx.ownerRef)).to.equal(
          'owner'
        )
      })
    })

    describe('invitedMemberIds', function () {
      it('leaves out workspace-only members', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        const ids = projectAccess.invitedMemberIds()
        expect(ids[0]).to.equal(ctx.ownerRef.toString())
        expect(ids).to.include(ctx.readOnlyRef1.toString())
        expect(ids).to.include(ctx.readWriteRef1.toString())
        expect(ids).not.to.include(ctx.workspaceOnlyRef.toString())
        expect(ids).not.to.include(ctx.readOnlyTokenRef.toString())
      })
    })

    describe('isUserDirectReadWriteMember', function () {
      beforeEach(function (ctx) {
        ctx.workspaceAccess.privilegeLevel = 'readAndWrite'
      })

      it('is true for a direct editor invite', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        expect(projectAccess.isUserDirectReadWriteMember(ctx.readWriteRef1)).to
          .be.true
      })

      it('ignores edit access from the workspace', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        expect(projectAccess.isUserInvitedReadWriteMember(ctx.workspaceOnlyRef))
          .to.be.true
        expect(projectAccess.isUserDirectReadWriteMember(ctx.workspaceOnlyRef))
          .to.be.false
        expect(projectAccess.isUserDirectReadWriteMember(ctx.readOnlyRef1)).to
          .be.false
      })
    })

    describe('hasWorkspaceAccess', function () {
      it('is true for a current group member', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        expect(projectAccess.hasWorkspaceAccess(ctx.workspaceOnlyRef)).to.be
          .true
        expect(projectAccess.hasWorkspaceAccess(ctx.readWriteRef1)).to.be.true
      })

      it('is false for someone outside the group', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        expect(projectAccess.hasWorkspaceAccess(ctx.readWriteRef2)).to.be.false
        expect(projectAccess.hasWorkspaceAccess(ctx.exGroupMemberRef)).to.be
          .false
      })

      it('is false with no user', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        expect(projectAccess.hasWorkspaceAccess(undefined)).to.be.false
      })
    })

    describe('loadAccessRequestsView', function () {
      beforeEach(function (ctx) {
        ctx.outsiderRef = new ObjectId()
        ctx.project.editAccessRequests = [
          {
            userId: ctx.workspaceOnlyRef,
            privilegeLevel: 'readAndWrite',
            requestedAt: new Date(),
          },
          {
            userId: ctx.outsiderRef,
            privilegeLevel: 'readAndWrite',
            requestedAt: new Date(),
          },
        ]
        ctx.UserGetter.promises.getUsers.resolves(
          [ctx.workspaceOnlyRef, ctx.outsiderRef].map(id => ({
            _id: id,
            email: `${id}@example.com`,
          }))
        )
      })

      it('marks a requester the workspace gives access', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        const view = await projectAccess.loadAccessRequestsView()
        const request = view.find(r => r._id.equals(ctx.workspaceOnlyRef))

        expect(request.hasWorkspaceAccess).to.be.true
        expect(request.currentPrivilegeLevel).to.equal('notInvited')
      })

      it('does not mark a requester from outside the group', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        const view = await projectAccess.loadAccessRequestsView()
        const request = view.find(r => r._id.equals(ctx.outsiderRef))

        expect(request.hasWorkspaceAccess).to.be.false
      })
    })

    describe('isManagingEditor', function () {
      beforeEach(function (ctx) {
        ctx.project.manager_refs = [ctx.readWriteRef1]
      })

      it('is true for the owner', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        expect(projectAccess.isManagingEditor(ctx.ownerRef)).to.be.true
      })

      it('is true for a listed editor in the group', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        expect(projectAccess.isManagingEditor(ctx.readWriteRef1)).to.be.true
      })

      it('is false for an editor who is not listed', async function (ctx) {
        ctx.project.manager_refs = []
        const projectAccess = await getProjectAccess(ctx)

        expect(projectAccess.isManagingEditor(ctx.readWriteRef1)).to.be.false
      })

      it('is false for a listed editor outside the group', async function (ctx) {
        ctx.project.manager_refs.push(ctx.readWriteRef2)
        const projectAccess = await getProjectAccess(ctx)

        expect(projectAccess.isManagingEditor(ctx.readWriteRef2)).to.be.false
      })

      it('is false for a listed member held at viewer', async function (ctx) {
        ctx.project.manager_refs.push(ctx.pendingEditorRef)
        ctx.workspaceAccess.memberIds.push(ctx.pendingEditorRef.toString())
        const projectAccess = await getProjectAccess(ctx)

        expect(projectAccess.isManagingEditor(ctx.pendingEditorRef)).to.be.false
      })

      it('is false when the group is no longer entitled to the workspace', async function (ctx) {
        ctx.workspaceAccess = null
        const projectAccess = await getProjectAccess(ctx)

        expect(projectAccess.isManagingEditor(ctx.ownerRef)).to.be.false
        expect(projectAccess.isManagingEditor(ctx.readWriteRef1)).to.be.false
      })

      it('is false on a project outside a workspace', async function (ctx) {
        delete ctx.project.workspace_ref
        const projectAccess = await getProjectAccess(ctx)

        expect(projectAccess.isManagingEditor(ctx.ownerRef)).to.be.false
        expect(projectAccess.isManagingEditor(ctx.readWriteRef1)).to.be.false
      })

      it('is false with no user', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        expect(projectAccess.isManagingEditor(undefined)).to.be.false
      })
    })

    describe('isWorkspaceManager', function () {
      beforeEach(function (ctx) {
        ctx.workspaceAccess.managerIds = [ctx.workspaceOnlyRef.toString()]
      })

      it('is true for a group admin or manager with no role on the project', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        expect(projectAccess.isWorkspaceManager(ctx.workspaceOnlyRef)).to.be
          .true
      })

      it('is false for a group member who is not a manager', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        expect(projectAccess.isWorkspaceManager(ctx.readWriteRef1)).to.be.false
      })

      it('is false when the group is no longer entitled to the workspace', async function (ctx) {
        ctx.workspaceAccess = null
        const projectAccess = await getProjectAccess(ctx)

        expect(projectAccess.isWorkspaceManager(ctx.workspaceOnlyRef)).to.be
          .false
      })

      it('is false with no user', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        expect(projectAccess.isWorkspaceManager(undefined)).to.be.false
      })
    })

    describe('isWorkspaceAdmin', function () {
      beforeEach(function (ctx) {
        ctx.workspaceAccess.managerIds = [
          ctx.workspaceOnlyRef.toString(),
          ctx.readWriteRef1.toString(),
        ]
        ctx.workspaceAccess.adminId = ctx.workspaceOnlyRef.toString()
      })

      it('is true for the group admin', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        expect(projectAccess.isWorkspaceAdmin(ctx.workspaceOnlyRef)).to.be.true
      })

      it('is false for a group manager', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        expect(projectAccess.isWorkspaceManager(ctx.readWriteRef1)).to.be.true
        expect(projectAccess.isWorkspaceAdmin(ctx.readWriteRef1)).to.be.false
      })

      it('is false when the group is no longer entitled to the workspace', async function (ctx) {
        ctx.workspaceAccess = null
        const projectAccess = await getProjectAccess(ctx)

        expect(projectAccess.isWorkspaceAdmin(ctx.workspaceOnlyRef)).to.be.false
      })

      it('is false with no user', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        expect(projectAccess.isWorkspaceAdmin(undefined)).to.be.false
      })
    })

    describe('hasWorkspaceLicense', function () {
      beforeEach(function (ctx) {
        ctx.workspaceAccess.managerIds = [ctx.workspaceOnlyRef.toString()]
        ctx.workspaceAccess.licensedIds = [ctx.readWriteRef1.toString()]
      })

      it('is true for a group member holding a license', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        expect(projectAccess.hasWorkspaceLicense(ctx.readWriteRef1)).to.be.true
      })

      it('is false for a group admin or manager without one', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        expect(projectAccess.hasWorkspaceLicense(ctx.workspaceOnlyRef)).to.be
          .false
      })

      it('is false when the group is no longer entitled to the workspace', async function (ctx) {
        ctx.workspaceAccess = null
        const projectAccess = await getProjectAccess(ctx)

        expect(projectAccess.hasWorkspaceLicense(ctx.readWriteRef1)).to.be.false
      })

      it('is false with no user', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        expect(projectAccess.hasWorkspaceLicense(undefined)).to.be.false
      })
    })

    describe('canManageAccess', function () {
      beforeEach(function (ctx) {
        ctx.project.manager_refs = [ctx.readWriteRef1]
        ctx.workspaceAccess.managerIds = [ctx.workspaceOnlyRef.toString()]
      })

      it('is true for the owner, a managing editor and a group manager', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        expect(projectAccess.canManageAccess(ctx.ownerRef)).to.be.true
        expect(projectAccess.canManageAccess(ctx.readWriteRef1)).to.be.true
        expect(projectAccess.canManageAccess(ctx.workspaceOnlyRef)).to.be.true
      })

      it('is false for other group members', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        expect(projectAccess.canManageAccess(ctx.readOnlyRef1)).to.be.false
        expect(projectAccess.canManageAccess(ctx.unrecordedMemberRef)).to.be
          .false
      })

      it('is true only for the owner on a project outside a workspace', async function (ctx) {
        delete ctx.project.workspace_ref
        const projectAccess = await getProjectAccess(ctx)

        expect(projectAccess.canManageAccess(ctx.ownerRef)).to.be.true
        expect(projectAccess.canManageAccess(ctx.readWriteRef1)).to.be.false
        expect(projectAccess.canManageAccess(ctx.workspaceOnlyRef)).to.be.false
      })
    })

    describe('accessRequestRecipientIds', function () {
      it('lists the managing editors, including the owner', async function (ctx) {
        ctx.project.manager_refs = [ctx.readWriteRef1, ctx.readWriteRef2]
        const projectAccess = await getProjectAccess(ctx)

        expect(projectAccess.accessRequestRecipientIds()).to.deep.equal([
          ctx.ownerRef.toString(),
          ctx.readWriteRef1.toString(),
        ])
      })

      it('leaves out group admins and managers', async function (ctx) {
        ctx.workspaceAccess.managerIds = [ctx.workspaceOnlyRef.toString()]
        const projectAccess = await getProjectAccess(ctx)

        expect(projectAccess.accessRequestRecipientIds()).to.deep.equal([
          ctx.ownerRef.toString(),
        ])
      })

      it('lists the owner on a project outside a workspace', async function (ctx) {
        delete ctx.project.workspace_ref
        ctx.project.manager_refs = [ctx.readWriteRef1]
        const projectAccess = await getProjectAccess(ctx)

        expect(projectAccess.accessRequestRecipientIds()).to.deep.equal([
          ctx.ownerRef.toString(),
        ])
      })

      it('falls back to the owner when the group is no longer entitled to the workspace', async function (ctx) {
        ctx.workspaceAccess = null
        ctx.project.manager_refs = [ctx.readWriteRef1]
        const projectAccess = await getProjectAccess(ctx)

        expect(projectAccess.accessRequestRecipientIds()).to.deep.equal([
          ctx.ownerRef.toString(),
        ])
      })
    })

    describe('getProjectAccessForProjects', function () {
      beforeEach(function (ctx) {
        ctx.otherProject = {
          ...ctx.project,
          _id: new ObjectId(),
          manager_refs: [ctx.readWriteRef1],
        }
        sinon.stub(Project, 'find').returns({
          exec: sinon.stub().resolves([ctx.project, ctx.otherProject]),
        })
      })

      it('resolves each project access, keyed by project id', async function (ctx) {
        const projectAccessById =
          await ctx.CollaboratorsGetter.promises.getProjectAccessForProjects([
            ctx.project._id,
            ctx.otherProject._id,
          ])

        expect(
          projectAccessById
            .get(ctx.otherProject._id.toString())
            .accessRequestRecipientIds()
        ).to.deep.equal([ctx.ownerRef.toString(), ctx.readWriteRef1.toString()])
        expect(projectAccessById.has(ctx.project._id.toString())).to.be.true
      })

      it('resolves a shared workspace once', async function (ctx) {
        await ctx.CollaboratorsGetter.promises.getProjectAccessForProjects([
          ctx.project._id,
          ctx.otherProject._id,
        ])

        expect(ctx.hooksFire.withArgs('getWorkspaceAccess').callCount).to.equal(
          1
        )
      })
    })

    describe('isBelowWorkspacePrivilegeLevel', function () {
      it('is true for a level under the workspace default', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        expect(
          projectAccess.isBelowWorkspacePrivilegeLevel(
            ctx.workspaceOnlyRef,
            'readOnly'
          )
        ).to.be.true
      })

      it('is false for the workspace default itself', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        expect(
          projectAccess.isBelowWorkspacePrivilegeLevel(
            ctx.workspaceOnlyRef,
            'review'
          )
        ).to.be.false
      })

      it('is false for a level above the workspace default', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        expect(
          projectAccess.isBelowWorkspacePrivilegeLevel(
            ctx.workspaceOnlyRef,
            'readAndWrite'
          )
        ).to.be.false
      })

      it('is false for a user the workspace grants nothing to', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        expect(
          projectAccess.isBelowWorkspacePrivilegeLevel(
            ctx.readWriteRef2,
            'readOnly'
          )
        ).to.be.false
      })
    })

    describe('isCoveredByWorkspacePrivilegeLevel', function () {
      it('is true for the workspace default itself', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        expect(
          projectAccess.isCoveredByWorkspacePrivilegeLevel(
            ctx.workspaceOnlyRef,
            'review'
          )
        ).to.be.true
      })

      it('is true for a level under the workspace default', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        expect(
          projectAccess.isCoveredByWorkspacePrivilegeLevel(
            ctx.workspaceOnlyRef,
            'readOnly'
          )
        ).to.be.true
      })

      it('is false for a level above the workspace default', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        expect(
          projectAccess.isCoveredByWorkspacePrivilegeLevel(
            ctx.workspaceOnlyRef,
            'readAndWrite'
          )
        ).to.be.false
      })

      it('is false for a user the workspace grants nothing to', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        expect(
          projectAccess.isCoveredByWorkspacePrivilegeLevel(
            ctx.readWriteRef2,
            'readOnly'
          )
        ).to.be.false
      })
    })

    describe('with a group level set on the project', function () {
      beforeEach(function (ctx) {
        ctx.project.workspacePrivilegeLevel = 'readAndWrite'
      })

      it('grants the project level to a group member', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        expect(
          projectAccess.privilegeLevelForUser(ctx.workspaceOnlyRef)
        ).to.equal('readAndWrite')
      })

      it('raises a named level below it', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        expect(projectAccess.privilegeLevelForUser(ctx.readOnlyRef1)).to.equal(
          'readAndWrite'
        )
      })

      it('grants nothing to someone outside the group', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        expect(
          projectAccess.privilegeLevelForUser(ctx.exGroupMemberRef)
        ).to.equal(false)
      })

      it('is ignored when below the workspace default', async function (ctx) {
        ctx.project.workspacePrivilegeLevel = 'readOnly'

        const projectAccess = await getProjectAccess(ctx)

        expect(
          projectAccess.privilegeLevelForUser(ctx.workspaceOnlyRef)
        ).to.equal('review')
      })

      it('is ignored when the workspace grants no access', async function (ctx) {
        ctx.workspaceAccess = null

        const projectAccess = await getProjectAccess(ctx)

        expect(
          projectAccess.privilegeLevelForUser(ctx.workspaceOnlyRef)
        ).to.equal(false)
        expect(projectAccess.getWorkspace()).to.be.null
      })

      it('is ignored when it is not a workspace level', async function (ctx) {
        ctx.project.workspacePrivilegeLevel = 'owner'

        const projectAccess = await getProjectAccess(ctx)

        expect(
          projectAccess.privilegeLevelForUser(ctx.workspaceOnlyRef)
        ).to.equal('review')
      })

      it('covers access requests up to the project level', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        expect(
          projectAccess.isCoveredByWorkspacePrivilegeLevel(
            ctx.workspaceOnlyRef,
            'readAndWrite'
          )
        ).to.be.true
      })

      it('reports both the project level and the default', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        expect(projectAccess.getWorkspace()).to.deep.equal({
          _id: ctx.workspaceRef,
          name: 'Acme Corp',
          privilegeLevel: 'readAndWrite',
          defaultPrivilegeLevel: 'review',
        })
      })
    })

    describe('getWorkspace', function () {
      it('returns the workspace id, name and default level', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        expect(projectAccess.getWorkspace()).to.deep.equal({
          _id: ctx.workspaceRef,
          name: 'Acme Corp',
          privilegeLevel: 'review',
          defaultPrivilegeLevel: 'review',
        })
      })

      it('reports an unnamed workspace as null', async function (ctx) {
        ctx.workspaceAccess.name = null

        const projectAccess = await getProjectAccess(ctx)

        expect(projectAccess.getWorkspace().name).to.be.null
      })

      it('resolves null when the workspace grants no access', async function (ctx) {
        ctx.workspaceAccess = null

        const projectAccess = await getProjectAccess(ctx)

        expect(projectAccess.getWorkspace()).to.be.null
      })
    })

    describe('isWorkspaceOnlyMember', function () {
      it('is true for a group member the project does not name', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        expect(projectAccess.isWorkspaceOnlyMember(ctx.workspaceOnlyRef)).to.be
          .true
      })

      it('is false for a group member the project also names', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        expect(projectAccess.isWorkspaceOnlyMember(ctx.readOnlyRef1)).to.be
          .false
      })

      it('is false for someone outside the group', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        expect(projectAccess.isWorkspaceOnlyMember(ctx.readWriteRef2)).to.be
          .false
      })
    })

    describe('shouldRecordWorkspaceMember', function () {
      it('is true for a group member reaching the project for the first time', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        expect(
          projectAccess.shouldRecordWorkspaceMember(ctx.unrecordedMemberRef)
        ).to.be.true
      })

      it('is false once the member has been recorded', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        expect(projectAccess.shouldRecordWorkspaceMember(ctx.workspaceOnlyRef))
          .to.be.false
      })

      it('is false for a member the project names', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        expect(projectAccess.shouldRecordWorkspaceMember(ctx.readWriteRef1)).to
          .be.false
      })

      it('is false for someone outside the group', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        expect(projectAccess.shouldRecordWorkspaceMember(ctx.nonMemberRef)).to
          .be.false
      })
    })

    describe('loadOwnerAndMembers', function () {
      beforeEach(function (ctx) {
        ctx.UserGetter.promises.getUsers.callsFake(async userIds =>
          userIds.map(id => ({ _id: id, email: `${id}@example.com` }))
        )
      })

      it('includes group members, marked with a workspace source', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        const { members } = await projectAccess.loadOwnerAndMembers()
        const workspaceMember = members.find(
          member => member.user._id === ctx.workspaceOnlyRef.toString()
        )

        expect(workspaceMember).to.exist
        expect(workspaceMember.source).to.equal('workspace')
        expect(workspaceMember.privilegeLevel).to.equal('review')
        expect(workspaceMember.hasWorkspaceAccess).to.be.true
      })

      it('marks a named member the workspace also covers', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        const { members } = await projectAccess.loadOwnerAndMembers()
        const namedMember = members.find(
          member => member.user._id === ctx.readOnlyRef1.toString()
        )

        expect(namedMember.source).to.equal('invite')
        expect(namedMember.hasWorkspaceAccess).to.be.true
        expect(namedMember.privilegeLevel).to.equal('review')
      })

      it('does not mark a named member from outside the group', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        const { members } = await projectAccess.loadOwnerAndMembers()
        const namedMember = members.find(
          member => member.user._id === ctx.readWriteRef2.toString()
        )

        expect(namedMember.source).to.equal('invite')
        expect(namedMember.hasWorkspaceAccess).to.be.undefined
      })

      it('marks a managing editor', async function (ctx) {
        ctx.project.manager_refs = [ctx.readWriteRef1]
        const projectAccess = await getProjectAccess(ctx)

        const { ownerMember, members } =
          await projectAccess.loadOwnerAndMembers()
        const managingEditor = members.find(
          member => member.user._id === ctx.readWriteRef1.toString()
        )
        const editor = members.find(
          member => member.user._id === ctx.readWriteRef2.toString()
        )

        expect(managingEditor.managingEditor).to.be.true
        expect(managingEditor.privilegeLevel).to.equal('readAndWrite')
        expect(editor.managingEditor).to.be.undefined
        expect(ownerMember.managingEditor).to.be.true
      })

      it('leaves out a recorded member who has left the group', async function (ctx) {
        const projectAccess = await getProjectAccess(ctx)

        const { members } = await projectAccess.loadOwnerAndMembers()

        expect(
          members.find(
            member => member.user._id === ctx.exGroupMemberRef.toString()
          )
        ).to.be.undefined
      })

      it('clears a pending upgrade the workspace level already covers', async function (ctx) {
        ctx.workspaceAccess.memberIds.push(ctx.pendingEditorRef.toString())
        ctx.project.workspaceMember_refs.push(ctx.pendingEditorRef)
        ctx.workspaceAccess.privilegeLevel = 'readAndWrite'

        const projectAccess = await getProjectAccess(ctx)

        const { members } = await projectAccess.loadOwnerAndMembers()
        const pendingEditor = members.find(
          member => member.user._id === ctx.pendingEditorRef.toString()
        )

        expect(pendingEditor.privilegeLevel).to.equal('readAndWrite')
        expect(pendingEditor.pendingEditor).to.be.undefined
      })
    })

    describe('fromProject', function () {
      it('resolves the workspace through the getWorkspaceAccess hook', async function (ctx) {
        await getProjectAccess(ctx)

        expect(ctx.hooksFire).to.have.been.calledWith(
          'getWorkspaceAccess',
          ctx.workspaceRef
        )
      })

      it('does not fire the hook for a project in no workspace', async function (ctx) {
        delete ctx.project.workspace_ref

        await getProjectAccess(ctx)

        expect(ctx.hooksFire).to.not.have.been.called
      })

      it('checks the owner once for a group-scoped link', async function (ctx) {
        const subscriptionId = new ObjectId()
        ctx.project.publicAccesLevel = 'private'
        ctx.project.linkSharingMember_refs = [ctx.nonMemberRef]
        ctx.SharingLinkGetter.promises.getSharingLinkForProject.resolves({
          privileges: 'readAndWrite',
          subscriptionId,
        })
        ctx.SubscriptionLocator.promises.hasActiveProfessionalGroupSubscription.resolves(
          false
        )
        ctx.SubscriptionLocator.promises.getSubscriptionByMemberIdAndId.resolves(
          { _id: subscriptionId }
        )

        const projectAccess = await getProjectAccess(ctx)

        expect(
          ctx.SubscriptionLocator.promises
            .hasActiveProfessionalGroupSubscription
        ).to.have.been.calledOnceWith(ctx.project.owner_ref, subscriptionId)
        expect(
          await projectAccess.linkPrivilegeLevelForUser(ctx.nonMemberRef)
        ).to.equal(false)
      })

      it('evaluates a given link without looking one up', async function (ctx) {
        ctx.project.publicAccesLevel = 'private'
        ctx.SharingLinkGetter.promises.getSharingLinkForProject.resolves({
          privileges: 'readOnly',
        })

        const projectAccess =
          await ctx.CollaboratorsGetter.promises.getProjectAccess(
            ctx.project._id,
            { sharingLink: { privileges: 'readAndWrite' } }
          )

        expect(ctx.SharingLinkGetter.promises.getSharingLinkForProject).to.not
          .have.been.called
        expect(
          await projectAccess.sharingLinkPrivilegeForUser(ctx.nonMemberRef)
        ).to.equal('readAndWrite')
      })

      it('does not check the owner for an unscoped link', async function (ctx) {
        ctx.project.publicAccesLevel = 'private'
        ctx.project.linkSharingMember_refs = [ctx.nonMemberRef]
        ctx.SharingLinkGetter.promises.getSharingLinkForProject.resolves({
          privileges: 'readOnly',
        })

        const projectAccess = await getProjectAccess(ctx)

        expect(
          ctx.SubscriptionLocator.promises
            .hasActiveProfessionalGroupSubscription
        ).to.not.have.been.called
        expect(
          await projectAccess.linkPrivilegeLevelForUser(ctx.nonMemberRef)
        ).to.equal('readOnly')
      })
    })
  })

  describe('recordWorkspaceMember', function () {
    it('records the user as having opened the project', async function (ctx) {
      const execStub = sinon.stub().resolves({ matchedCount: 1 })
      const updateOneStub = sinon
        .stub(Project, 'updateOne')
        .returns({ exec: execStub })

      await ctx.CollaboratorsGetter.promises.recordWorkspaceMember(
        ctx.project._id,
        ctx.userId
      )

      expect(updateOneStub).to.have.been.calledWith(
        { _id: ctx.project._id },
        { $addToSet: { workspaceMember_refs: ctx.userId } }
      )
      expect(execStub).to.have.been.called
    })
  })
})
