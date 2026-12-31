import { beforeEach, describe, it, vi, expect } from 'vitest'
import sinon from 'sinon'
import Errors from '../../../../app/src/Features/Errors/Errors.js'
import PrivilegeLevels from '../../../../app/src/Features/Authorization/PrivilegeLevels.mjs'
import PublicAccessLevels from '../../../../app/src/Features/Authorization/PublicAccessLevels.mjs'
import mongodb from 'mongodb-legacy'
const modulePath =
  '../../../../app/src/Features/Authorization/AuthorizationManager.mjs'

const { ObjectId } = mongodb

describe('AuthorizationManager', function () {
  beforeEach(async function (ctx) {
    ctx.user = { _id: new ObjectId() }
    ctx.project = { _id: new ObjectId() }
    ctx.doc = { _id: new ObjectId() }
    ctx.thread = { _id: new ObjectId() }
    ctx.token = 'some-token'

    ctx.ProjectGetter = {
      promises: {
        getProject: sinon.stub().resolves(null),
      },
    }
    ctx.ProjectGetter.promises.getProject
      .withArgs(ctx.project._id)
      .resolves(ctx.project)

    ctx.CollaboratorsGetter = {
      promises: {
        getProjectAccess: sinon.stub().resolves({
          publicAccessLevel: sinon.stub().returns(PublicAccessLevels.PRIVATE),
          privilegeLevelForUser: sinon.stub().returns(PrivilegeLevels.NONE),
          linkPrivilegeLevelForUser: sinon
            .stub()
            .resolves(PrivilegeLevels.NONE),
          getWorkspaceRef: sinon.stub().returns(null),
          canManageAccess: sinon.stub().returns(false),
          fileTreeIsInHistory: sinon.stub().returns(false),
        }),
      },
    }

    ctx.CollaboratorsHandler = {}

    ctx.SharingLinkGetter = {
      promises: {
        getSharingLinkByToken: sinon.stub().resolves(null),
      },
    }

    ctx.User = {
      findOne: sinon.stub().returns({ exec: sinon.stub().resolves(null) }),
    }
    ctx.User.findOne
      .withArgs({ _id: ctx.user._id })
      .returns({ exec: sinon.stub().resolves(ctx.user) })

    ctx.TokenAccessHandler = {
      promises: {
        validateTokenForAnonymousAccess: sinon
          .stub()
          .resolves({ isValidReadAndWrite: false, isValidReadOnly: false }),
      },
    }

    ctx.ChatApiHandler = {
      promises: {
        getThread: sinon
          .stub()
          .resolves({ messages: [{ user_id: new ObjectId() }] }),
      },
    }
    ctx.Features = {
      hasFeature: sinon.stub().returns(true),
    }
    ctx.Modules = { promises: { hooks: { fire: sinon.stub() } } }
    ctx.settings = {
      passwordStrengthOptions: {},
      adminPrivilegeAvailable: true,
      adminRolesEnabled: false,
      moduleImportSequence: [],
    }

    vi.doMock('mongodb-legacy', () => ({
      default: { ObjectId },
    }))

    vi.doMock('../../../../app/src/infrastructure/Features', () => ({
      default: ctx.Features,
    }))

    vi.doMock(
      '../../../../app/src/Features/Collaborators/CollaboratorsGetter',
      () => ({
        default: ctx.CollaboratorsGetter,
      })
    )

    vi.doMock(
      '../../../../app/src/Features/Collaborators/CollaboratorsHandler',
      () => ({
        default: ctx.CollaboratorsHandler,
      })
    )

    vi.doMock(
      '../../../../app/src/Features/Collaborators/SharingLinkGetter',
      () => ({
        default: ctx.SharingLinkGetter,
      })
    )

    vi.doMock('../../../../app/src/Features/Project/ProjectGetter', () => ({
      default: ctx.ProjectGetter,
    }))

    vi.doMock('../../../../app/src/models/User', () => ({
      User: ctx.User,
    }))

    vi.doMock(
      '../../../../app/src/Features/TokenAccess/TokenAccessHandler',
      () => ({
        default: ctx.TokenAccessHandler,
      })
    )

    vi.doMock('../../../../app/src/Features/Chat/ChatApiHandler', () => ({
      default: ctx.ChatApiHandler,
    }))

    vi.doMock('../../../../app/src/infrastructure/Modules', () => ({
      default: ctx.Modules,
    }))

    vi.doMock('@overleaf/settings', () => ({
      default: ctx.settings,
    }))

    ctx.AuthorizationManager = (await import(modulePath)).default
  })

  describe('isRestrictedUser', function () {
    it('should produce the correct values', function (ctx) {
      const notRestrictedScenarios = [
        [null, 'readAndWrite', false, false],
        ['id', 'readAndWrite', true, false],
        ['id', 'readAndWrite', true, true],
        ['id', 'readOnly', false, false],
        ['id', 'readOnly', false, true],
        ['id', 'review', false, true],
      ]
      const restrictedScenarios = [
        [null, 'readOnly', false, false],
        ['id', 'readOnly', true, false],
        [null, false, true, false],
        [null, false, false, false],
        ['id', false, true, false],
        ['id', false, false, false],
      ]
      for (const notRestrictedArgs of notRestrictedScenarios) {
        expect(
          ctx.AuthorizationManager.isRestrictedUser(...notRestrictedArgs)
        ).to.equal(false)
      }
      for (const restrictedArgs of restrictedScenarios) {
        expect(
          ctx.AuthorizationManager.isRestrictedUser(...restrictedArgs)
        ).to.equal(true)
      }
    })
  })

  describe('getPrivilegeLevelForProject', function () {
    describe('with sharing-link access', function () {
      function stubProjectAccess(
        ctx,
        linkPrivilegeLevel,
        publicAccessLevel,
        { fileTreeIsInHistory = false } = {}
      ) {
        ctx.CollaboratorsGetter.promises.getProjectAccess
          .withArgs(ctx.project._id)
          .resolves({
            publicAccessLevel: sinon
              .stub()
              .returns(publicAccessLevel || PublicAccessLevels.PRIVATE),
            privilegeLevelForUser: sinon.stub().returns(PrivilegeLevels.NONE),
            linkPrivilegeLevelForUser: sinon
              .stub()
              .withArgs(ctx.user._id)
              .resolves(linkPrivilegeLevel),
            fileTreeIsInHistory: sinon.stub().returns(fileTreeIsInHistory),
          })
      }

      it('returns the privilege the link grants', async function (ctx) {
        stubProjectAccess(ctx, PrivilegeLevels.READ_AND_WRITE)
        const result =
          await ctx.AuthorizationManager.promises.getPrivilegeLevelForProject(
            ctx.user._id,
            ctx.project._id,
            ctx.token
          )
        expect(result).to.equal(PrivilegeLevels.READ_AND_WRITE)
      })

      it('returns review for a reviewer link where the file tree is in mongo', async function (ctx) {
        stubProjectAccess(ctx, PrivilegeLevels.REVIEW)
        const result =
          await ctx.AuthorizationManager.promises.getPrivilegeLevelForProject(
            ctx.user._id,
            ctx.project._id,
            ctx.token
          )
        expect(result).to.equal(PrivilegeLevels.REVIEW)
      })

      it('returns read-only for a reviewer link where the file tree is in history', async function (ctx) {
        stubProjectAccess(ctx, PrivilegeLevels.REVIEW, null, {
          fileTreeIsInHistory: true,
        })
        const result =
          await ctx.AuthorizationManager.promises.getPrivilegeLevelForProject(
            ctx.user._id,
            ctx.project._id,
            ctx.token
          )
        expect(result).to.equal(PrivilegeLevels.READ_ONLY)
      })

      it('denies access when the link grants nothing', async function (ctx) {
        stubProjectAccess(ctx, PrivilegeLevels.NONE)
        const result =
          await ctx.AuthorizationManager.promises.getPrivilegeLevelForProject(
            ctx.user._id,
            ctx.project._id,
            ctx.token
          )
        expect(result).to.equal(false)
      })

      it('falls through to legacy public access when the link grants nothing', async function (ctx) {
        stubProjectAccess(
          ctx,
          PrivilegeLevels.NONE,
          PublicAccessLevels.READ_AND_WRITE
        )
        const result =
          await ctx.AuthorizationManager.promises.getPrivilegeLevelForProject(
            ctx.user._id,
            ctx.project._id,
            ctx.token
          )
        expect(result).to.equal(PrivilegeLevels.READ_AND_WRITE)
      })
    })

    describe('with a named reviewer', function () {
      function reviewerProjectAccess(ctx, { fileTreeIsInHistory }) {
        return {
          publicAccessLevel: sinon.stub().returns(PublicAccessLevels.PRIVATE),
          privilegeLevelForUser: sinon
            .stub()
            .withArgs(ctx.user._id)
            .returns(PrivilegeLevels.REVIEW),
          linkPrivilegeLevelForUser: sinon
            .stub()
            .resolves(PrivilegeLevels.NONE),
          fileTreeIsInHistory: sinon.stub().returns(fileTreeIsInHistory),
        }
      }

      it('returns review where the file tree is in mongo', async function (ctx) {
        ctx.CollaboratorsGetter.promises.getProjectAccess
          .withArgs(ctx.project._id)
          .resolves(reviewerProjectAccess(ctx, { fileTreeIsInHistory: false }))
        const result =
          await ctx.AuthorizationManager.promises.getPrivilegeLevelForProject(
            ctx.user._id,
            ctx.project._id,
            ctx.token
          )
        expect(result).to.equal(PrivilegeLevels.REVIEW)
      })

      it('returns read-only where the file tree is in history', async function (ctx) {
        ctx.CollaboratorsGetter.promises.getProjectAccess
          .withArgs(ctx.project._id)
          .resolves(reviewerProjectAccess(ctx, { fileTreeIsInHistory: true }))
        const result =
          await ctx.AuthorizationManager.promises.getPrivilegeLevelForProject(
            ctx.user._id,
            ctx.project._id,
            ctx.token
          )
        expect(result).to.equal(PrivilegeLevels.READ_ONLY)
      })

      it('returns read-only where the file tree is in history, given the project access', async function (ctx) {
        const result =
          await ctx.AuthorizationManager.promises.getPrivilegeLevelForProjectWithProjectAccess(
            ctx.user._id,
            ctx.project._id,
            ctx.token,
            reviewerProjectAccess(ctx, { fileTreeIsInHistory: true })
          )
        expect(result).to.equal(PrivilegeLevels.READ_ONLY)
      })
    })

    describe('with a token-based project', function () {
      beforeEach(function (ctx) {
        ctx.project.publicAccesLevel = 'tokenBased'
      })

      describe('with a user id with a privilege level', function () {
        beforeEach(async function (ctx) {
          ctx.CollaboratorsGetter.promises.getProjectAccess
            .withArgs(ctx.project._id)
            .resolves({
              publicAccessLevel: sinon
                .stub()
                .returns(PublicAccessLevels.PRIVATE),
              privilegeLevelForUser: sinon
                .stub()
                .withArgs(ctx.user._id)
                .returns(PrivilegeLevels.READ_ONLY),
            })
          ctx.result =
            await ctx.AuthorizationManager.promises.getPrivilegeLevelForProject(
              ctx.user._id,
              ctx.project._id,
              ctx.token
            )
        })

        it("should return the user's privilege level", function (ctx) {
          expect(ctx.result).to.equal('readOnly')
        })
      })

      describe('with a user id with no privilege level', function () {
        beforeEach(async function (ctx) {
          ctx.result =
            await ctx.AuthorizationManager.promises.getPrivilegeLevelForProject(
              ctx.user._id,
              ctx.project._id,
              ctx.token
            )
        })

        it('should return false', function (ctx) {
          expect(ctx.result).to.equal(false)
        })
      })

      describe('with a user id who is an admin', function () {
        beforeEach(async function (ctx) {
          ctx.user.isAdmin = true
          ctx.result =
            await ctx.AuthorizationManager.promises.getPrivilegeLevelForProject(
              ctx.user._id,
              ctx.project._id,
              ctx.token
            )
        })

        it('should return the user as an owner', function (ctx) {
          expect(ctx.result).to.equal('owner')
        })
      })

      describe('with no user (anonymous)', function () {
        describe('when the token is not valid', function () {
          beforeEach(async function (ctx) {
            ctx.result =
              await ctx.AuthorizationManager.promises.getPrivilegeLevelForProject(
                null,
                ctx.project._id,
                ctx.token
              )
          })

          it('should not call CollaboratorsGetter.getProjectAccess', function (ctx) {
            ctx.CollaboratorsGetter.promises.getProjectAccess.called.should.equal(
              false
            )
          })

          it('should check if the token is valid', function (ctx) {
            ctx.TokenAccessHandler.promises.validateTokenForAnonymousAccess.should.have.been.calledWith(
              ctx.project._id,
              ctx.token
            )
          })

          it('should return false', function (ctx) {
            expect(ctx.result).to.equal(false)
          })
        })

        describe('when the token is valid for read-and-write', function () {
          beforeEach(async function (ctx) {
            ctx.TokenAccessHandler.promises.validateTokenForAnonymousAccess =
              sinon
                .stub()
                .withArgs(ctx.project._id, ctx.token)
                .resolves({ isValidReadAndWrite: true, isValidReadOnly: false })
            ctx.result =
              await ctx.AuthorizationManager.promises.getPrivilegeLevelForProject(
                null,
                ctx.project._id,
                ctx.token
              )
          })

          it('should not call CollaboratorsGetter.getProjectAccess', function (ctx) {
            ctx.CollaboratorsGetter.promises.getProjectAccess.called.should.equal(
              false
            )
          })

          it('should check if the token is valid', function (ctx) {
            ctx.TokenAccessHandler.promises.validateTokenForAnonymousAccess.should.have.been.calledWith(
              ctx.project._id,
              ctx.token
            )
          })

          it('should give read-write access', function (ctx) {
            expect(ctx.result).to.equal('readAndWrite')
          })
        })

        describe('when the token is valid for read-only', function () {
          beforeEach(async function (ctx) {
            ctx.TokenAccessHandler.promises.validateTokenForAnonymousAccess =
              sinon
                .stub()
                .withArgs(ctx.project._id, ctx.token)
                .resolves({ isValidReadAndWrite: false, isValidReadOnly: true })
            ctx.result =
              await ctx.AuthorizationManager.promises.getPrivilegeLevelForProject(
                null,
                ctx.project._id,
                ctx.token
              )
          })

          it('should not call CollaboratorsGetter.getProjectAccess', function (ctx) {
            ctx.CollaboratorsGetter.promises.getProjectAccess.called.should.equal(
              false
            )
          })

          it('should check if the token is valid', function (ctx) {
            ctx.TokenAccessHandler.promises.validateTokenForAnonymousAccess.should.have.been.calledWith(
              ctx.project._id,
              ctx.token
            )
          })

          it('should give read-only access', function (ctx) {
            expect(ctx.result).to.equal('readOnly')
          })
        })
      })
    })

    describe('with a private project', function () {
      beforeEach(function (ctx) {
        ctx.project.publicAccesLevel = 'private'
      })

      describe('with a user id with a privilege level', function () {
        beforeEach(async function (ctx) {
          ctx.CollaboratorsGetter.promises.getProjectAccess
            .withArgs(ctx.project._id)
            .resolves({
              publicAccessLevel: sinon
                .stub()
                .returns(PublicAccessLevels.PRIVATE),
              privilegeLevelForUser: sinon
                .stub()
                .withArgs(ctx.user._id)
                .returns(PrivilegeLevels.READ_ONLY),
            })
          ctx.result =
            await ctx.AuthorizationManager.promises.getPrivilegeLevelForProject(
              ctx.user._id,
              ctx.project._id,
              ctx.token
            )
        })

        it("should return the user's privilege level", function (ctx) {
          expect(ctx.result).to.equal('readOnly')
        })
      })

      describe('with a user id with no privilege level', function () {
        beforeEach(async function (ctx) {
          ctx.result =
            await ctx.AuthorizationManager.promises.getPrivilegeLevelForProject(
              ctx.user._id,
              ctx.project._id,
              ctx.token
            )
        })

        it('should return false', function (ctx) {
          expect(ctx.result).to.equal(false)
        })
      })

      describe('with a user id who is an admin', function () {
        beforeEach(async function (ctx) {
          ctx.user.isAdmin = true
          ctx.result =
            await ctx.AuthorizationManager.promises.getPrivilegeLevelForProject(
              ctx.user._id,
              ctx.project._id,
              ctx.token
            )
        })

        it('should return the user as an owner', function (ctx) {
          expect(ctx.result).to.equal('owner')
        })
      })

      describe('with no user (anonymous)', function () {
        beforeEach(async function (ctx) {
          ctx.result =
            await ctx.AuthorizationManager.promises.getPrivilegeLevelForProject(
              null,
              ctx.project._id,
              ctx.token
            )
        })

        it('should not call CollaboratorsGetter.getProjectAccess', function (ctx) {
          ctx.CollaboratorsGetter.promises.getProjectAccess.called.should.equal(
            false
          )
        })

        it('should return false', function (ctx) {
          expect(ctx.result).to.equal(false)
        })
      })

      describe('with no user (anonymous) and a public sharing link', function () {
        beforeEach(async function (ctx) {
          ctx.SharingLinkGetter.promises.getSharingLinkByToken
            .withArgs(ctx.project._id, ctx.token)
            .resolves({ privileges: 'readOnly', subscriptionId: null })
          ctx.result =
            await ctx.AuthorizationManager.promises.getPrivilegeLevelForProject(
              null,
              ctx.project._id,
              ctx.token
            )
        })

        it('should look up the sharing link by token', function (ctx) {
          ctx.SharingLinkGetter.promises.getSharingLinkByToken.should.have.been.calledWith(
            ctx.project._id,
            ctx.token
          )
        })

        it('should give read-only access', function (ctx) {
          expect(ctx.result).to.equal('readOnly')
        })
      })

      describe('with no user (anonymous) and a sharing link that is not a public viewer link', function () {
        it('denies an editor link', async function (ctx) {
          ctx.SharingLinkGetter.promises.getSharingLinkByToken.resolves({
            privileges: 'readAndWrite',
            subscriptionId: null,
          })
          const result =
            await ctx.AuthorizationManager.promises.getPrivilegeLevelForProject(
              null,
              ctx.project._id,
              ctx.token
            )
          expect(result).to.equal(false)
        })

        it('denies a group-scoped viewer link', async function (ctx) {
          ctx.SharingLinkGetter.promises.getSharingLinkByToken.resolves({
            privileges: 'readOnly',
            subscriptionId: new ObjectId(),
          })
          const result =
            await ctx.AuthorizationManager.promises.getPrivilegeLevelForProject(
              null,
              ctx.project._id,
              ctx.token
            )
          expect(result).to.equal(false)
        })
      })

      describe('with no user (anonymous) and ignorePublicAccess', function () {
        beforeEach(async function (ctx) {
          ctx.SharingLinkGetter.promises.getSharingLinkByToken
            .withArgs(ctx.project._id, ctx.token)
            .resolves({ privileges: 'readOnly', subscriptionId: null })
          ctx.result =
            await ctx.AuthorizationManager.promises.getPrivilegeLevelForProject(
              null,
              ctx.project._id,
              ctx.token,
              { ignorePublicAccess: true }
            )
        })

        it('should not grant sharing-link access', function (ctx) {
          expect(ctx.result).to.equal(false)
        })
      })
    })

    describe('with a public project', function () {
      beforeEach(function (ctx) {
        ctx.project.publicAccesLevel = 'readAndWrite'
        ctx.CollaboratorsGetter.promises.getProjectAccess
          .withArgs(ctx.project._id)
          .resolves({
            publicAccessLevel: sinon
              .stub()
              .returns(ctx.project.publicAccesLevel),
            privilegeLevelForUser: sinon
              .stub()
              .withArgs(ctx.user._id)
              .returns(PrivilegeLevels.NONE),
            linkPrivilegeLevelForUser: sinon
              .stub()
              .resolves(PrivilegeLevels.NONE),
          })
      })

      describe('with a user id with a privilege level', function () {
        beforeEach(async function (ctx) {
          ctx.CollaboratorsGetter.promises.getProjectAccess
            .withArgs(ctx.project._id)
            .resolves({
              publicAccessLevel: sinon
                .stub()
                .returns(ctx.project.publicAccesLevel),
              privilegeLevelForUser: sinon
                .stub()
                .withArgs(ctx.user._id)
                .returns(PrivilegeLevels.READ_ONLY),
            })
          ctx.result =
            await ctx.AuthorizationManager.promises.getPrivilegeLevelForProject(
              ctx.user._id,
              ctx.project._id,
              ctx.token
            )
        })

        it("should return the user's privilege level", function (ctx) {
          expect(ctx.result).to.equal('readOnly')
        })
      })

      describe('with a user id with no privilege level', function () {
        beforeEach(async function (ctx) {
          ctx.result =
            await ctx.AuthorizationManager.promises.getPrivilegeLevelForProject(
              ctx.user._id,
              ctx.project._id,
              ctx.token
            )
        })

        it('should return the public privilege level', function (ctx) {
          expect(ctx.result).to.equal('readAndWrite')
        })
      })

      describe('with a user id who is an admin', function () {
        beforeEach(async function (ctx) {
          ctx.user.isAdmin = true
          ctx.result =
            await ctx.AuthorizationManager.promises.getPrivilegeLevelForProject(
              ctx.user._id,
              ctx.project._id,
              ctx.token
            )
        })

        it('should return the user as an owner', function (ctx) {
          expect(ctx.result).to.equal('owner')
        })
      })

      describe('with no user (anonymous)', function () {
        beforeEach(async function (ctx) {
          ctx.result =
            await ctx.AuthorizationManager.promises.getPrivilegeLevelForProject(
              null,
              ctx.project._id,
              ctx.token
            )
        })

        it('should not call CollaboratorsGetter.getProjectAccess', function (ctx) {
          ctx.CollaboratorsGetter.promises.getProjectAccess.called.should.equal(
            false
          )
        })

        it('should return the public privilege level', function (ctx) {
          expect(ctx.result).to.equal('readAndWrite')
        })
      })

      describe('with link-sharing disabled', function () {
        beforeEach(async function (ctx) {
          ctx.Features.hasFeature.withArgs('link-sharing').returns(false)
          ctx.result =
            await ctx.AuthorizationManager.promises.getPrivilegeLevelForProject(
              null,
              ctx.project._id,
              ctx.token
            )
        })

        it('should not call CollaboratorsGetter.getProjectAccess', function (ctx) {
          ctx.CollaboratorsGetter.promises.getProjectAccess.called.should.equal(
            false
          )
        })

        it('should return false', function (ctx) {
          expect(ctx.result).to.equal(false)
        })
      })
    })

    describe("when the project doesn't exist", function () {
      beforeEach(function (ctx) {
        ctx.CollaboratorsGetter.promises.getProjectAccess.rejects(
          new Errors.NotFoundError()
        )
      })
      it('should return a NotFoundError', async function (ctx) {
        const someOtherId = new ObjectId()
        await expect(
          ctx.AuthorizationManager.promises.getPrivilegeLevelForProject(
            ctx.user._id,
            someOtherId,
            ctx.token
          )
        ).to.be.rejectedWith(Errors.NotFoundError)
      })
    })

    describe('when the project id is not valid', function () {
      beforeEach(function (ctx) {
        ctx.CollaboratorsGetter.promises.getProjectAccess
          .withArgs(ctx.project._id)
          .resolves({
            publicAccessLevel: sinon.stub().returns(PublicAccessLevels.PRIVATE),
            privilegeLevelForUser: sinon
              .stub()
              .withArgs(ctx.user._id)
              .returns(PrivilegeLevels.READ_ONLY),
          })
      })

      it('should return a error', async function (ctx) {
        await expect(
          ctx.AuthorizationManager.promises.getPrivilegeLevelForProject(
            undefined,
            'not project id',
            ctx.token
          )
        ).to.be.rejected
      })
    })
  })

  testPermission('canUserReadProject', {
    siteAdmin: true,
    owner: true,
    readAndWrite: true,
    review: true,
    readOnly: true,
    publicReadAndWrite: true,
    publicReadOnly: true,
    tokenReadAndWrite: true,
    tokenReadOnly: true,
  })

  testPermission('canUserWriteOrReviewProjectContent', {
    siteAdmin: true,
    owner: true,
    readAndWrite: true,
    review: true,
    publicReadAndWrite: true,
    tokenReadAndWrite: true,
  })

  testPermission('canUserWriteProjectContent', {
    siteAdmin: true,
    owner: true,
    readAndWrite: true,
    publicReadAndWrite: true,
    tokenReadAndWrite: true,
  })

  testPermission('canUserWriteProjectSettings', {
    siteAdmin: true,
    owner: true,
    readAndWrite: true,
    tokenReadAndWrite: true,
  })

  testPermission('canUserRenameProject', {
    siteAdmin: true,
    owner: true,
  })

  testPermission('canUserAdminProject', { siteAdmin: true, owner: true })

  describe('canUserRenameProject in a shared workspace', function () {
    beforeEach(function (ctx) {
      ctx.workspaceId = new ObjectId()
      ctx.privilegeLevel = PrivilegeLevels.READ_AND_WRITE
      ctx.CollaboratorsGetter.promises.getProjectAccess
        .withArgs(ctx.project._id)
        .callsFake(async () => ({
          publicAccessLevel: sinon.stub().returns(PublicAccessLevels.PRIVATE),
          privilegeLevelForUser: sinon.stub().returns(ctx.privilegeLevel),
          linkPrivilegeLevelForUser: sinon
            .stub()
            .resolves(PrivilegeLevels.NONE),
          getWorkspaceRef: sinon.stub().returns(ctx.workspaceId),
        }))
      ctx.Modules.promises.hooks.fire
        .withArgs('isWorkspaceAdmin', ctx.user._id, ctx.workspaceId)
        .resolves([false])
    })

    it('allows the project owner', async function (ctx) {
      ctx.privilegeLevel = PrivilegeLevels.OWNER

      const canRename =
        await ctx.AuthorizationManager.promises.canUserRenameProject(
          ctx.user._id,
          ctx.project._id,
          ctx.token
        )

      expect(canRename).to.equal(true)
    })

    it('denies a member who has joined the project', async function (ctx) {
      const canRename =
        await ctx.AuthorizationManager.promises.canUserRenameProject(
          ctx.user._id,
          ctx.project._id,
          ctx.token
        )

      expect(canRename).to.equal(false)
    })

    it('denies a group admin who does not own the project', async function (ctx) {
      ctx.Modules.promises.hooks.fire
        .withArgs('isWorkspaceAdmin', ctx.user._id, ctx.workspaceId)
        .resolves([true])

      const canRename =
        await ctx.AuthorizationManager.promises.canUserRenameProject(
          ctx.user._id,
          ctx.project._id,
          ctx.token
        )

      expect(canRename).to.equal(false)
    })
  })

  testPermission('canUserManageProjectAccess', {
    siteAdmin: true,
    owner: true,
  })

  describe('canUserManageProjectAccess for a managing editor or group manager', function () {
    beforeEach(function (ctx) {
      ctx.canManageAccess = true
      ctx.CollaboratorsGetter.promises.getProjectAccess
        .withArgs(ctx.project._id)
        .callsFake(async () => ({
          publicAccessLevel: sinon.stub().returns(PublicAccessLevels.PRIVATE),
          privilegeLevelForUser: sinon
            .stub()
            .returns(PrivilegeLevels.READ_AND_WRITE),
          linkPrivilegeLevelForUser: sinon
            .stub()
            .resolves(PrivilegeLevels.NONE),
          getWorkspaceRef: sinon.stub().returns(new ObjectId()),
          canManageAccess: sinon
            .stub()
            .withArgs(ctx.user._id)
            .returns(ctx.canManageAccess),
        }))
    })

    it('allows them', async function (ctx) {
      const canManage =
        await ctx.AuthorizationManager.promises.canUserManageProjectAccess(
          ctx.user._id,
          ctx.project._id,
          ctx.token
        )

      expect(canManage).to.equal(true)
    })

    it('denies an editor who cannot manage access', async function (ctx) {
      ctx.canManageAccess = false

      const canManage =
        await ctx.AuthorizationManager.promises.canUserManageProjectAccess(
          ctx.user._id,
          ctx.project._id,
          ctx.token
        )

      expect(canManage).to.equal(false)
    })
  })

  describe('isUserSiteAdmin', function () {
    describe('when user is admin', function () {
      beforeEach(function (ctx) {
        ctx.user.isAdmin = true
      })

      it('should return true', async function (ctx) {
        const isAdmin = await ctx.AuthorizationManager.promises.isUserSiteAdmin(
          ctx.user._id
        )
        expect(isAdmin).to.equal(true)
      })
    })

    describe('when user is not admin', function () {
      it('should return false', async function (ctx) {
        const isAdmin = await ctx.AuthorizationManager.promises.isUserSiteAdmin(
          ctx.user._id
        )
        expect(isAdmin).to.equal(false)
      })
    })

    describe('when user is not found', function () {
      it('should return false', async function (ctx) {
        const someOtherId = new ObjectId()
        const isAdmin =
          await ctx.AuthorizationManager.promises.isUserSiteAdmin(someOtherId)
        expect(isAdmin).to.equal(false)
      })
    })

    describe('when no user is passed', function () {
      it('should return false', async function (ctx) {
        const isAdmin =
          await ctx.AuthorizationManager.promises.isUserSiteAdmin(null)
        expect(isAdmin).to.equal(false)
      })
    })
  })

  describe('canUserDeleteOrResolveThread', function () {
    it('should return true when user has write permissions', async function (ctx) {
      ctx.CollaboratorsGetter.promises.getProjectAccess
        .withArgs(ctx.project._id)
        .resolves({
          publicAccessLevel: sinon.stub().returns(PublicAccessLevels.PRIVATE),
          privilegeLevelForUser: sinon
            .stub()
            .withArgs(ctx.user._id)
            .returns(PrivilegeLevels.READ_AND_WRITE),
        })

      const canResolve =
        await ctx.AuthorizationManager.promises.canUserDeleteOrResolveThread(
          ctx.user._id,
          ctx.project._id,
          ctx.thread._id,
          ctx.token
        )

      expect(canResolve).to.equal(true)
    })

    it('should return false when user has read permission', async function (ctx) {
      ctx.CollaboratorsGetter.promises.getProjectAccess
        .withArgs(ctx.project._id)
        .resolves({
          publicAccessLevel: sinon.stub().returns(PublicAccessLevels.PRIVATE),
          privilegeLevelForUser: sinon
            .stub()
            .withArgs(ctx.user._id)
            .returns(PrivilegeLevels.READ_ONLY),
        })

      const canResolve =
        await ctx.AuthorizationManager.promises.canUserDeleteOrResolveThread(
          ctx.user._id,
          ctx.project._id,
          ctx.thread._id,
          ctx.token
        )

      expect(canResolve).to.equal(false)
    })

    describe('when user has review permission', function () {
      beforeEach(function (ctx) {
        ctx.CollaboratorsGetter.promises.getProjectAccess
          .withArgs(ctx.project._id)
          .resolves({
            publicAccessLevel: sinon.stub().returns(PublicAccessLevels.PRIVATE),
            privilegeLevelForUser: sinon
              .stub()
              .withArgs(ctx.user._id)
              .returns(PrivilegeLevels.REVIEW),
            fileTreeIsInHistory: sinon.stub().returns(false),
          })
      })

      it('should return false when user is not the comment author', async function (ctx) {
        const canResolve =
          await ctx.AuthorizationManager.promises.canUserDeleteOrResolveThread(
            ctx.user._id,
            ctx.project._id,
            ctx.thread._id,
            ctx.token
          )

        expect(canResolve).to.equal(false)
      })

      it('should return true when user is the thread author', async function (ctx) {
        ctx.ChatApiHandler.promises.getThread
          .withArgs(ctx.project._id, ctx.thread._id)
          .resolves({ messages: [{ user_id: ctx.user._id }] })

        const canResolve =
          await ctx.AuthorizationManager.promises.canUserDeleteOrResolveThread(
            ctx.user._id,
            ctx.project._id,
            ctx.thread._id,
            ctx.token
          )

        expect(canResolve).to.equal(true)
      })
    })
  })
})

function testPermission(permission, privilegeLevels) {
  describe(permission, function () {
    describe('when authenticated', function () {
      describe('when user is site admin', function () {
        beforeEach(function (ctx) {
          ctx.annotate('Set user as site admin')
          ctx.user.isAdmin = true
        })
        expectPermission(permission, privilegeLevels.siteAdmin || false)
      })
      describe('admin without permissions', function () {
        beforeEach(function (ctx) {
          ctx.user.isAdmin = true
          ctx.settings.adminRolesEnabled = true
          ctx.Modules.promises.hooks.fire
            .withArgs('getAdminCapabilities')
            .resolves([])
        })
        expectPermission(permission, false)
      })
      describe('admin with `view-project-content`', function () {
        beforeEach(function (ctx) {
          ctx.user.isAdmin = true
          ctx.settings.adminRolesEnabled = true
          ctx.Modules.promises.hooks.fire
            .withArgs('getAdminCapabilities')
            .resolves([['view-project-content']])
        })
        expectPermission(permission, privilegeLevels.readOnly || false)
      })
      describe('admin with `modify-project`', function () {
        beforeEach(function (ctx) {
          ctx.user.isAdmin = true
          ctx.settings.adminRolesEnabled = true
          ctx.Modules.promises.hooks.fire
            .withArgs('getAdminCapabilities')
            .resolves([
              [
                'view-project-content',
                'view-project-setting',
                'modify-project-content',
                'modify-project-setting',
              ],
            ])
        })
        expectPermission(permission, privilegeLevels.siteAdmin || false)
      })

      describe('when user is owner', function () {
        setupUserPrivilegeLevel(PrivilegeLevels.OWNER)
        expectPermission(permission, privilegeLevels.owner || false)
      })

      describe('when user has read-write access', function () {
        setupUserPrivilegeLevel(PrivilegeLevels.READ_AND_WRITE)
        expectPermission(permission, privilegeLevels.readAndWrite || false)
      })

      describe('when user has review access', function () {
        setupUserPrivilegeLevel(PrivilegeLevels.REVIEW)
        expectPermission(permission, privilegeLevels.review || false)
      })

      describe('when user has review access where the file tree is in history', function () {
        setupUserPrivilegeLevel(PrivilegeLevels.REVIEW, {
          fileTreeIsInHistory: true,
        })
        expectPermission(permission, privilegeLevels.readOnly || false)
      })

      describe('when user has read-only access', function () {
        setupUserPrivilegeLevel(PrivilegeLevels.READ_ONLY)
        expectPermission(permission, privilegeLevels.readOnly || false)
      })

      describe('when user has read-write access as the public', function () {
        setupPublicAccessLevel(PublicAccessLevels.READ_AND_WRITE)
        expectPermission(
          permission,
          privilegeLevels.publicReadAndWrite || false
        )
      })

      describe('when user has read-only access as the public', function () {
        setupPublicAccessLevel(PublicAccessLevels.READ_ONLY)
        expectPermission(permission, privilegeLevels.publicReadOnly || false)
      })

      describe('when user is not found', function () {
        it('should return false', async function (ctx) {
          const otherUserId = new ObjectId()
          const value = await ctx.AuthorizationManager.promises[permission](
            otherUserId,
            ctx.project._id,
            ctx.token
          )
          expect(value).to.equal(false)
        })
      })
    })

    describe('when anonymous', function () {
      beforeEach(function (ctx) {
        ctx.user = null
      })

      describe('with read-write access through a token', function () {
        setupTokenAccessLevel('readAndWrite')
        expectPermission(permission, privilegeLevels.tokenReadAndWrite || false)
      })

      describe('with read-only access through a token', function () {
        setupTokenAccessLevel('readOnly')
        expectPermission(permission, privilegeLevels.tokenReadOnly || false)
      })

      describe('with public read-write access', function () {
        setupPublicAccessLevel(PublicAccessLevels.READ_AND_WRITE)
        expectPermission(
          permission,
          privilegeLevels.publicReadAndWrite || false
        )
      })

      describe('with public read-only access', function () {
        setupPublicAccessLevel(PublicAccessLevels.READ_ONLY)
        expectPermission(permission, privilegeLevels.publicReadOnly || false)
      })
    })
  })
}

function setupUserPrivilegeLevel(
  privilegeLevel,
  { fileTreeIsInHistory = false } = {}
) {
  beforeEach(function (ctx) {
    ctx.annotate(`set user privilege level to ${privilegeLevel}`)
    ctx.CollaboratorsGetter.promises.getProjectAccess
      .withArgs(ctx.project._id)
      .resolves({
        publicAccessLevel: sinon.stub().returns(PublicAccessLevels.PRIVATE),
        privilegeLevelForUser: sinon
          .stub()
          .withArgs(ctx.user._id)
          .returns(privilegeLevel),
        linkPrivilegeLevelForUser: sinon.stub().resolves(PrivilegeLevels.NONE),
        getWorkspaceRef: sinon.stub().returns(null),
        canManageAccess: sinon.stub().returns(false),
        fileTreeIsInHistory: sinon.stub().returns(fileTreeIsInHistory),
      })
  })
}

function setupPublicAccessLevel(level) {
  beforeEach(function (ctx) {
    ctx.annotate(`set public access level to ${level}`)
    ctx.project.publicAccesLevel = level
    ctx.CollaboratorsGetter.promises.getProjectAccess
      .withArgs(ctx.project._id)
      .resolves({
        publicAccessLevel: sinon.stub().returns(ctx.project.publicAccesLevel),
        privilegeLevelForUser: sinon.stub().returns(PrivilegeLevels.NONE),
        linkPrivilegeLevelForUser: sinon.stub().resolves(PrivilegeLevels.NONE),
        getWorkspaceRef: sinon.stub().returns(null),
        canManageAccess: sinon.stub().returns(false),
      })
  })
}

function setupTokenAccessLevel(level) {
  beforeEach(function (ctx) {
    ctx.annotate(`set token access level to ${level}`)
    ctx.project.publicAccesLevel = PublicAccessLevels.TOKEN_BASED
    ctx.TokenAccessHandler.promises.validateTokenForAnonymousAccess
      .withArgs(ctx.project._id, ctx.token)
      .resolves({
        isValidReadAndWrite: level === 'readAndWrite',
        isValidReadOnly: level === 'readOnly',
      })
  })
}

function expectPermission(permission, expectedValue) {
  it(`should return ${expectedValue}`, async function (ctx) {
    const value = await ctx.AuthorizationManager.promises[permission](
      ctx.user && ctx.user._id,
      ctx.project._id,
      ctx.token
    )
    expect(value).to.equal(expectedValue)
  })
}
