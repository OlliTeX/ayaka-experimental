import { beforeEach, describe, expect, it, vi } from 'vitest'
import sinon from 'sinon'
import mongodb from 'mongodb-legacy'
import {
  InvalidParamsError,
  InvalidRequestError,
} from '@overleaf/validation-tools'
import Errors from '../../../../app/src/Features/Errors/Errors.js'
import MockRequest from '../helpers/MockRequest.mjs'
import MockResponse from '../helpers/MockResponse.mjs'

const ObjectId = mongodb.ObjectId

const MODULE_PATH =
  '../../../../app/src/Features/Collaborators/CollaboratorsController.mjs'

vi.mock('../../../../app/src/Features/Errors/Errors.js', () =>
  vi.importActual('../../../../app/src/Features/Errors/Errors.js')
)

describe('CollaboratorsController', function () {
  beforeEach(async function (ctx) {
    ctx.res = new MockResponse(vi)
    ctx.req = new MockRequest(vi)

    ctx.user = { _id: new ObjectId(), email: 'user@example.com' }
    ctx.projectId = new ObjectId()
    ctx.callback = sinon.stub()

    ctx.CollaboratorsHandler = {
      promises: {
        removeUserFromProject: sinon.stub().resolves(),
        setCollaboratorPrivilegeLevel: sinon.stub().resolves(),
        requestAccess: sinon.stub().resolves({ isNew: true }),
        removeAccessRequest: sinon
          .stub()
          .resolves({ removed: true, privilegeLevel: 'review' }),
        grantAccessRequests: sinon.stub().resolves(true),
        removeAccessRequests: sinon.stub().resolves([]),
      },
      createTokenHashPrefix: sinon.stub().returns('abc123'),
    }
    ctx.CollaboratorsInviteHandler = {
      promises: {
        revokeInviteForUser: sinon.stub().resolves(),
      },
    }
    ctx.projectAccess = {
      getOwnerId: sinon.stub().returns(ctx.user._id),
      isOwner: sinon.stub().returns(false),
      accessRequestRecipientIds: sinon.stub().returns([]),
      accessRequestCount: sinon.stub().returns(0),
      loadAccessRequests: sinon.stub().resolves([]),
      loadAccessRequestsView: sinon.stub().resolves([]),
      getAccessRequestForUser: sinon.stub().returns(null),
      privilegeLevelForUser: sinon.stub().returns('readOnly'),
      namedPrivilegeLevelForUser: sinon.stub().returns('readOnly'),
      isUserDirectReadWriteMember: sinon.stub().returns(false),
      hasWorkspaceAccess: sinon.stub().returns(false),
      isManagingEditor: sinon.stub().returns(false),
      isWorkspaceManager: sinon.stub().returns(false),
      isWorkspaceOnlyMember: sinon.stub().returns(false),
      isBelowWorkspacePrivilegeLevel: sinon.stub().returns(false),
      isCoveredByWorkspacePrivilegeLevel: sinon.stub().returns(false),
      getWorkspaceRef: sinon.stub().returns(undefined),
      getWorkspace: sinon.stub().returns(null),
      fileTreeIsInHistory: sinon.stub().returns(false),
    }
    ctx.CollaboratorsGetter = {
      promises: {
        getAllInvitedMembers: sinon.stub(),
        getProjectAccess: sinon.stub().resolves(ctx.projectAccess),
        getPublicShareTokens: sinon.stub(),
      },
    }
    ctx.Features = {
      hasFeature: sinon.stub().returns(true),
    }
    ctx.Modules = {
      promises: {
        hooks: { fire: sinon.stub().resolves([]) },
      },
    }
    ctx.AuthorizationManager = {
      promises: {
        getPrivilegeLevelForProject: sinon.stub().resolves('readOnly'),
        canUserAdminProject: sinon.stub().resolves(true),
      },
    }
    ctx.AnalyticsManager = {
      recordEventForUserInBackground: sinon.stub(),
    }
    ctx.EmailHandler = {
      promises: {
        sendEmail: sinon.stub().resolves(),
      },
    }
    ctx.EditorRealTimeController = {
      emitToRoom: sinon.stub(),
    }
    ctx.HttpErrorHandler = {
      badRequest: sinon.stub(),
      conflict: sinon.stub(),
      forbidden: sinon.stub(),
      notFound: sinon.stub(),
    }
    ctx.TagsHandler = {
      promises: {
        removeProjectFromAllTags: sinon.stub().resolves(),
      },
    }
    ctx.SessionManager = {
      getSessionUser: sinon.stub().returns(ctx.user),
      getLoggedInUserId: sinon.stub().returns(ctx.user._id),
    }

    ctx.UserGetter = {
      promises: {
        getAllInvitedMembers: sinon.stub(),
        getUser: sinon.stub().resolves(ctx.user),
        getUsers: sinon.stub().resolves([]),
        getUserConfirmedEmails: sinon
          .stub()
          .resolves([{ email: 'req@example.com' }]),
      },
    }
    ctx.OwnershipTransferHandler = {
      promises: {
        transferOwnership: sinon.stub().resolves(),
      },
    }
    ctx.TokenAccessHandler = {
      getRequestToken: sinon.stub().returns('access-token'),
      createTokenHashPrefix: sinon.stub().returns('hash-prefix'),
    }

    ctx.ProjectAuditLogHandler = {
      addEntryInBackground: sinon.stub(),
    }

    ctx.ProjectGetter = {
      promises: {
        getProject: sinon.stub().resolves({ owner_ref: ctx.user._id }),
      },
    }

    ctx.SplitTestHandler = {
      promises: {
        getAssignment: sinon.stub().resolves({ variant: 'default' }),
        getAssignmentForUser: sinon.stub().resolves({ variant: 'default' }),
      },
    }

    ctx.LimitationsManager = {
      promises: {
        canAddXEditCollaborators: sinon.stub().resolves(),
        canChangeCollaboratorPrivilegeLevel: sinon.stub().resolves(true),
        getEditCollaboratorSlotsLeft: sinon.stub().resolves(10),
      },
    }

    vi.doMock('mongodb-legacy', () => ({
      default: { ObjectId },
    }))

    vi.doMock(
      '../../../../app/src/Features/Collaborators/CollaboratorsHandler.mjs',
      () => ({
        default: ctx.CollaboratorsHandler,
      })
    )

    vi.doMock(
      '../../../../app/src/Features/Collaborators/CollaboratorsGetter.mjs',
      () => ({
        default: ctx.CollaboratorsGetter,
      })
    )

    vi.doMock(
      '../../../../app/src/Features/Collaborators/CollaboratorsInviteHandler.mjs',
      () => ({
        default: ctx.CollaboratorsInviteHandler,
      })
    )

    vi.doMock(
      '../../../../app/src/Features/Collaborators/OwnershipTransferHandler.mjs',
      () => ({
        default: ctx.OwnershipTransferHandler,
      })
    )

    vi.doMock(
      '../../../../app/src/Features/Editor/EditorRealTimeController',
      () => ({
        default: ctx.EditorRealTimeController,
      })
    )

    vi.doMock(
      '../../../../app/src/Features/Errors/HttpErrorHandler.mjs',
      () => ({
        default: ctx.HttpErrorHandler,
      })
    )

    vi.doMock('../../../../app/src/Features/Tags/TagsHandler.mjs', () => ({
      default: ctx.TagsHandler,
    }))

    vi.doMock(
      '../../../../app/src/Features/Authentication/SessionManager.mjs',
      () => ({
        default: ctx.SessionManager,
      })
    )

    vi.doMock('../../../../app/src/Features/User/UserGetter.mjs', () => ({
      default: ctx.UserGetter,
    }))

    vi.doMock(
      '../../../../app/src/Features/TokenAccess/TokenAccessHandler.mjs',
      () => ({
        default: ctx.TokenAccessHandler,
      })
    )

    vi.doMock(
      '../../../../app/src/Features/Project/ProjectAuditLogHandler.mjs',
      () => ({
        default: ctx.ProjectAuditLogHandler,
      })
    )

    vi.doMock('../../../../app/src/Features/Project/ProjectGetter.mjs', () => ({
      default: ctx.ProjectGetter,
    }))

    vi.doMock(
      '../../../../app/src/Features/SplitTests/SplitTestHandler.mjs',
      () => ({
        default: ctx.SplitTestHandler,
      })
    )

    vi.doMock(
      '../../../../app/src/Features/Subscription/LimitationsManager.mjs',
      () => ({
        default: ctx.LimitationsManager,
      })
    )

    vi.doMock(
      '../../../../app/src/Features/Authorization/AuthorizationManager.mjs',
      () => ({
        default: ctx.AuthorizationManager,
      })
    )

    vi.doMock(
      '../../../../app/src/Features/Analytics/AnalyticsManager.mjs',
      () => ({
        default: ctx.AnalyticsManager,
      })
    )

    vi.doMock('../../../../app/src/Features/Email/EmailHandler.mjs', () => ({
      default: ctx.EmailHandler,
    }))

    vi.doMock('../../../../app/src/infrastructure/Features.mjs', () => ({
      default: ctx.Features,
    }))

    vi.doMock('../../../../app/src/infrastructure/Modules.mjs', () => ({
      default: ctx.Modules,
    }))

    ctx.CollaboratorsController = (await import(MODULE_PATH)).default
  })

  describe('removeUserFromProject', function () {
    beforeEach(async function (ctx) {
      await new Promise(resolve => {
        ctx.req.params = {
          Project_id: ctx.projectId.toString(),
          user_id: ctx.user._id.toString(),
        }
        ctx.res.sendStatus = sinon.spy(() => {
          resolve()
        })
        ctx.CollaboratorsController.removeUserFromProject(ctx.req, ctx.res)
      })
    })

    it('should from the user from the project', function (ctx) {
      expect(
        ctx.CollaboratorsHandler.promises.removeUserFromProject
      ).to.have.been.calledWith(
        ctx.projectId.toString(),
        ctx.user._id.toString()
      )
    })

    it('should emit a userRemovedFromProject event to the proejct', function (ctx) {
      expect(ctx.EditorRealTimeController.emitToRoom).to.have.been.calledWith(
        ctx.projectId.toString(),
        'userRemovedFromProject',
        ctx.user._id.toString()
      )
    })

    it('should send the back a success response', function (ctx) {
      ctx.res.sendStatus.calledWith(204).should.equal(true)
    })

    it('should have called emitToRoom', function (ctx) {
      expect(ctx.EditorRealTimeController.emitToRoom).to.have.been.calledWith(
        ctx.projectId.toString(),
        'project:membership:changed'
      )
    })

    it('should look up the collaborator email', function (ctx) {
      expect(ctx.UserGetter.promises.getUser).to.have.been.calledWith(
        { _id: ctx.user._id.toString() },
        { email: 1 }
      )
    })

    it('should write a project audit log', function (ctx) {
      ctx.ProjectAuditLogHandler.addEntryInBackground.should.have.been.calledWith(
        ctx.projectId.toString(),
        'remove-collaborator',
        ctx.user._id,
        ctx.req.ip,
        {
          userId: ctx.user._id.toString(),
          collaboratorEmail: 'user@example.com',
        }
      )
    })
  })

  describe('removeUserFromProject with a malformed project id', function () {
    it('rejects the request instead of removing anyone', async function (ctx) {
      ctx.req.params = {
        Project_id: 'not-an-object-id',
        user_id: ctx.user._id.toString(),
      }
      await ctx.CollaboratorsController.removeUserFromProject(
        ctx.req,
        ctx.res
      ).should.be.rejectedWith(InvalidParamsError)
      expect(ctx.CollaboratorsHandler.promises.removeUserFromProject).to.not
        .have.been.called
    })
  })

  describe('removeSelfFromProject', function () {
    beforeEach(async function (ctx) {
      await new Promise(resolve => {
        ctx.req.params = { Project_id: ctx.projectId.toString() }
        ctx.res.sendStatus = sinon.spy(() => {
          resolve()
        })
        ctx.CollaboratorsController.removeSelfFromProject(ctx.req, ctx.res)
      })
    })

    it('should remove the logged in user from the project', function (ctx) {
      expect(
        ctx.CollaboratorsHandler.promises.removeUserFromProject
      ).to.have.been.calledWith(ctx.projectId.toString(), ctx.user._id)
    })

    it('should emit a userRemovedFromProject event to the proejct', function (ctx) {
      expect(ctx.EditorRealTimeController.emitToRoom).to.have.been.calledWith(
        ctx.projectId.toString(),
        'userRemovedFromProject',
        ctx.user._id
      )
    })

    it('should remove the project from all tags', function (ctx) {
      expect(
        ctx.TagsHandler.promises.removeProjectFromAllTags
      ).to.have.been.calledWith(ctx.user._id, ctx.projectId.toString())
    })

    it('should return a success code', function (ctx) {
      ctx.res.sendStatus.calledWith(204).should.equal(true)
    })

    it('should emit a project:membership:changed event to the project', function (ctx) {
      expect(ctx.EditorRealTimeController.emitToRoom).to.have.been.calledWith(
        ctx.projectId.toString(),
        'project:membership:changed',
        { members: true }
      )
    })

    it('should write a project audit log', function (ctx) {
      ctx.ProjectAuditLogHandler.addEntryInBackground.should.have.been.calledWith(
        ctx.projectId.toString(),
        'leave-project',
        ctx.user._id,
        ctx.req.ip
      )
    })
  })

  describe('removeSelfFromProject with a malformed project id', function () {
    it('rejects the request instead of removing anyone', async function (ctx) {
      ctx.req.params = { Project_id: 'not-an-object-id' }
      await ctx.CollaboratorsController.removeSelfFromProject(
        ctx.req,
        ctx.res
      ).should.be.rejectedWith(InvalidParamsError)
      expect(ctx.CollaboratorsHandler.promises.removeUserFromProject).to.not
        .have.been.called
    })
  })

  describe('getAllMembers', function () {
    beforeEach(async function (ctx) {
      await new Promise(resolve => {
        ctx.req.params = { Project_id: ctx.projectId.toString() }
        ctx.res.json = sinon.spy(() => {
          resolve()
        })
        ctx.next = sinon.stub()
        ctx.members = [{ a: 1 }]
        ctx.CollaboratorsGetter.promises.getAllInvitedMembers.resolves(
          ctx.members
        )
        ctx.CollaboratorsController.getAllMembers(ctx.req, ctx.res, ctx.next)
      })
    })

    it('should not produce an error', function (ctx) {
      ctx.next.callCount.should.equal(0)
    })

    it('should produce a json response', function (ctx) {
      ctx.res.json.callCount.should.equal(1)
      ctx.res.json.calledWith({ members: ctx.members }).should.equal(true)
    })

    it('should call CollaboratorsGetter.getAllInvitedMembers', function (ctx) {
      expect(ctx.CollaboratorsGetter.promises.getAllInvitedMembers).to.have.been
        .calledOnce
    })

    describe('when CollaboratorsGetter.getAllInvitedMembers produces an error', function () {
      beforeEach(async function (ctx) {
        await new Promise(resolve => {
          ctx.res.json = sinon.stub()
          ctx.next = sinon.spy(() => {
            resolve()
          })
          ctx.CollaboratorsGetter.promises.getAllInvitedMembers.rejects(
            new Error('woops')
          )
          ctx.CollaboratorsController.getAllMembers(ctx.req, ctx.res, ctx.next)
        })
      })

      it('should produce an error', function (ctx) {
        expect(ctx.next).to.have.been.calledOnce
        expect(ctx.next).to.have.been.calledWithMatch(
          sinon.match.instanceOf(Error)
        )
      })

      it('should not produce a json response', function (ctx) {
        ctx.res.json.callCount.should.equal(0)
      })
    })
  })

  describe('getAllMembers with a malformed project id', function () {
    it('rejects the request instead of listing members', async function (ctx) {
      ctx.req.params = { Project_id: 'not-an-object-id' }
      await ctx.CollaboratorsController.getAllMembers(
        ctx.req,
        ctx.res
      ).should.be.rejectedWith(InvalidParamsError)
      expect(ctx.CollaboratorsGetter.promises.getAllInvitedMembers).to.not.have
        .been.called
    })
  })

  describe('getAccessRequests', function () {
    beforeEach(async function (ctx) {
      ctx.requesterId = new ObjectId()
      ctx.editAccessRequests = [
        {
          _id: ctx.requesterId,
          email: 'r@e.com',
          first_name: 'Req',
          last_name: 'User',
          privilegeLevel: 'readAndWrite',
          currentPrivilegeLevel: 'readOnly',
          requestedAt: new Date(),
        },
      ]
      ctx.projectAccess.loadAccessRequestsView = sinon
        .stub()
        .resolves(ctx.editAccessRequests)
      await new Promise(resolve => {
        ctx.req.params = { Project_id: ctx.projectId.toString() }
        ctx.res.json = sinon.spy(() => resolve())
        ctx.CollaboratorsController.getAccessRequests(ctx.req, ctx.res)
      })
    })

    it('responds with the flattened owner view of the requests', function (ctx) {
      expect(
        ctx.CollaboratorsGetter.promises.getProjectAccess
      ).to.have.been.calledWith(ctx.projectId.toString())
      expect(ctx.res.json).to.have.been.calledWith({
        editAccessRequests: ctx.editAccessRequests,
      })
    })

    it("leaves out the viewer's own request", function (ctx) {
      expect(ctx.projectAccess.loadAccessRequestsView).to.have.been.calledWith(
        ctx.user._id
      )
    })
  })

  describe('getAccessRequests with a malformed project id', function () {
    it('rejects the request instead of listing access requests', async function (ctx) {
      ctx.req.params = { Project_id: 'not-an-object-id' }
      await ctx.CollaboratorsController.getAccessRequests(
        ctx.req,
        ctx.res
      ).should.be.rejectedWith(InvalidParamsError)
      expect(ctx.CollaboratorsGetter.promises.getProjectAccess).to.not.have.been
        .called
    })
  })

  describe('setCollaboratorInfo', function () {
    beforeEach(function (ctx) {
      ctx.req.params = {
        Project_id: ctx.projectId.toString(),
        user_id: ctx.user._id.toString(),
      }
      ctx.req.body = { privilegeLevel: 'readOnly' }
    })

    it('should set the collaborator privilege level', async function (ctx) {
      await new Promise(resolve => {
        ctx.res.sendStatus = status => {
          expect(status).to.equal(204)
          expect(
            ctx.CollaboratorsHandler.promises.setCollaboratorPrivilegeLevel
          ).to.have.been.calledWith(
            ctx.projectId.toString(),
            ctx.user._id.toString(),
            'readOnly'
          )
          resolve()
        }
        ctx.CollaboratorsController.setCollaboratorInfo(ctx.req, ctx.res)
      })
    })

    it('fires the enforceCollaboratorLimit hook after changing the privilege level', async function (ctx) {
      await new Promise(resolve => {
        ctx.res.sendStatus = sinon.spy(() => resolve())
        ctx.CollaboratorsController.setCollaboratorInfo(ctx.req, ctx.res)
      })
      expect(ctx.Modules.promises.hooks.fire).to.have.been.calledWith(
        'enforceCollaboratorLimit',
        ctx.projectId.toString()
      )
    })

    it('emits a project membership changed event to refresh access requests', async function (ctx) {
      await new Promise(resolve => {
        ctx.res.sendStatus = sinon.spy(() => resolve())
        ctx.CollaboratorsController.setCollaboratorInfo(ctx.req, ctx.res)
      })
      expect(ctx.EditorRealTimeController.emitToRoom).to.have.been.calledWith(
        ctx.projectId.toString(),
        'project:membership:changed',
        { accessRequests: true }
      )
    })

    it('disconnects the user when their privilege level changes', async function (ctx) {
      await new Promise(resolve => {
        ctx.res.sendStatus = sinon.spy(() => resolve())
        ctx.CollaboratorsController.setCollaboratorInfo(ctx.req, ctx.res)
      })
      expect(ctx.EditorRealTimeController.emitToRoom).to.have.been.calledWith(
        ctx.projectId.toString(),
        'project:collaboratorAccessLevel:changed',
        { userId: ctx.user._id.toString() }
      )
    })

    it('disconnects a sharing link editor who becomes an invited editor', async function (ctx) {
      ctx.req.body = { privilegeLevel: 'readAndWrite' }
      await new Promise(resolve => {
        ctx.res.sendStatus = sinon.spy(() => resolve())
        ctx.CollaboratorsController.setCollaboratorInfo(ctx.req, ctx.res)
      })
      expect(ctx.EditorRealTimeController.emitToRoom).to.have.been.calledWith(
        ctx.projectId.toString(),
        'project:collaboratorAccessLevel:changed',
        { userId: ctx.user._id.toString() }
      )
    })

    it('refreshes the members list without disconnecting when only the managing editor role changes', async function (ctx) {
      ctx.req.body = { privilegeLevel: 'readAndWrite', managingEditor: true }
      ctx.projectAccess.isUserDirectReadWriteMember.returns(true)
      ctx.projectAccess.getWorkspace.returns({ _id: 'workspace' })
      ctx.projectAccess.hasWorkspaceAccess.returns(true)
      await new Promise(resolve => {
        ctx.res.sendStatus = sinon.spy(() => resolve())
        ctx.CollaboratorsController.setCollaboratorInfo(ctx.req, ctx.res)
      })
      expect(
        ctx.EditorRealTimeController.emitToRoom
      ).to.not.have.been.calledWith(
        sinon.match.any,
        'project:collaboratorAccessLevel:changed'
      )
      expect(ctx.EditorRealTimeController.emitToRoom).to.have.been.calledWith(
        ctx.projectId.toString(),
        'project:membership:changed',
        { members: true, accessRequests: true }
      )
    })

    it('should return a 404 when the project or collaborator is not found', async function (ctx) {
      await new Promise(resolve => {
        ctx.HttpErrorHandler.notFound = sinon.spy((req, res) => {
          expect(req).to.equal(ctx.req)
          expect(res).to.equal(ctx.res)
          resolve()
        })

        ctx.CollaboratorsHandler.promises.setCollaboratorPrivilegeLevel.rejects(
          new Errors.NotFoundError()
        )
        ctx.CollaboratorsController.setCollaboratorInfo(ctx.req, ctx.res)
      })
    })

    it('refuses with a limit error reason when the change would exceed the collaborator limit', async function (ctx) {
      ctx.LimitationsManager.promises.canChangeCollaboratorPrivilegeLevel.resolves(
        false
      )
      await new Promise(resolve => {
        ctx.HttpErrorHandler.forbidden = sinon.spy(() => resolve())
        ctx.CollaboratorsController.setCollaboratorInfo(ctx.req, ctx.res)
      })
      expect(ctx.HttpErrorHandler.forbidden).to.have.been.calledWith(
        ctx.req,
        ctx.res,
        sinon.match.string,
        { errorReason: 'edit_collaborator_limit_reached' }
      )
      expect(ctx.CollaboratorsHandler.promises.setCollaboratorPrivilegeLevel).to
        .not.have.been.called
    })

    it('should pass the error to the next handler when setting the privilege level fails', async function (ctx) {
      await new Promise(resolve => {
        ctx.next = sinon.spy(err => {
          expect(err).instanceOf(Error)
          resolve()
        })

        ctx.CollaboratorsHandler.promises.setCollaboratorPrivilegeLevel.rejects(
          new Error()
        )
        ctx.CollaboratorsController.setCollaboratorInfo(
          ctx.req,
          ctx.res,
          ctx.next
        )
      })
    })

    it('rejects an unrecognized field in the body instead of falling back', async function (ctx) {
      ctx.req.body = { privilegeLevel: 'readOnly', notARealField: 'nope' }
      await new Promise(resolve => {
        ctx.next = sinon.spy(err => {
          expect(err).to.be.instanceOf(InvalidRequestError)
          resolve()
        })
        ctx.CollaboratorsController.setCollaboratorInfo(
          ctx.req,
          ctx.res,
          ctx.next
        )
      })
      expect(ctx.CollaboratorsHandler.promises.setCollaboratorPrivilegeLevel).to
        .not.have.been.called
    })

    describe('when making the collaborator a managing editor', function () {
      beforeEach(function (ctx) {
        ctx.req.body = { privilegeLevel: 'readAndWrite', managingEditor: true }
        ctx.projectAccess.getWorkspace.returns({
          _id: new ObjectId(),
          name: 'Acme Corp',
          privilegeLevel: 'readOnly',
        })
        ctx.projectAccess.hasWorkspaceAccess
          .withArgs(ctx.user._id.toString())
          .returns(true)
      })

      it('sets editor access with the managing editor role', async function (ctx) {
        await new Promise(resolve => {
          ctx.res.sendStatus = sinon.spy(() => resolve())
          ctx.CollaboratorsController.setCollaboratorInfo(ctx.req, ctx.res)
        })

        expect(ctx.res.sendStatus).to.have.been.calledWith(204)
        expect(
          ctx.CollaboratorsHandler.promises.setCollaboratorPrivilegeLevel
        ).to.have.been.calledWith(
          ctx.projectId.toString(),
          ctx.user._id.toString(),
          'readAndWrite',
          { managingEditor: true }
        )
      })

      it('refuses the role with a level other than editor', async function (ctx) {
        ctx.req.body = { privilegeLevel: 'review', managingEditor: true }

        await new Promise(resolve => {
          ctx.HttpErrorHandler.badRequest = sinon.spy(() => resolve())
          ctx.CollaboratorsController.setCollaboratorInfo(ctx.req, ctx.res)
        })

        expect(ctx.CollaboratorsHandler.promises.setCollaboratorPrivilegeLevel)
          .to.not.have.been.called
      })

      it('refuses the role on a project outside a shared workspace', async function (ctx) {
        ctx.projectAccess.getWorkspace.returns(null)

        await new Promise(resolve => {
          ctx.HttpErrorHandler.badRequest = sinon.spy(() => resolve())
          ctx.CollaboratorsController.setCollaboratorInfo(ctx.req, ctx.res)
        })

        expect(ctx.CollaboratorsHandler.promises.setCollaboratorPrivilegeLevel)
          .to.not.have.been.called
      })

      it('refuses the role for someone outside the group', async function (ctx) {
        ctx.projectAccess.hasWorkspaceAccess
          .withArgs(ctx.user._id.toString())
          .returns(false)

        await new Promise(resolve => {
          ctx.HttpErrorHandler.badRequest = sinon.spy(() => resolve())
          ctx.CollaboratorsController.setCollaboratorInfo(ctx.req, ctx.res)
        })

        expect(ctx.CollaboratorsHandler.promises.setCollaboratorPrivilegeLevel)
          .to.not.have.been.called
      })
    })

    describe('when a group admin or manager changes their own access', function () {
      beforeEach(function (ctx) {
        ctx.AuthorizationManager.promises.canUserAdminProject.resolves(false)
        ctx.projectAccess.isWorkspaceManager
          .withArgs(ctx.user._id.toString())
          .returns(true)
        ctx.projectAccess.privilegeLevelForUser
          .withArgs(ctx.user._id.toString())
          .returns('review')
        ctx.projectAccess.getWorkspace.returns({
          _id: new ObjectId(),
          name: 'Acme Corp',
          privilegeLevel: 'review',
        })
        ctx.projectAccess.hasWorkspaceAccess
          .withArgs(ctx.user._id.toString())
          .returns(true)
      })

      it('refuses to raise their level', async function (ctx) {
        ctx.req.body = { privilegeLevel: 'readAndWrite' }

        await new Promise(resolve => {
          ctx.HttpErrorHandler.forbidden = sinon.spy(() => resolve())
          ctx.CollaboratorsController.setCollaboratorInfo(ctx.req, ctx.res)
        })

        expect(ctx.CollaboratorsHandler.promises.setCollaboratorPrivilegeLevel)
          .to.not.have.been.called
      })

      it('refuses to raise their level when their id is in uppercase', async function (ctx) {
        ctx.req.params.user_id = ctx.user._id.toString().toUpperCase()
        ctx.req.body = { privilegeLevel: 'readAndWrite' }

        await new Promise(resolve => {
          ctx.HttpErrorHandler.forbidden = sinon.spy(() => resolve())
          ctx.CollaboratorsController.setCollaboratorInfo(ctx.req, ctx.res)
        })

        expect(ctx.CollaboratorsHandler.promises.setCollaboratorPrivilegeLevel)
          .to.not.have.been.called
      })

      it('refuses to make themselves a managing editor', async function (ctx) {
        ctx.projectAccess.privilegeLevelForUser
          .withArgs(ctx.user._id.toString())
          .returns('readAndWrite')
        ctx.req.body = { privilegeLevel: 'readAndWrite', managingEditor: true }

        await new Promise(resolve => {
          ctx.HttpErrorHandler.forbidden = sinon.spy(() => resolve())
          ctx.CollaboratorsController.setCollaboratorInfo(ctx.req, ctx.res)
        })

        expect(ctx.CollaboratorsHandler.promises.setCollaboratorPrivilegeLevel)
          .to.not.have.been.called
      })

      it('lets them lower their level', async function (ctx) {
        ctx.projectAccess.privilegeLevelForUser
          .withArgs(ctx.user._id.toString())
          .returns('readAndWrite')
        ctx.req.body = { privilegeLevel: 'review' }

        await new Promise(resolve => {
          ctx.res.sendStatus = sinon.spy(() => resolve())
          ctx.CollaboratorsController.setCollaboratorInfo(ctx.req, ctx.res)
        })

        expect(ctx.res.sendStatus).to.have.been.calledWith(204)
      })

      it('lets a site admin who is also a group admin raise their level', async function (ctx) {
        ctx.AuthorizationManager.promises.canUserAdminProject.resolves(true)
        ctx.req.body = { privilegeLevel: 'readAndWrite' }

        await new Promise(resolve => {
          ctx.res.sendStatus = sinon.spy(() => resolve())
          ctx.CollaboratorsController.setCollaboratorInfo(ctx.req, ctx.res)
        })

        expect(ctx.res.sendStatus).to.have.been.calledWith(204)
        expect(
          ctx.AuthorizationManager.promises.canUserAdminProject
        ).to.have.been.calledWith(
          ctx.user._id.toString(),
          ctx.projectId.toString()
        )
      })

      it('lets a managing editor who is also a group manager change it', async function (ctx) {
        ctx.projectAccess.isManagingEditor
          .withArgs(ctx.user._id.toString())
          .returns(true)
        ctx.projectAccess.privilegeLevelForUser
          .withArgs(ctx.user._id.toString())
          .returns('readAndWrite')
        ctx.req.body = { privilegeLevel: 'readAndWrite', managingEditor: true }

        await new Promise(resolve => {
          ctx.res.sendStatus = sinon.spy(() => resolve())
          ctx.CollaboratorsController.setCollaboratorInfo(ctx.req, ctx.res)
        })

        expect(ctx.res.sendStatus).to.have.been.calledWith(204)
      })
    })

    it('refuses to let someone without a group role raise their own level', async function (ctx) {
      ctx.AuthorizationManager.promises.canUserAdminProject.resolves(false)
      ctx.req.body = { privilegeLevel: 'readAndWrite' }

      await new Promise(resolve => {
        ctx.HttpErrorHandler.forbidden = sinon.spy(() => resolve())
        ctx.CollaboratorsController.setCollaboratorInfo(ctx.req, ctx.res)
      })

      expect(ctx.CollaboratorsHandler.promises.setCollaboratorPrivilegeLevel).to
        .not.have.been.called
    })

    it('removes the managing editor role when setting plain editor access', async function (ctx) {
      ctx.req.body = { privilegeLevel: 'readAndWrite' }

      await new Promise(resolve => {
        ctx.res.sendStatus = sinon.spy(() => resolve())
        ctx.CollaboratorsController.setCollaboratorInfo(ctx.req, ctx.res)
      })

      expect(
        ctx.CollaboratorsHandler.promises.setCollaboratorPrivilegeLevel
      ).to.have.been.calledWith(
        ctx.projectId.toString(),
        ctx.user._id.toString(),
        'readAndWrite',
        { managingEditor: false }
      )
    })

    describe('when setting privilege level to readAndWrite', function () {
      beforeEach(function (ctx) {
        ctx.req.body = { privilegeLevel: 'readAndWrite' }
      })

      describe('when owner can add new edit collaborators', function () {
        it('should set privilege level after checking collaborators can be added', async function (ctx) {
          await new Promise(resolve => {
            ctx.res.sendStatus = status => {
              expect(status).to.equal(204)
              expect(
                ctx.LimitationsManager.promises
                  .canChangeCollaboratorPrivilegeLevel
              ).to.have.been.calledWith(
                ctx.projectId.toString(),
                ctx.user._id.toString(),
                'readAndWrite'
              )
              resolve()
            }
            ctx.CollaboratorsController.setCollaboratorInfo(ctx.req, ctx.res)
          })
        })
      })

      describe('when owner cannot add edit collaborators', function () {
        beforeEach(function (ctx) {
          ctx.LimitationsManager.promises.canChangeCollaboratorPrivilegeLevel.resolves(
            false
          )
        })

        it('should return a 403 if trying to set a new edit collaborator', async function (ctx) {
          await new Promise(resolve => {
            ctx.HttpErrorHandler.forbidden = sinon.spy((req, res) => {
              expect(req).to.equal(ctx.req)
              expect(res).to.equal(ctx.res)
              expect(
                ctx.LimitationsManager.promises
                  .canChangeCollaboratorPrivilegeLevel
              ).to.have.been.calledWith(
                ctx.projectId.toString(),
                ctx.user._id.toString(),
                'readAndWrite'
              )
              expect(
                ctx.CollaboratorsHandler.promises.setCollaboratorPrivilegeLevel
              ).to.not.have.been.called
              resolve()
            })
            ctx.CollaboratorsController.setCollaboratorInfo(ctx.req, ctx.res)
          })
        })
      })
    })

    describe('when setting privilege level to readOnly', function () {
      beforeEach(function (ctx) {
        ctx.req.body = { privilegeLevel: 'readOnly' }
      })

      describe('when owner cannot add edit collaborators', function () {
        beforeEach(function (ctx) {
          ctx.LimitationsManager.promises.canAddXEditCollaborators.resolves(
            false
          )
        })

        it('should always allow setting a collaborator to viewer even if user cant add edit collaborators', async function (ctx) {
          await new Promise(resolve => {
            ctx.res.sendStatus = status => {
              expect(status).to.equal(204)
              expect(ctx.LimitationsManager.promises.canAddXEditCollaborators)
                .to.not.have.been.called
              expect(
                ctx.CollaboratorsHandler.promises.setCollaboratorPrivilegeLevel
              ).to.have.been.calledWith(
                ctx.projectId.toString(),
                ctx.user._id.toString(),
                'readOnly'
              )
              resolve()
            }
            ctx.CollaboratorsController.setCollaboratorInfo(ctx.req, ctx.res)
          })
        })
      })
    })
  })

  describe('transferOwnership', function () {
    beforeEach(function (ctx) {
      ctx.req.params = { Project_id: ctx.projectId.toString() }
      ctx.req.body = { user_id: ctx.user._id.toString() }
    })

    it('returns 204 on success', async function (ctx) {
      ctx.res.sendStatus = vi.fn()

      await ctx.CollaboratorsController.transferOwnership(ctx.req, ctx.res)
      expect(ctx.res.sendStatus).toHaveBeenCalledWith(204)
    })

    it('returns 404 if the project does not exist', async function (ctx) {
      await new Promise(resolve => {
        ctx.HttpErrorHandler.notFound = sinon.spy((req, res, message) => {
          expect(req).to.equal(ctx.req)
          expect(res).to.equal(ctx.res)
          expect(message).to.match(/project not found/)
          resolve()
        })
        ctx.OwnershipTransferHandler.promises.transferOwnership.rejects(
          new Errors.ProjectNotFoundError()
        )
        ctx.CollaboratorsController.transferOwnership(ctx.req, ctx.res)
      })
    })

    it('returns 404 if the user does not exist', async function (ctx) {
      await new Promise(resolve => {
        ctx.HttpErrorHandler.notFound = sinon.spy((req, res, message) => {
          expect(req).to.equal(ctx.req)
          expect(res).to.equal(ctx.res)
          expect(message).to.match(/user not found/)
          resolve()
        })
        ctx.OwnershipTransferHandler.promises.transferOwnership.rejects(
          new Errors.UserNotFoundError()
        )
        ctx.CollaboratorsController.transferOwnership(ctx.req, ctx.res)
      })
    })

    it('invokes HTTP forbidden error handler if the user is not a collaborator', async function (ctx) {
      ctx.OwnershipTransferHandler.promises.transferOwnership.rejects(
        new Errors.UserNotCollaboratorError()
      )
      await new Promise(resolve => {
        ctx.HttpErrorHandler.forbidden = sinon.spy(() => resolve())
        ctx.CollaboratorsController.transferOwnership(ctx.req, ctx.res)
      })
    })

    it('rejects an unrecognized field in the body instead of falling back', async function (ctx) {
      ctx.req.body = {
        user_id: ctx.user._id.toString(),
        notARealField: 'nope',
      }
      await ctx.CollaboratorsController.transferOwnership(
        ctx.req,
        ctx.res
      ).should.be.rejectedWith(InvalidRequestError)
      expect(ctx.OwnershipTransferHandler.promises.transferOwnership).to.not
        .have.been.called
    })
  })

  describe('requestAccess', function () {
    beforeEach(function (ctx) {
      ctx.ownerId = new ObjectId()
      ctx.projectAccess.accessRequestRecipientIds.returns([
        ctx.ownerId.toString(),
      ])
      ctx.req.params = { Project_id: ctx.projectId.toString() }
      ctx.req.body = { privilegeLevel: 'readAndWrite' }
      ctx.ProjectGetter.promises.getProject.resolves({
        _id: ctx.projectId,
        name: 'My Project',
        owner_ref: ctx.ownerId,
      })
      ctx.UserGetter.promises.getUsers.resolves([
        {
          _id: ctx.ownerId,
          email: 'owner@example.com',
          first_name: 'O',
          last_name: 'wner',
        },
        {
          _id: ctx.user._id,
          email: 'req@example.com',
          first_name: 'Re',
          last_name: 'Quester',
        },
      ])
    })

    it('rejects callers who are editors or owners', async function (ctx) {
      ctx.AuthorizationManager.promises.getPrivilegeLevelForProject.resolves(
        'readAndWrite'
      )
      await new Promise(resolve => {
        ctx.HttpErrorHandler.forbidden = sinon.spy(() => resolve())
        ctx.CollaboratorsController.requestAccess(ctx.req, ctx.res)
      })
      expect(ctx.CollaboratorsHandler.promises.requestAccess).to.not.have.been
        .called
    })

    it('lets a reviewer request editor access', async function (ctx) {
      ctx.AuthorizationManager.promises.getPrivilegeLevelForProject.resolves(
        'review'
      )
      ctx.req.body = { privilegeLevel: 'readAndWrite' }
      await new Promise(resolve => {
        ctx.res.sendStatus = sinon.spy(() => resolve())
        ctx.CollaboratorsController.requestAccess(ctx.req, ctx.res)
      })
      expect(
        ctx.CollaboratorsHandler.promises.requestAccess
      ).to.have.been.calledWith(
        ctx.projectId.toString(),
        ctx.user._id,
        'readAndWrite'
      )
    })

    it('rejects a reviewer asking for the reviewer level they already hold', async function (ctx) {
      ctx.AuthorizationManager.promises.getPrivilegeLevelForProject.resolves(
        'review'
      )
      ctx.req.body = { privilegeLevel: 'review' }
      await new Promise(resolve => {
        ctx.HttpErrorHandler.forbidden = sinon.spy(() => resolve())
        ctx.CollaboratorsController.requestAccess(ctx.req, ctx.res)
      })
      expect(ctx.CollaboratorsHandler.promises.requestAccess).to.not.have.been
        .called
    })

    it('lets a viewer request reviewer access where the file tree is in mongo', async function (ctx) {
      ctx.req.body = { privilegeLevel: 'review' }
      await new Promise(resolve => {
        ctx.res.sendStatus = sinon.spy(() => resolve())
        ctx.CollaboratorsController.requestAccess(ctx.req, ctx.res)
      })
      expect(
        ctx.CollaboratorsHandler.promises.requestAccess
      ).to.have.been.calledWith(
        ctx.projectId.toString(),
        ctx.user._id,
        'review'
      )
    })

    it('rejects a viewer requesting reviewer access where the file tree is in history', async function (ctx) {
      ctx.projectAccess.fileTreeIsInHistory.returns(true)
      ctx.req.body = { privilegeLevel: 'review' }
      await new Promise(resolve => {
        ctx.HttpErrorHandler.forbidden = sinon.spy(() => resolve())
        ctx.CollaboratorsController.requestAccess(ctx.req, ctx.res)
      })
      expect(ctx.CollaboratorsHandler.promises.requestAccess).to.not.have.been
        .called
    })

    it('lets a viewer request editor access where the file tree is in history', async function (ctx) {
      ctx.projectAccess.fileTreeIsInHistory.returns(true)
      await new Promise(resolve => {
        ctx.res.sendStatus = sinon.spy(() => resolve())
        ctx.CollaboratorsController.requestAccess(ctx.req, ctx.res)
      })
      expect(
        ctx.CollaboratorsHandler.promises.requestAccess
      ).to.have.been.calledWith(
        ctx.projectId.toString(),
        ctx.user._id,
        'readAndWrite'
      )
    })

    it('emits + emails + records analytics on a fresh request', async function (ctx) {
      ctx.CollaboratorsHandler.promises.requestAccess.resolves({
        isNew: true,
      })
      await new Promise(resolve => {
        ctx.res.sendStatus = sinon.spy(() => resolve())
        ctx.CollaboratorsController.requestAccess(ctx.req, ctx.res)
      })
      ctx.res.sendStatus.calledWith(204).should.equal(true)
      expect(ctx.EditorRealTimeController.emitToRoom).to.have.been.calledWith(
        ctx.projectId.toString(),
        'project:membership:changed',
        { accessRequests: true }
      )
      expect(
        ctx.AnalyticsManager.recordEventForUserInBackground
      ).to.have.been.calledWith(ctx.user._id, 'project-access-requested', {
        projectId: ctx.projectId.toString(),
        currentPrivilegeLevel: 'readOnly',
        privilegeLevel: 'readAndWrite',
      })
      // notify is async + swallowed via .catch; let microtasks drain
      await new Promise(r => setImmediate(r))
      expect(ctx.EmailHandler.promises.sendEmail).to.have.been.calledWith(
        'accessRequest',
        sinon.match({ to: 'owner@example.com', privilegeLevel: 'readAndWrite' })
      )
    })

    it('emails every managing editor', async function (ctx) {
      const managingEditorId = new ObjectId()
      ctx.projectAccess.accessRequestRecipientIds.returns([
        ctx.ownerId.toString(),
        managingEditorId.toString(),
      ])
      ctx.UserGetter.promises.getUsers.resolves([
        { _id: ctx.ownerId, email: 'owner@example.com' },
        { _id: managingEditorId, email: 'me@example.com' },
        { _id: ctx.user._id, email: 'req@example.com' },
      ])
      ctx.CollaboratorsHandler.promises.requestAccess.resolves({
        isNew: true,
      })
      await new Promise(resolve => {
        ctx.res.sendStatus = sinon.spy(() => resolve())
        ctx.CollaboratorsController.requestAccess(ctx.req, ctx.res)
      })
      await new Promise(r => setImmediate(r))
      const recipients = ctx.EmailHandler.promises.sendEmail
        .getCalls()
        .map(call => call.args[1].to)
      expect(recipients).to.have.members([
        'owner@example.com',
        'me@example.com',
      ])
    })

    it('does not email an owner who is not a recipient', async function (ctx) {
      const managingEditorId = new ObjectId()
      ctx.projectAccess.accessRequestRecipientIds.returns([
        managingEditorId.toString(),
      ])
      ctx.UserGetter.promises.getUsers.resolves([
        { _id: ctx.ownerId, email: 'owner@example.com' },
        { _id: managingEditorId, email: 'me@example.com' },
        { _id: ctx.user._id, email: 'req@example.com' },
      ])
      ctx.CollaboratorsHandler.promises.requestAccess.resolves({
        isNew: true,
      })
      await new Promise(resolve => {
        ctx.res.sendStatus = sinon.spy(() => resolve())
        ctx.CollaboratorsController.requestAccess(ctx.req, ctx.res)
      })
      await new Promise(r => setImmediate(r))
      const recipients = ctx.EmailHandler.promises.sendEmail
        .getCalls()
        .map(call => call.args[1].to)
      expect(recipients).to.deep.equal(['me@example.com'])
    })

    it('records the workspace on a request for a workspace project', async function (ctx) {
      const workspaceId = new ObjectId().toString()
      ctx.CollaboratorsHandler.promises.requestAccess.resolves({
        isNew: true,
        workspaceId,
      })
      await new Promise(resolve => {
        ctx.res.sendStatus = sinon.spy(() => resolve())
        ctx.CollaboratorsController.requestAccess(ctx.req, ctx.res)
      })
      expect(
        ctx.AnalyticsManager.recordEventForUserInBackground
      ).to.have.been.calledWith(ctx.user._id, 'project-access-requested', {
        projectId: ctx.projectId.toString(),
        currentPrivilegeLevel: 'readOnly',
        privilegeLevel: 'readAndWrite',
        workspaceId,
      })
    })

    it('skips email + analytics when isNew is false', async function (ctx) {
      ctx.CollaboratorsHandler.promises.requestAccess.resolves({
        isNew: false,
      })
      await new Promise(resolve => {
        ctx.res.sendStatus = sinon.spy(() => resolve())
        ctx.CollaboratorsController.requestAccess(ctx.req, ctx.res)
      })
      expect(ctx.EmailHandler.promises.sendEmail).to.not.have.been.called
      expect(ctx.AnalyticsManager.recordEventForUserInBackground).to.not.have
        .been.called
    })
  })

  describe('requestAccess with a malformed project id', function () {
    it('rejects the request instead of recording it', async function (ctx) {
      ctx.req.params = { Project_id: 'not-an-object-id' }
      ctx.req.body = { privilegeLevel: 'readAndWrite' }
      await ctx.CollaboratorsController.requestAccess(
        ctx.req,
        ctx.res
      ).should.be.rejectedWith(InvalidParamsError)
      expect(ctx.CollaboratorsHandler.promises.requestAccess).to.not.have.been
        .called
    })
  })

  describe('declineAccessRequest', function () {
    beforeEach(function (ctx) {
      ctx.requesterId = new ObjectId()
      ctx.req.params = {
        Project_id: ctx.projectId.toString(),
        user_id: ctx.requesterId.toString(),
      }
      ctx.req.body = {}
      ctx.CollaboratorsHandler.promises.removeAccessRequests.resolves([
        { userId: ctx.requesterId, privilegeLevel: 'review' },
      ])
      ctx.ProjectGetter.promises.getProject.resolves({
        _id: ctx.projectId,
        name: 'My Project',
      })
      ctx.UserGetter.promises.getUser.resolves({
        email: 'req@example.com',
      })
    })

    it('pulls the entry, emits, and skips email when notify is absent', async function (ctx) {
      await new Promise(resolve => {
        ctx.res.sendStatus = sinon.spy(() => resolve())
        ctx.CollaboratorsController.declineAccessRequest(ctx.req, ctx.res)
      })
      expect(
        ctx.CollaboratorsHandler.promises.removeAccessRequests
      ).to.have.been.calledWith(ctx.projectId.toString(), [
        ctx.requesterId.toString(),
      ])
      expect(ctx.EditorRealTimeController.emitToRoom).to.have.been.calledWith(
        ctx.projectId.toString(),
        'project:membership:changed',
        { accessRequests: true }
      )
      expect(ctx.EmailHandler.promises.sendEmail).to.not.have.been.called
    })

    it('records a deny analytics event regardless of notify', async function (ctx) {
      await new Promise(resolve => {
        ctx.res.sendStatus = sinon.spy(() => resolve())
        ctx.CollaboratorsController.declineAccessRequest(ctx.req, ctx.res)
      })
      expect(
        ctx.AnalyticsManager.recordEventForUserInBackground
      ).to.have.been.calledWith(
        ctx.user._id,
        'project-access-request-actioned',
        {
          projectId: ctx.projectId.toString(),
          privilegeLevel: 'review',
          decision: 'deny',
          source: 'share-modal',
        }
      )
    })

    it('responds "already handled" when there was no request to decline', async function (ctx) {
      ctx.req.body = { notify: true }
      ctx.CollaboratorsHandler.promises.removeAccessRequests.resolves(null)
      await new Promise(resolve => {
        ctx.HttpErrorHandler.conflict = sinon.spy(() => resolve())
        ctx.CollaboratorsController.declineAccessRequest(ctx.req, ctx.res)
      })
      expect(ctx.HttpErrorHandler.conflict).to.have.been.calledWith(
        ctx.req,
        ctx.res,
        sinon.match.string,
        {
          errorReason: 'access_request_already_handled',
          userIds: [ctx.requesterId.toString()],
        }
      )
      expect(ctx.AnalyticsManager.recordEventForUserInBackground).to.not.have
        .been.called
      expect(ctx.EditorRealTimeController.emitToRoom).to.not.have.been.called
      expect(ctx.EmailHandler.promises.sendEmail).to.not.have.been.called
    })

    it('sends the declined email when notify=true and something was removed', async function (ctx) {
      ctx.req.body = { notify: true }
      await new Promise(resolve => {
        ctx.res.sendStatus = sinon.spy(() => resolve())
        ctx.CollaboratorsController.declineAccessRequest(ctx.req, ctx.res)
      })
      await new Promise(r => setImmediate(r))
      expect(ctx.EmailHandler.promises.sendEmail).to.have.been.calledWith(
        'accessRequestDeclined',
        sinon.match({ to: 'req@example.com' })
      )
    })
  })

  describe('declineAccessRequest with a malformed project id', function () {
    it('rejects the request instead of declining it', async function (ctx) {
      ctx.req.params = {
        Project_id: 'not-an-object-id',
        user_id: new ObjectId().toString(),
      }
      await ctx.CollaboratorsController.declineAccessRequest(
        ctx.req,
        ctx.res
      ).should.be.rejectedWith(InvalidParamsError)
      expect(ctx.CollaboratorsHandler.promises.removeAccessRequests).to.not.have
        .been.called
    })
  })

  describe('grantAccessRequest', function () {
    beforeEach(function (ctx) {
      ctx.requesterId = new ObjectId()
      ctx.req.params = {
        Project_id: ctx.projectId.toString(),
        user_id: ctx.requesterId.toString(),
      }
      ctx.req.body = { privilegeLevel: 'readAndWrite', notify: true }
      ctx.projectAccess.getAccessRequestForUser = sinon.stub().returns({
        privilegeLevel: 'readAndWrite',
        requestedAt: new Date(),
      })
      ctx.ProjectGetter.promises.getProject.resolves({
        _id: ctx.projectId,
        name: 'My Project',
      })
      ctx.UserGetter.promises.getUser.resolves({
        email: 'req@example.com',
      })
    })

    it('refuses to let someone approve their own request', async function (ctx) {
      ctx.req.params.user_id = ctx.user._id.toString()

      await new Promise(resolve => {
        ctx.HttpErrorHandler.forbidden = sinon.spy(() => resolve())
        ctx.CollaboratorsController.grantAccessRequest(ctx.req, ctx.res)
      })

      expect(ctx.CollaboratorsHandler.promises.setCollaboratorPrivilegeLevel).to
        .not.have.been.called
    })

    it('refuses to let someone approve their own request with their id in uppercase', async function (ctx) {
      ctx.req.params.user_id = ctx.user._id.toString().toUpperCase()

      await new Promise(resolve => {
        ctx.HttpErrorHandler.forbidden = sinon.spy(() => resolve())
        ctx.CollaboratorsController.grantAccessRequest(ctx.req, ctx.res)
      })

      expect(ctx.CollaboratorsHandler.promises.setCollaboratorPrivilegeLevel).to
        .not.have.been.called
    })

    it('refuses to grant when it would exceed the collaborator limit', async function (ctx) {
      ctx.LimitationsManager.promises.getEditCollaboratorSlotsLeft.resolves(0)
      await new Promise(resolve => {
        ctx.HttpErrorHandler.forbidden = sinon.spy(() => resolve())
        ctx.CollaboratorsController.grantAccessRequest(ctx.req, ctx.res)
      })
      expect(ctx.HttpErrorHandler.forbidden).to.have.been.calledWith(
        ctx.req,
        ctx.res,
        sinon.match.string,
        { errorReason: 'edit_collaborator_limit_reached', slotsLeft: 0 }
      )
      expect(ctx.CollaboratorsHandler.promises.grantAccessRequests).to.not.have
        .been.called
      expect(ctx.AnalyticsManager.recordEventForUserInBackground).to.not.have
        .been.called
    })

    it('skips the limit check when the requester already holds the target level', async function (ctx) {
      // idempotent re-grant: already at the requested level, so granting must
      // not be blocked even when the project is at its collaborator limit
      ctx.projectAccess.namedPrivilegeLevelForUser = sinon
        .stub()
        .returns('readAndWrite')
      ctx.LimitationsManager.promises.getEditCollaboratorSlotsLeft.resolves(0)
      await new Promise(resolve => {
        ctx.res.sendStatus = sinon.spy(() => resolve())
        ctx.CollaboratorsController.grantAccessRequest(ctx.req, ctx.res)
      })
      expect(ctx.LimitationsManager.promises.getEditCollaboratorSlotsLeft).to
        .not.have.been.called
      expect(
        ctx.CollaboratorsHandler.promises.grantAccessRequests
      ).to.have.been.calledWith(ctx.projectId.toString(), [
        sinon.match({
          userId: ctx.requesterId.toString(),
          privilegeLevel: 'readAndWrite',
        }),
      ])
    })

    it('promotes through the batch grant and notifies', async function (ctx) {
      await new Promise(resolve => {
        ctx.res.sendStatus = sinon.spy(() => resolve())
        ctx.CollaboratorsController.grantAccessRequest(ctx.req, ctx.res)
      })
      expect(
        ctx.CollaboratorsHandler.promises.grantAccessRequests
      ).to.have.been.calledWith(ctx.projectId.toString(), [
        sinon.match({
          userId: ctx.requesterId.toString(),
          privilegeLevel: 'readAndWrite',
        }),
      ])
      expect(ctx.EditorRealTimeController.emitToRoom).to.have.been.calledWith(
        ctx.projectId.toString(),
        'project:membership:changed',
        { members: true, invites: true, accessRequests: true }
      )
      await new Promise(r => setImmediate(r))
      expect(ctx.EmailHandler.promises.sendEmail).to.have.been.calledWith(
        'accessRequestGranted',
        sinon.match({ to: 'req@example.com', privilegeLevel: 'readAndWrite' })
      )
    })

    it('clears any pending invite for the granted user', async function (ctx) {
      await new Promise(resolve => {
        ctx.res.sendStatus = sinon.spy(() => resolve())
        ctx.CollaboratorsController.grantAccessRequest(ctx.req, ctx.res)
      })
      expect(
        ctx.UserGetter.promises.getUserConfirmedEmails
      ).to.have.been.calledWith(ctx.requesterId.toString())
      expect(
        ctx.CollaboratorsInviteHandler.promises.revokeInviteForUser
      ).to.have.been.calledWith(ctx.projectId.toString(), [
        { email: 'req@example.com' },
      ])
    })

    it('fires the enforceCollaboratorLimit hook after granting', async function (ctx) {
      await new Promise(resolve => {
        ctx.res.sendStatus = sinon.spy(() => resolve())
        ctx.CollaboratorsController.grantAccessRequest(ctx.req, ctx.res)
      })
      expect(ctx.Modules.promises.hooks.fire).to.have.been.calledWith(
        'enforceCollaboratorLimit',
        ctx.projectId.toString()
      )
    })

    it('records an accept analytics event with the granted level', async function (ctx) {
      await new Promise(resolve => {
        ctx.res.sendStatus = sinon.spy(() => resolve())
        ctx.CollaboratorsController.grantAccessRequest(ctx.req, ctx.res)
      })
      expect(
        ctx.AnalyticsManager.recordEventForUserInBackground
      ).to.have.been.calledWith(
        ctx.user._id,
        'project-access-request-actioned',
        {
          projectId: ctx.projectId.toString(),
          privilegeLevel: 'readAndWrite',
          decision: 'accept',
          source: 'share-modal',
        }
      )
    })

    it('records where the request was actioned from', async function (ctx) {
      ctx.req.body = {
        privilegeLevel: 'readAndWrite',
        notify: true,
        source: 'project-list',
      }
      await new Promise(resolve => {
        ctx.res.sendStatus = sinon.spy(() => resolve())
        ctx.CollaboratorsController.grantAccessRequest(ctx.req, ctx.res)
      })
      expect(
        ctx.AnalyticsManager.recordEventForUserInBackground
      ).to.have.been.calledWith(
        ctx.user._id,
        'project-access-request-actioned',
        sinon.match({ decision: 'accept', source: 'project-list' })
      )
    })

    it('grants the level chosen, even below the one asked for', async function (ctx) {
      ctx.req.body = { privilegeLevel: 'review', notify: true }
      await new Promise(resolve => {
        ctx.res.sendStatus = sinon.spy(() => resolve())
        ctx.CollaboratorsController.grantAccessRequest(ctx.req, ctx.res)
      })
      // the request is checked and removed in the same write
      expect(
        ctx.CollaboratorsHandler.promises.grantAccessRequests
      ).to.have.been.calledWith(ctx.projectId.toString(), [
        sinon.match({
          userId: ctx.requesterId.toString(),
          privilegeLevel: 'review',
        }),
      ])
      expect(ctx.CollaboratorsHandler.promises.removeAccessRequests).to.not.have
        .been.called
    })

    it('grants view only in answer to an edit request', async function (ctx) {
      ctx.req.body = { privilegeLevel: 'readOnly', notify: true }
      await new Promise(resolve => {
        ctx.res.sendStatus = sinon.spy(() => resolve())
        ctx.CollaboratorsController.grantAccessRequest(ctx.req, ctx.res)
      })
      expect(ctx.res.sendStatus).to.have.been.calledWith(204)
      expect(
        ctx.CollaboratorsHandler.promises.grantAccessRequests
      ).to.have.been.calledWith(ctx.projectId.toString(), [
        sinon.match({
          userId: ctx.requesterId.toString(),
          privilegeLevel: 'readOnly',
        }),
      ])
    })

    it('grants view only at the collaborator limit', async function (ctx) {
      ctx.LimitationsManager.promises.getEditCollaboratorSlotsLeft.resolves(0)
      ctx.req.body = { privilegeLevel: 'readOnly', notify: true }
      await new Promise(resolve => {
        ctx.res.sendStatus = sinon.spy(() => resolve())
        ctx.CollaboratorsController.grantAccessRequest(ctx.req, ctx.res)
      })
      expect(ctx.res.sendStatus).to.have.been.calledWith(204)
    })

    it('responds "already handled" without granting when there is no pending request', async function (ctx) {
      ctx.projectAccess.getAccessRequestForUser = sinon.stub().returns(null)
      await new Promise(resolve => {
        ctx.HttpErrorHandler.conflict = sinon.spy(() => resolve())
        ctx.CollaboratorsController.grantAccessRequest(ctx.req, ctx.res)
      })
      expect(ctx.HttpErrorHandler.conflict).to.have.been.calledWith(
        ctx.req,
        ctx.res,
        sinon.match.string,
        {
          errorReason: 'access_request_already_handled',
          userIds: [ctx.requesterId.toString()],
        }
      )
      expect(ctx.CollaboratorsHandler.promises.grantAccessRequests).to.not.have
        .been.called
      expect(ctx.LimitationsManager.promises.getEditCollaboratorSlotsLeft).to
        .not.have.been.called
      expect(ctx.AnalyticsManager.recordEventForUserInBackground).to.not.have
        .been.called
      expect(ctx.EmailHandler.promises.sendEmail).to.not.have.been.called
    })

    it('responds "already handled" when the request is removed before the grant is written', async function (ctx) {
      ctx.CollaboratorsHandler.promises.grantAccessRequests.resolves(false)
      ctx.projectAccess.getAccessRequestForUser.onSecondCall().returns(null)
      await new Promise(resolve => {
        ctx.HttpErrorHandler.conflict = sinon.spy(() => resolve())
        ctx.CollaboratorsController.grantAccessRequest(ctx.req, ctx.res)
      })
      expect(ctx.HttpErrorHandler.conflict).to.have.been.calledWith(
        ctx.req,
        ctx.res,
        sinon.match.string,
        {
          errorReason: 'access_request_already_handled',
          userIds: [ctx.requesterId.toString()],
        }
      )
      expect(ctx.Modules.promises.hooks.fire).to.not.have.been.calledWith(
        'enforceCollaboratorLimit'
      )
      expect(ctx.AnalyticsManager.recordEventForUserInBackground).to.not.have
        .been.called
      expect(ctx.EmailHandler.promises.sendEmail).to.not.have.been.called
    })

    it('still records the accept event when notify=false', async function (ctx) {
      ctx.req.body = { privilegeLevel: 'review', notify: false }
      await new Promise(resolve => {
        ctx.res.sendStatus = sinon.spy(() => resolve())
        ctx.CollaboratorsController.grantAccessRequest(ctx.req, ctx.res)
      })
      expect(ctx.EmailHandler.promises.sendEmail).to.not.have.been.called
      expect(
        ctx.AnalyticsManager.recordEventForUserInBackground
      ).to.have.been.calledWith(
        ctx.user._id,
        'project-access-request-actioned',
        {
          projectId: ctx.projectId.toString(),
          privilegeLevel: 'review',
          decision: 'accept',
          source: 'share-modal',
        }
      )
    })
  })

  describe('grantAccessRequests', function () {
    beforeEach(function (ctx) {
      ctx.requesterIds = [new ObjectId().toString(), new ObjectId().toString()]
      ctx.req.params = { Project_id: ctx.projectId.toString() }
      ctx.req.body = {
        requests: ctx.requesterIds.map(userId => ({
          userId,
          privilegeLevel: 'readAndWrite',
        })),
        notify: true,
      }
      ctx.projectAccess.getAccessRequestForUser = sinon.stub().returns({
        privilegeLevel: 'readAndWrite',
        requestedAt: new Date(),
      })
      ctx.ProjectGetter.promises.getProject.resolves({
        _id: ctx.projectId,
        name: 'My Project',
        collaberator_refs: [new ObjectId()],
        reviewer_refs: [],
      })
      ctx.grant = () =>
        new Promise(resolve => {
          ctx.res.sendStatus = sinon.spy(() => resolve())
          ctx.HttpErrorHandler.conflict = sinon.spy(() => resolve())
          ctx.HttpErrorHandler.forbidden = sinon.spy(() => resolve())
          ctx.CollaboratorsController.grantAccessRequests(ctx.req, ctx.res)
        })
    })

    it('grants the batch in one write and signals the change once', async function (ctx) {
      await ctx.grant()

      expect(ctx.res.sendStatus).to.have.been.calledWith(204)
      expect(
        ctx.CollaboratorsHandler.promises.grantAccessRequests
      ).to.have.been.calledOnceWith(
        ctx.projectId.toString(),
        ctx.requesterIds.map(userId =>
          sinon.match({ userId, privilegeLevel: 'readAndWrite' })
        )
      )
      expect(
        ctx.EditorRealTimeController.emitToRoom.withArgs(
          ctx.projectId.toString(),
          'project:membership:changed'
        )
      ).to.have.been.calledOnce
      expect(
        ctx.EditorRealTimeController.emitToRoom.withArgs(
          ctx.projectId.toString(),
          'project:collaboratorAccessLevel:changed'
        )
      ).to.have.been.calledTwice
      expect(ctx.Modules.promises.hooks.fire).to.have.been.calledOnceWith(
        'enforceCollaboratorLimit',
        ctx.projectId.toString()
      )
      expect(ctx.AnalyticsManager.recordEventForUserInBackground).to.have.been
        .calledTwice
    })

    it('grants the level the owner saw, not one the requester raised it to', async function (ctx) {
      ctx.req.body.requests = ctx.requesterIds.map(userId => ({
        userId,
        privilegeLevel: 'review',
      }))

      await ctx.grant()

      expect(ctx.res.sendStatus).to.have.been.calledWith(204)
      expect(
        ctx.CollaboratorsHandler.promises.grantAccessRequests
      ).to.have.been.calledOnceWith(
        ctx.projectId.toString(),
        ctx.requesterIds.map(userId =>
          sinon.match({ userId, privilegeLevel: 'review' })
        )
      )
    })

    it('lists the requests already handled and grants none', async function (ctx) {
      ctx.projectAccess.getAccessRequestForUser
        .withArgs(ctx.requesterIds[1])
        .returns(null)

      await ctx.grant()

      expect(ctx.HttpErrorHandler.conflict).to.have.been.calledWith(
        ctx.req,
        ctx.res,
        sinon.match.string,
        {
          errorReason: 'access_request_already_handled',
          userIds: [ctx.requesterIds[1]],
        }
      )
      expect(ctx.CollaboratorsHandler.promises.grantAccessRequests).to.not.have
        .been.called
    })

    it('says how many slots are left and grants none when the batch does not fit', async function (ctx) {
      ctx.LimitationsManager.promises.getEditCollaboratorSlotsLeft.resolves(1)

      await ctx.grant()

      expect(ctx.HttpErrorHandler.forbidden).to.have.been.calledWith(
        ctx.req,
        ctx.res,
        sinon.match.string,
        { errorReason: 'edit_collaborator_limit_reached', slotsLeft: 1 }
      )
      expect(ctx.CollaboratorsHandler.promises.grantAccessRequests).to.not.have
        .been.called
    })

    it('needs no slot for a reviewer asking for edit access', async function (ctx) {
      ctx.projectAccess.namedPrivilegeLevelForUser = sinon
        .stub()
        .returns('review')
      ctx.LimitationsManager.promises.getEditCollaboratorSlotsLeft.resolves(0)

      await ctx.grant()

      expect(ctx.res.sendStatus).to.have.been.calledWith(204)
      expect(
        ctx.CollaboratorsHandler.promises.grantAccessRequests
      ).to.have.been.calledWith(ctx.projectId.toString(), sinon.match.array)
    })

    it('lists a request handled between the checks and the write', async function (ctx) {
      ctx.CollaboratorsHandler.promises.grantAccessRequests.resolves(false)
      const latestAccess = {
        ...ctx.projectAccess,
        getAccessRequestForUser: sinon.stub().returns({
          privilegeLevel: 'readAndWrite',
        }),
      }
      latestAccess.getAccessRequestForUser
        .withArgs(ctx.requesterIds[1])
        .returns(null)
      ctx.CollaboratorsGetter.promises.getProjectAccess
        .onSecondCall()
        .resolves(latestAccess)

      await ctx.grant()

      expect(ctx.HttpErrorHandler.conflict).to.have.been.calledWith(
        ctx.req,
        ctx.res,
        sinon.match.string,
        {
          errorReason: 'access_request_already_handled',
          userIds: [ctx.requesterIds[1]],
        }
      )
      expect(ctx.EditorRealTimeController.emitToRoom).to.not.have.been.called
    })

    it('still succeeds when a step after the write fails', async function (ctx) {
      ctx.Modules.promises.hooks.fire.rejects(new Error('enforcement failed'))

      await ctx.grant()

      expect(ctx.res.sendStatus).to.have.been.calledWith(204)
    })
  })

  describe('declineAccessRequests', function () {
    beforeEach(function (ctx) {
      ctx.requesterIds = [new ObjectId(), new ObjectId()]
      ctx.req.params = { Project_id: ctx.projectId.toString() }
      ctx.req.body = { userIds: ctx.requesterIds.map(id => id.toString()) }
      ctx.decline = () =>
        new Promise(resolve => {
          ctx.res.sendStatus = sinon.spy(() => resolve())
          ctx.HttpErrorHandler.conflict = sinon.spy(() => resolve())
          ctx.CollaboratorsController.declineAccessRequests(ctx.req, ctx.res)
        })
    })

    it('declines the batch and signals the change once', async function (ctx) {
      ctx.CollaboratorsHandler.promises.removeAccessRequests.resolves(
        ctx.requesterIds.map(userId => ({
          userId,
          privilegeLevel: 'readAndWrite',
        }))
      )

      await ctx.decline()

      expect(ctx.res.sendStatus).to.have.been.calledWith(204)
      expect(
        ctx.EditorRealTimeController.emitToRoom
      ).to.have.been.calledOnceWith(
        ctx.projectId.toString(),
        'project:membership:changed',
        { accessRequests: true }
      )
      expect(ctx.AnalyticsManager.recordEventForUserInBackground).to.have.been
        .calledTwice
    })

    it('lists the requests already handled when nothing could be declined', async function (ctx) {
      ctx.CollaboratorsHandler.promises.removeAccessRequests.resolves(null)
      ctx.projectAccess.getAccessRequestForUser = sinon.stub().returns(null)
      ctx.projectAccess.getAccessRequestForUser
        .withArgs(ctx.requesterIds[0].toString())
        .returns({ privilegeLevel: 'readAndWrite' })

      await ctx.decline()

      expect(ctx.HttpErrorHandler.conflict).to.have.been.calledWith(
        ctx.req,
        ctx.res,
        sinon.match.string,
        {
          errorReason: 'access_request_already_handled',
          userIds: [ctx.requesterIds[1].toString()],
        }
      )
      expect(ctx.EditorRealTimeController.emitToRoom).to.not.have.been.called
    })
  })

  describe('grantAccessRequest with a malformed project id', function () {
    it('rejects the request instead of granting it', async function (ctx) {
      ctx.req.params = {
        Project_id: 'not-an-object-id',
        user_id: new ObjectId().toString(),
      }
      ctx.req.body = { privilegeLevel: 'readAndWrite' }
      await ctx.CollaboratorsController.grantAccessRequest(
        ctx.req,
        ctx.res
      ).should.be.rejectedWith(InvalidParamsError)
      expect(ctx.CollaboratorsHandler.promises.grantAccessRequests).to.not.have
        .been.called
    })
  })

  describe('getShareTokens', function () {
    beforeEach(function (ctx) {
      ctx.req.params = { Project_id: ctx.projectId.toString() }
    })

    it('rejects a malformed project id before checking anything else', async function (ctx) {
      ctx.req.params = { Project_id: 'not-an-object-id' }
      await ctx.CollaboratorsController.getShareTokens(
        ctx.req,
        ctx.res
      ).should.be.rejectedWith(InvalidParamsError)
      expect(ctx.CollaboratorsGetter.promises.getPublicShareTokens).to.not.have
        .been.called
    })

    it('returns 403 when link sharing is disabled', async function (ctx) {
      ctx.Features.hasFeature.withArgs('link-sharing').returns(false)
      await new Promise(resolve => {
        ctx.res.sendStatus = sinon.spy(() => resolve())
        ctx.CollaboratorsController.getShareTokens(ctx.req, ctx.res)
      })
      expect(ctx.res.sendStatus).to.have.been.calledWith(403)
      expect(ctx.CollaboratorsGetter.promises.getPublicShareTokens).to.not.have
        .been.called
    })

    it('returns 403 when the logged in user has no share tokens', async function (ctx) {
      ctx.CollaboratorsGetter.promises.getPublicShareTokens.resolves(null)
      await new Promise(resolve => {
        ctx.res.sendStatus = sinon.spy(() => resolve())
        ctx.CollaboratorsController.getShareTokens(ctx.req, ctx.res)
      })
      expect(ctx.res.sendStatus).to.have.been.calledWith(403)
    })

    it('returns the hashed tokens for a logged in user', async function (ctx) {
      ctx.CollaboratorsGetter.promises.getPublicShareTokens.resolves({
        readOnly: 'ro-token',
        readAndWrite: 'rw-token',
      })
      await new Promise(resolve => {
        ctx.res.json = sinon.spy(() => resolve())
        ctx.CollaboratorsController.getShareTokens(ctx.req, ctx.res)
      })
      expect(
        ctx.CollaboratorsGetter.promises.getPublicShareTokens
      ).to.have.been.calledWith(
        new ObjectId(ctx.user._id.toString()),
        new ObjectId(ctx.projectId.toString())
      )
      expect(ctx.res.json).to.have.been.calledWith({
        readOnly: 'ro-token',
        readAndWrite: 'rw-token',
        readOnlyHashPrefix: 'hash-prefix',
        readAndWriteHashPrefix: 'hash-prefix',
      })
    })

    it('falls back to the session token for an anonymous request', async function (ctx) {
      ctx.SessionManager.getLoggedInUserId = sinon.stub().returns(null)
      ctx.TokenAccessHandler.getRequestToken = sinon
        .stub()
        .returns('anon-ro-token')
      await new Promise(resolve => {
        ctx.res.json = sinon.spy(() => resolve())
        ctx.CollaboratorsController.getShareTokens(ctx.req, ctx.res)
      })
      expect(ctx.CollaboratorsGetter.promises.getPublicShareTokens).to.not.have
        .been.called
      expect(ctx.TokenAccessHandler.getRequestToken).to.have.been.calledWith(
        ctx.req,
        ctx.projectId.toString()
      )
      expect(ctx.res.json).to.have.been.calledWith({
        readOnly: 'anon-ro-token',
        readOnlyHashPrefix: 'hash-prefix',
      })
    })
  })
  describe('with a project in a shared workspace', function () {
    beforeEach(function (ctx) {
      ctx.workspaceRef = new ObjectId()
      ctx.projectAccess.getWorkspaceRef.returns(ctx.workspaceRef)
      ctx.projectAccess.hasWorkspaceAccess.returns(true)
      ctx.projectAccess.isBelowWorkspacePrivilegeLevel.returns(true)
    })

    describe('removeUserFromProject', function () {
      beforeEach(function (ctx) {
        ctx.req.params = {
          Project_id: ctx.projectId.toString(),
          user_id: ctx.user._id.toString(),
        }
      })

      it('refuses to remove the owner', async function (ctx) {
        ctx.projectAccess.isOwner
          .withArgs(ctx.user._id.toString())
          .returns(true)

        await new Promise(resolve => {
          ctx.HttpErrorHandler.badRequest = sinon.spy(() => resolve())
          ctx.CollaboratorsController.removeUserFromProject(ctx.req, ctx.res)
        })

        expect(ctx.CollaboratorsHandler.promises.removeUserFromProject).to.not
          .have.been.called
      })

      it('refuses to remove a member only the workspace grants access to', async function (ctx) {
        ctx.projectAccess.isWorkspaceOnlyMember.returns(true)

        await new Promise(resolve => {
          ctx.HttpErrorHandler.badRequest = sinon.spy(() => resolve())
          ctx.CollaboratorsController.removeUserFromProject(ctx.req, ctx.res)
        })

        expect(ctx.HttpErrorHandler.badRequest).to.have.been.called
        expect(ctx.CollaboratorsHandler.promises.removeUserFromProject).to.not
          .have.been.called
      })

      describe('for an invited member the workspace also grants access to', function () {
        beforeEach(async function (ctx) {
          await new Promise(resolve => {
            ctx.res.sendStatus = sinon.spy(() => resolve())
            ctx.CollaboratorsController.removeUserFromProject(ctx.req, ctx.res)
          })
        })

        it('removes only their own grant', function (ctx) {
          expect(
            ctx.CollaboratorsHandler.promises.removeUserFromProject
          ).to.have.been.calledOnceWith(
            ctx.projectId.toString(),
            ctx.user._id.toString(),
            { keepWorkspaceAccess: true }
          )
        })

        it('keeps them on the project and in their tags', function (ctx) {
          expect(
            ctx.EditorRealTimeController.emitToRoom
          ).to.not.have.been.calledWith(
            ctx.projectId.toString(),
            'userRemovedFromProject'
          )
          expect(ctx.TagsHandler.promises.removeProjectFromAllTags).to.not.have
            .been.called
        })

        it('tells the member their access level changed', function (ctx) {
          expect(
            ctx.EditorRealTimeController.emitToRoom
          ).to.have.been.calledWith(
            ctx.projectId.toString(),
            'project:collaboratorAccessLevel:changed',
            { userId: ctx.user._id.toString() }
          )
          expect(
            ctx.EditorRealTimeController.emitToRoom
          ).to.have.been.calledWith(
            ctx.projectId.toString(),
            'project:membership:changed',
            { members: true }
          )
        })

        it('writes a project audit log', function (ctx) {
          expect(
            ctx.ProjectAuditLogHandler.addEntryInBackground
          ).to.have.been.calledWith(
            ctx.projectId.toString(),
            'remove-collaborator',
            ctx.user._id,
            ctx.req.ip,
            {
              userId: ctx.user._id.toString(),
              collaboratorEmail: 'user@example.com',
            }
          )
        })

        it('succeeds', function (ctx) {
          expect(ctx.res.sendStatus).to.have.been.calledWith(204)
        })
      })

      it('still removes a collaborator from outside the group', async function (ctx) {
        ctx.projectAccess.hasWorkspaceAccess.returns(false)

        await new Promise(resolve => {
          ctx.res.sendStatus = sinon.spy(() => resolve())
          ctx.CollaboratorsController.removeUserFromProject(ctx.req, ctx.res)
        })

        expect(
          ctx.CollaboratorsHandler.promises.removeUserFromProject
        ).to.have.been.calledWith(
          ctx.projectId.toString(),
          ctx.user._id.toString()
        )
      })
    })

    describe('setCollaboratorInfo', function () {
      beforeEach(function (ctx) {
        ctx.req.params = {
          Project_id: ctx.projectId.toString(),
          user_id: ctx.user._id.toString(),
        }
        ctx.req.body = { privilegeLevel: 'readOnly' }
      })

      it('refuses a level below the workspace default', async function (ctx) {
        await new Promise(resolve => {
          ctx.HttpErrorHandler.badRequest = sinon.spy(() => resolve())
          ctx.CollaboratorsController.setCollaboratorInfo(ctx.req, ctx.res)
        })

        expect(ctx.HttpErrorHandler.badRequest).to.have.been.called
        expect(ctx.CollaboratorsHandler.promises.setCollaboratorPrivilegeLevel)
          .to.not.have.been.called
      })

      it('checks the level against the target user', async function (ctx) {
        await new Promise(resolve => {
          ctx.HttpErrorHandler.badRequest = sinon.spy(() => resolve())
          ctx.CollaboratorsController.setCollaboratorInfo(ctx.req, ctx.res)
        })

        expect(
          ctx.projectAccess.isBelowWorkspacePrivilegeLevel
        ).to.have.been.calledWith(ctx.user._id.toString(), 'readOnly')
      })

      it('allows a level at or above the workspace default', async function (ctx) {
        ctx.projectAccess.isBelowWorkspacePrivilegeLevel.returns(false)
        ctx.req.body = { privilegeLevel: 'readAndWrite' }

        await new Promise(resolve => {
          ctx.res.sendStatus = sinon.spy(() => resolve())
          ctx.CollaboratorsController.setCollaboratorInfo(ctx.req, ctx.res)
        })

        expect(
          ctx.CollaboratorsHandler.promises.setCollaboratorPrivilegeLevel
        ).to.have.been.calledWith(
          ctx.projectId.toString(),
          ctx.user._id.toString(),
          'readAndWrite'
        )
      })

      it('does not spend the collaborator limit check on a refused level', async function (ctx) {
        await new Promise(resolve => {
          ctx.HttpErrorHandler.badRequest = sinon.spy(() => resolve())
          ctx.CollaboratorsController.setCollaboratorInfo(ctx.req, ctx.res)
        })

        expect(
          ctx.LimitationsManager.promises.canChangeCollaboratorPrivilegeLevel
        ).to.not.have.been.called
      })
    })

    describe('transferOwnership', function () {
      beforeEach(function (ctx) {
        ctx.req.params = { Project_id: ctx.projectId.toString() }
        ctx.req.body = { user_id: ctx.user._id.toString() }
      })

      it('refuses to transfer ownership to a member of the workspace', async function (ctx) {
        await new Promise(resolve => {
          ctx.HttpErrorHandler.badRequest = sinon.spy(() => resolve())
          ctx.CollaboratorsController.transferOwnership(ctx.req, ctx.res)
        })

        expect(ctx.HttpErrorHandler.badRequest).to.have.been.called
        expect(ctx.OwnershipTransferHandler.promises.transferOwnership).to.not
          .have.been.called
      })

      it('refuses to transfer ownership to a collaborator from outside the group', async function (ctx) {
        ctx.projectAccess.hasWorkspaceAccess.returns(false)

        await new Promise(resolve => {
          ctx.HttpErrorHandler.badRequest = sinon.spy(() => resolve())
          ctx.CollaboratorsController.transferOwnership(ctx.req, ctx.res)
        })

        expect(ctx.HttpErrorHandler.badRequest).to.have.been.called
        expect(ctx.OwnershipTransferHandler.promises.transferOwnership).to.not
          .have.been.called
      })

      it('still transfers ownership on a project in no workspace', async function (ctx) {
        ctx.projectAccess.getWorkspaceRef.returns(undefined)
        ctx.res.sendStatus = sinon.stub()

        await ctx.CollaboratorsController.transferOwnership(ctx.req, ctx.res)

        expect(ctx.OwnershipTransferHandler.promises.transferOwnership).to.have
          .been.called
      })
    })

    describe('grantAccessRequest', function () {
      beforeEach(function (ctx) {
        ctx.requesterId = new ObjectId()
        ctx.req.params = {
          Project_id: ctx.projectId.toString(),
          user_id: ctx.requesterId.toString(),
        }
        ctx.req.body = { privilegeLevel: 'review' }
        ctx.projectAccess.getAccessRequestForUser = sinon.stub().returns({
          privilegeLevel: 'review',
          requestedAt: new Date(),
        })
        ctx.ProjectGetter.promises.getProject.resolves({
          _id: ctx.projectId,
          name: 'My Project',
        })
        ctx.UserGetter.promises.getUser.resolves({
          email: 'req@example.com',
        })
      })

      it('refuses to grant a level below the workspace default', async function (ctx) {
        await new Promise(resolve => {
          ctx.HttpErrorHandler.badRequest = sinon.spy(() => resolve())
          ctx.CollaboratorsController.grantAccessRequest(ctx.req, ctx.res)
        })

        expect(ctx.HttpErrorHandler.badRequest).to.have.been.called
        expect(ctx.CollaboratorsHandler.promises.grantAccessRequests).to.not
          .have.been.called
      })

      it('grants a level above the workspace default', async function (ctx) {
        ctx.projectAccess.isBelowWorkspacePrivilegeLevel.returns(false)
        ctx.req.body = { privilegeLevel: 'readAndWrite' }

        await new Promise(resolve => {
          ctx.res.sendStatus = sinon.spy(() => resolve())
          ctx.CollaboratorsController.grantAccessRequest(ctx.req, ctx.res)
        })

        expect(
          ctx.CollaboratorsHandler.promises.grantAccessRequests
        ).to.have.been.calledWith(ctx.projectId.toString(), [
          sinon.match({
            userId: ctx.requesterId.toString(),
            privilegeLevel: 'readAndWrite',
          }),
        ])
      })

      it('drops a request the workspace default already satisfies', async function (ctx) {
        ctx.projectAccess.isCoveredByWorkspacePrivilegeLevel.returns(true)

        await new Promise(resolve => {
          ctx.HttpErrorHandler.conflict = sinon.spy(() => resolve())
          ctx.CollaboratorsController.grantAccessRequest(ctx.req, ctx.res)
        })

        expect(
          ctx.projectAccess.isCoveredByWorkspacePrivilegeLevel
        ).to.have.been.calledWith(ctx.requesterId.toString(), 'review')
        expect(
          ctx.CollaboratorsHandler.promises.removeAccessRequests
        ).to.have.been.calledWith(ctx.projectId.toString(), [
          ctx.requesterId.toString(),
        ])
        expect(ctx.EditorRealTimeController.emitToRoom).to.have.been.calledWith(
          ctx.projectId.toString(),
          'project:membership:changed',
          { accessRequests: true }
        )
        expect(ctx.HttpErrorHandler.conflict).to.have.been.calledWith(
          ctx.req,
          ctx.res,
          'access request already handled',
          {
            errorReason: 'access_request_already_handled',
            userIds: [ctx.requesterId.toString()],
          }
        )
        expect(ctx.CollaboratorsHandler.promises.grantAccessRequests).to.not
          .have.been.called
      })
    })
  })
})
