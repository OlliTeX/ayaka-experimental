import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import path from 'node:path'
import sinon from 'sinon'
import Errors from '../../../../app/src/Features/Errors/Errors.js'
import { Project } from '../../../../app/src/models/Project.mjs'
import mongodb from 'mongodb-legacy'

const { ObjectId } = mongodb
vi.mock('../../../../app/src/Features/Errors/Errors.js', () =>
  vi.importActual('../../../../app/src/Features/Errors/Errors.js')
)
const MODULE_PATH = path.join(
  import.meta.dirname,
  '../../../../app/src/Features/Collaborators/CollaboratorsHandler'
)

function ensureProjectMethodStub(ctx, method) {
  ctx.projectMethodStubs ??= {}
  if (!ctx.projectMethodStubs[method]) {
    ctx.projectMethodStubs[method] = sinon.stub(Project, method)
  }
  return ctx.projectMethodStubs[method]
}

function registerProjectAssertion(ctx, assertion) {
  ctx.projectAssertions ??= []
  ctx.projectAssertions.push(assertion)
}

function stubProjectQuery(ctx, method, resolvedValue, ...args) {
  const methodStub = ensureProjectMethodStub(ctx, method)
  const execStub = sinon.stub().resolves(resolvedValue)
  const configuredStub =
    args.length > 0 ? methodStub.withArgs(...args) : methodStub
  configuredStub.returns({ exec: execStub })
  registerProjectAssertion(ctx, () => expect(methodStub).to.have.been.called)
  registerProjectAssertion(ctx, () => expect(execStub).to.have.been.called)
  return { methodStub, execStub }
}

function stubProjectDirect(ctx, method, resolvedValue, ...args) {
  const methodStub = ensureProjectMethodStub(ctx, method)
  const configuredStub =
    args.length > 0 ? methodStub.withArgs(...args) : methodStub
  configuredStub.resolves(resolvedValue)
  registerProjectAssertion(ctx, () => expect(methodStub).to.have.been.called)
  return { methodStub }
}

describe('CollaboratorsHandler', function () {
  beforeEach(async function (ctx) {
    ctx.userId = new ObjectId()
    ctx.addingUserId = new ObjectId()
    ctx.project = {
      _id: new ObjectId(),
      owner_ref: ctx.addingUserId,
      name: 'Foo',
    }

    ctx.UserGetter = {
      promises: {
        getUser: sinon.stub().resolves(null),
      },
    }
    ctx.ContactManager = {
      addContact: sinon.stub(),
    }
    ctx.TpdsProjectFlusher = {
      promises: {
        flushProjectToTpds: sinon.stub().resolves(),
      },
    }
    ctx.TpdsUpdateSender = {
      promises: {
        createProject: sinon.stub().resolves(),
      },
    }
    ctx.ProjectGetter = {
      promises: {
        getProject: sinon.stub().resolves(ctx.project),
      },
    }

    ctx.CollaboratorsGetter = {
      promises: {
        dangerouslyGetAllProjectsUserIsMemberOf: sinon.stub(),
        getMemberIdsWithPrivilegeLevels: sinon.stub().resolves([]),
      },
    }
    ctx.EditorRealTimeController = { emitToRoom: sinon.stub() }

    vi.doMock('../../../../app/src/Features/User/UserGetter', () => ({
      default: ctx.UserGetter,
    }))

    vi.doMock('../../../../app/src/Features/Contacts/ContactManager', () => ({
      default: ctx.ContactManager,
    }))

    vi.doMock('../../../../app/src/models/Project', () => ({
      Project,
    }))

    vi.doMock(
      '../../../../app/src/Features/ThirdPartyDataStore/TpdsProjectFlusher',
      () => ({
        default: ctx.TpdsProjectFlusher,
      })
    )

    vi.doMock(
      '../../../../app/src/Features/ThirdPartyDataStore/TpdsUpdateSender',
      () => ({
        default: ctx.TpdsUpdateSender,
      })
    )

    vi.doMock('../../../../app/src/Features/Project/ProjectGetter', () => ({
      default: ctx.ProjectGetter,
    }))

    vi.doMock(
      '../../../../app/src/Features/Editor/EditorRealTimeController',
      () => ({
        default: ctx.EditorRealTimeController,
      })
    )

    vi.doMock(
      '../../../../app/src/Features/Collaborators/CollaboratorsGetter',
      () => ({
        default: ctx.CollaboratorsGetter,
      })
    )

    ctx.SubscriptionLocator = {
      promises: {
        getSubscription: sinon.stub().resolves(null),
      },
    }

    vi.doMock(
      '../../../../app/src/Features/Subscription/SubscriptionLocator',
      () => ({
        default: ctx.SubscriptionLocator,
      })
    )

    ctx.ProjectAuditLogHandler = {
      addEntryInBackground: sinon.stub(),
    }

    vi.doMock(
      '../../../../app/src/Features/Project/ProjectAuditLogHandler',
      () => ({
        default: ctx.ProjectAuditLogHandler,
      })
    )

    ctx.CollaboratorsHandler = (await import(MODULE_PATH)).default
  })

  afterEach(function (ctx) {
    ctx.projectAssertions?.forEach(assertion => assertion())
  })

  describe('removeAllLinkSharingAccess', function () {
    it('empties every link-derived ref list and reports what was removed', async function (ctx) {
      const linkMember = new ObjectId()
      const tokenViewer = new ObjectId()
      const tokenEditor = new ObjectId()
      stubProjectQuery(
        ctx,
        'findOneAndUpdate',
        {
          linkSharingMember_refs: [linkMember],
          tokenAccessReadOnly_refs: [tokenViewer],
          tokenAccessReadAndWrite_refs: [tokenEditor],
        },
        { _id: ctx.project._id },
        {
          $set: {
            linkSharingMember_refs: [],
            linkSharingMemberDowngraded_refs: [],
            tokenAccessReadOnly_refs: [],
            tokenAccessReadAndWrite_refs: [],
          },
        },
        {
          projection: {
            linkSharingMember_refs: 1,
            tokenAccessReadOnly_refs: 1,
            tokenAccessReadAndWrite_refs: 1,
          },
          returnDocument: 'before',
        }
      )

      const removed =
        await ctx.CollaboratorsHandler.promises.removeAllLinkSharingAccess(
          ctx.project._id
        )
      expect(removed).to.deep.equal({
        linkSharingMemberIds: [linkMember],
        tokenMemberIds: [tokenViewer, tokenEditor],
      })
    })

    it('throws when the project does not exist', async function (ctx) {
      stubProjectQuery(ctx, 'findOneAndUpdate', null)
      await expect(
        ctx.CollaboratorsHandler.promises.removeAllLinkSharingAccess(
          ctx.project._id
        )
      ).to.be.rejectedWith(Errors.NotFoundError)
    })
  })

  describe('removeLinkSharingMembersOutsideSubscription', function () {
    beforeEach(function (ctx) {
      ctx.inGroup = new ObjectId()
      ctx.outsideGroup = new ObjectId()
      ctx.tokenViewerOutside = new ObjectId()
      ctx.tokenEditorOutside = new ObjectId()
      ctx.subscriptionId = new ObjectId()
      ctx.ProjectGetter.promises.getProject.resolves({
        linkSharingMember_refs: [ctx.inGroup, ctx.outsideGroup],
        tokenAccessReadOnly_refs: [ctx.tokenViewerOutside],
        tokenAccessReadAndWrite_refs: [ctx.tokenEditorOutside],
      })
    })

    it('removes everyone outside the group from every link-derived list', async function (ctx) {
      ctx.SubscriptionLocator.promises.getSubscription.resolves({
        _id: ctx.subscriptionId,
        member_ids: [ctx.inGroup],
      })
      const outside = [
        ctx.outsideGroup,
        ctx.tokenViewerOutside,
        ctx.tokenEditorOutside,
      ]
      stubProjectQuery(
        ctx,
        'updateOne',
        undefined,
        { _id: ctx.project._id },
        {
          $pull: {
            linkSharingMember_refs: { $in: outside },
            linkSharingMemberDowngraded_refs: { $in: outside },
            tokenAccessReadOnly_refs: { $in: outside },
            tokenAccessReadAndWrite_refs: { $in: outside },
          },
        }
      )

      const removed =
        await ctx.CollaboratorsHandler.promises.removeLinkSharingMembersOutsideSubscription(
          ctx.project._id,
          ctx.subscriptionId
        )
      expect(removed).to.have.length(3)
    })

    it('counts a user holding two memberships once', async function (ctx) {
      ctx.ProjectGetter.promises.getProject.resolves({
        linkSharingMember_refs: [ctx.outsideGroup],
        tokenAccessReadOnly_refs: [ctx.outsideGroup],
        tokenAccessReadAndWrite_refs: [],
      })
      ctx.SubscriptionLocator.promises.getSubscription.resolves({
        _id: ctx.subscriptionId,
        member_ids: [],
      })
      stubProjectQuery(
        ctx,
        'updateOne',
        undefined,
        { _id: ctx.project._id },
        {
          $pull: {
            linkSharingMember_refs: { $in: [ctx.outsideGroup] },
            linkSharingMemberDowngraded_refs: { $in: [ctx.outsideGroup] },
            tokenAccessReadOnly_refs: { $in: [ctx.outsideGroup] },
            tokenAccessReadAndWrite_refs: { $in: [ctx.outsideGroup] },
          },
        }
      )

      const removed =
        await ctx.CollaboratorsHandler.promises.removeLinkSharingMembersOutsideSubscription(
          ctx.project._id,
          ctx.subscriptionId
        )
      expect(removed).to.have.length(1)
    })

    it('does not write when everyone is in the group', async function (ctx) {
      ctx.SubscriptionLocator.promises.getSubscription.resolves({
        _id: ctx.subscriptionId,
        member_ids: [
          ctx.inGroup,
          ctx.outsideGroup,
          ctx.tokenViewerOutside,
          ctx.tokenEditorOutside,
        ],
      })

      const updateOne = ensureProjectMethodStub(ctx, 'updateOne')

      const removed =
        await ctx.CollaboratorsHandler.promises.removeLinkSharingMembersOutsideSubscription(
          ctx.project._id,
          ctx.subscriptionId
        )
      expect(removed).to.have.length(0)
      expect(updateOne).not.to.have.been.called
    })

    it('does not remove anyone when the subscription cannot be loaded', async function (ctx) {
      ctx.SubscriptionLocator.promises.getSubscription.resolves(null)

      const removed =
        await ctx.CollaboratorsHandler.promises.removeLinkSharingMembersOutsideSubscription(
          ctx.project._id,
          ctx.subscriptionId
        )
      expect(removed).to.have.length(0)
    })
  })

  describe('removeUserFromProject', function () {
    describe('a non-archived project', function () {
      it('should remove the user from mongo', async function (ctx) {
        stubProjectDirect(
          ctx,
          'updateOne',
          undefined,
          {
            _id: ctx.project._id,
          },
          {
            $pull: {
              collaberator_refs: ctx.userId,
              manager_refs: ctx.userId,
              reviewer_refs: ctx.userId,
              readOnly_refs: ctx.userId,
              pendingEditor_refs: ctx.userId,
              pendingReviewer_refs: ctx.userId,
              editAccessRequests: { userId: ctx.userId },
              linkSharingMember_refs: ctx.userId,
              linkSharingMemberDowngraded_refs: ctx.userId,
              tokenAccessReadOnly_refs: ctx.userId,
              tokenAccessReadAndWrite_refs: ctx.userId,
              workspaceMember_refs: ctx.userId,
              archived: ctx.userId,
              trashed: ctx.userId,
            },
          }
        )

        await ctx.CollaboratorsHandler.promises.removeUserFromProject(
          ctx.project._id,
          ctx.userId
        )
      })
    })

    describe('keeping the access the workspace grants', function () {
      it('drops their grants but keeps them as a workspace member', async function (ctx) {
        const update = {
          $pull: {
            collaberator_refs: ctx.userId,
            manager_refs: ctx.userId,
            readOnly_refs: ctx.userId,
            reviewer_refs: ctx.userId,
            pendingEditor_refs: ctx.userId,
            pendingReviewer_refs: ctx.userId,
            editAccessRequests: { userId: ctx.userId },
            linkSharingMember_refs: ctx.userId,
            linkSharingMemberDowngraded_refs: ctx.userId,
            tokenAccessReadOnly_refs: ctx.userId,
            tokenAccessReadAndWrite_refs: ctx.userId,
          },
          $addToSet: { workspaceMember_refs: ctx.userId },
        }
        const { methodStub } = stubProjectDirect(ctx, 'updateOne', undefined)

        await ctx.CollaboratorsHandler.promises.removeUserFromProject(
          ctx.project._id,
          ctx.userId,
          { keepWorkspaceAccess: true }
        )

        expect(methodStub).to.have.been.calledWith(
          { _id: ctx.project._id },
          update
        )
      })
    })
  })

  describe('addUserIdToProject', function () {
    describe('when a link-sharing member is added as a named collaborator', function () {
      beforeEach(function (ctx) {
        ctx.project.linkSharingMember_refs = [ctx.userId]
      })

      it('should add them to the named refs and remove them from the link-sharing bucket', async function (ctx) {
        stubProjectQuery(
          ctx,
          'updateOne',
          undefined,
          { _id: ctx.project._id },
          {
            $addToSet: { collaberator_refs: ctx.userId },
            $pull: {
              linkSharingMember_refs: ctx.userId,
              linkSharingMemberDowngraded_refs: ctx.userId,
              editAccessRequests: {
                userId: ctx.userId,
                privilegeLevel: { $in: ['review', 'readAndWrite'] },
              },
            },
          }
        )
        await ctx.CollaboratorsHandler.promises.addUserIdToProject(
          ctx.project._id,
          ctx.addingUserId,
          ctx.userId,
          'readAndWrite'
        )
      })
    })

    describe('as readOnly', function () {
      beforeEach(async function (ctx) {
        stubProjectQuery(
          ctx,
          'updateOne',
          undefined,
          {
            _id: ctx.project._id,
          },
          {
            $addToSet: { readOnly_refs: ctx.userId },
            $pull: {
              linkSharingMember_refs: ctx.userId,
              linkSharingMemberDowngraded_refs: ctx.userId,
            },
          }
        )
        await ctx.CollaboratorsHandler.promises.addUserIdToProject(
          ctx.project._id,
          ctx.addingUserId,
          ctx.userId,
          'readOnly'
        )
      })

      it('should create the project folder in dropbox', function (ctx) {
        expect(
          ctx.TpdsUpdateSender.promises.createProject
        ).to.have.been.calledWith({
          projectId: ctx.project._id,
          projectName: ctx.project.name,
          ownerId: ctx.addingUserId,
          userId: ctx.userId,
        })
      })

      it('should flush the project to the TPDS', function (ctx) {
        expect(
          ctx.TpdsProjectFlusher.promises.flushProjectToTpds
        ).to.have.been.calledWith(ctx.project._id)
      })

      it('should add the user as a contact for the adding user', function (ctx) {
        expect(ctx.ContactManager.addContact).to.have.been.calledWith(
          ctx.addingUserId,
          ctx.userId
        )
      })

      describe('and with pendingEditor flag', function () {
        it('should add them to the pending editor refs', async function (ctx) {
          stubProjectQuery(
            ctx,
            'updateOne',
            undefined,
            {
              _id: ctx.project._id,
            },
            {
              $addToSet: {
                readOnly_refs: ctx.userId,
                pendingEditor_refs: ctx.userId,
              },
              $pull: {
                linkSharingMember_refs: ctx.userId,
                linkSharingMemberDowngraded_refs: ctx.userId,
              },
            }
          )
          await ctx.CollaboratorsHandler.promises.addUserIdToProject(
            ctx.project._id,
            ctx.addingUserId,
            ctx.userId,
            'readOnly',
            { pendingEditor: true }
          )
        })
      })

      describe('with pendingReviewer flag', function () {
        it('should add them to the pending reviewer refs', async function (ctx) {
          stubProjectQuery(
            ctx,
            'updateOne',
            undefined,
            {
              _id: ctx.project._id,
            },
            {
              $addToSet: {
                readOnly_refs: ctx.userId,
                pendingReviewer_refs: ctx.userId,
              },
              $pull: {
                linkSharingMember_refs: ctx.userId,
                linkSharingMemberDowngraded_refs: ctx.userId,
              },
            }
          )
          await ctx.CollaboratorsHandler.promises.addUserIdToProject(
            ctx.project._id,
            ctx.addingUserId,
            ctx.userId,
            'readOnly',
            { pendingReviewer: true }
          )
        })
      })
    })

    describe('as readAndWrite', function () {
      beforeEach(async function (ctx) {
        stubProjectQuery(
          ctx,
          'updateOne',
          undefined,
          {
            _id: ctx.project._id,
          },
          {
            $addToSet: { collaberator_refs: ctx.userId },
            $pull: {
              linkSharingMember_refs: ctx.userId,
              linkSharingMemberDowngraded_refs: ctx.userId,
              editAccessRequests: {
                userId: ctx.userId,
                privilegeLevel: { $in: ['review', 'readAndWrite'] },
              },
            },
          }
        )
        await ctx.CollaboratorsHandler.promises.addUserIdToProject(
          ctx.project._id,
          ctx.addingUserId,
          ctx.userId,
          'readAndWrite'
        )
      })

      it('should flush the project to the TPDS', function (ctx) {
        expect(
          ctx.TpdsProjectFlusher.promises.flushProjectToTpds
        ).to.have.been.calledWith(ctx.project._id)
      })
    })

    describe('as reviewer', function () {
      beforeEach(async function (ctx) {
        stubProjectQuery(
          ctx,
          'updateOne',
          undefined,
          {
            _id: ctx.project._id,
          },
          {
            track_changes: { [ctx.userId]: true },
            $addToSet: { reviewer_refs: ctx.userId },
            $pull: {
              linkSharingMember_refs: ctx.userId,
              linkSharingMemberDowngraded_refs: ctx.userId,
              editAccessRequests: {
                userId: ctx.userId,
                privilegeLevel: { $in: ['review'] },
              },
            },
          }
        )
        await ctx.CollaboratorsHandler.promises.addUserIdToProject(
          ctx.project._id,
          ctx.addingUserId,
          ctx.userId,
          'review'
        )
      })

      it('should update the client with new track changes settings', function (ctx) {
        return ctx.EditorRealTimeController.emitToRoom
          .calledWith(ctx.project._id, 'toggle-track-changes', {
            [ctx.userId]: true,
          })
          .should.equal(true)
      })

      it('should flush the project to the TPDS', function (ctx) {
        expect(
          ctx.TpdsProjectFlusher.promises.flushProjectToTpds
        ).to.have.been.calledWith(ctx.project._id)
      })
    })

    describe('with invalid privilegeLevel', function () {
      it('should call the callback with an error', async function (ctx) {
        await expect(
          ctx.CollaboratorsHandler.promises.addUserIdToProject(
            ctx.project._id,
            ctx.addingUserId,
            ctx.userId,
            'notValid'
          )
        ).to.be.rejected
      })
    })

    describe('when user already exists as a collaborator', function () {
      beforeEach(function (ctx) {
        ctx.project.collaberator_refs = [ctx.userId]
      })

      it('should not add the user again', async function (ctx) {
        ctx.updateOneExecStub = sinon.stub().resolves()
        ensureProjectMethodStub(ctx, 'updateOne').returns({
          exec: ctx.updateOneExecStub,
        })

        await ctx.CollaboratorsHandler.promises.addUserIdToProject(
          ctx.project._id,
          ctx.addingUserId,
          ctx.userId,
          'readAndWrite'
        )

        expect(ctx.projectMethodStubs.updateOne).to.not.have.been.called
        expect(ctx.updateOneExecStub).to.not.have.been.called
      })
    })

    describe('when user already exists as a reviewer', function () {
      beforeEach(function (ctx) {
        ctx.project.collaberator_refs = []
        ctx.project.reviewer_refs = [ctx.userId]
        ctx.project.readOnly_refs = []
      })

      it('should not add the user again', async function (ctx) {
        ctx.updateOneExecStub = sinon.stub().resolves()
        ensureProjectMethodStub(ctx, 'updateOne').returns({
          exec: ctx.updateOneExecStub,
        })

        await ctx.CollaboratorsHandler.promises.addUserIdToProject(
          ctx.project._id,
          ctx.addingUserId,
          ctx.userId,
          'readAndWrite'
        )

        expect(ctx.projectMethodStubs.updateOne).to.not.have.been.called
        expect(ctx.updateOneExecStub).to.not.have.been.called
      })
    })

    describe('when user already exists as a read-only user', function () {
      beforeEach(function (ctx) {
        ctx.project.collaberator_refs = []
        ctx.project.reviewer_refs = []
        ctx.project.readOnly_refs = [ctx.userId]
      })

      it('should not add the user again', async function (ctx) {
        ctx.updateOneExecStub = sinon.stub().resolves()
        ensureProjectMethodStub(ctx, 'updateOne').returns({
          exec: ctx.updateOneExecStub,
        })

        await ctx.CollaboratorsHandler.promises.addUserIdToProject(
          ctx.project._id,
          ctx.addingUserId,
          ctx.userId,
          'readAndWrite'
        )

        expect(ctx.projectMethodStubs.updateOne).to.not.have.been.called
        expect(ctx.updateOneExecStub).to.not.have.been.called
      })
    })

    describe('with null addingUserId', function () {
      beforeEach(async function (ctx) {
        ctx.project.collaberator_refs = []
        stubProjectQuery(
          ctx,
          'updateOne',
          undefined,
          {
            _id: ctx.project._id,
          },
          {
            $addToSet: { collaberator_refs: ctx.userId },
            $pull: {
              linkSharingMember_refs: ctx.userId,
              linkSharingMemberDowngraded_refs: ctx.userId,
              editAccessRequests: {
                userId: ctx.userId,
                privilegeLevel: { $in: ['review', 'readAndWrite'] },
              },
            },
          }
        )
        await ctx.CollaboratorsHandler.promises.addUserIdToProject(
          ctx.project._id,
          null,
          ctx.userId,
          'readAndWrite'
        )
      })

      it('should not add the adding user as a contact', function (ctx) {
        expect(ctx.ContactManager.addContact).not.to.have.been.called
      })
    })
  })

  describe('removeUserFromAllProjects', function () {
    it('should remove the user from each project', async function (ctx) {
      ctx.CollaboratorsGetter.promises.dangerouslyGetAllProjectsUserIsMemberOf
        .withArgs(ctx.userId, { _id: 1 })
        .resolves({
          readAndWrite: [
            { _id: 'read-and-write-0' },
            { _id: 'read-and-write-1' },
          ],
          readOnly: [{ _id: 'read-only-0' }, { _id: 'read-only-1' }],
          tokenReadAndWrite: [
            { _id: 'token-read-and-write-0' },
            { _id: 'token-read-and-write-1' },
          ],
          tokenReadOnly: [
            { _id: 'token-read-only-0' },
            { _id: 'token-read-only-1' },
          ],
          workspaceMember: [
            { _id: 'workspace-member-0' },
            { _id: 'workspace-member-1' },
          ],
        })
      const expectedProjects = [
        'read-and-write-0',
        'read-and-write-1',
        'read-only-0',
        'read-only-1',
        'token-read-and-write-0',
        'token-read-and-write-1',
        'token-read-only-0',
        'token-read-only-1',
        'workspace-member-0',
        'workspace-member-1',
      ]
      for (const projectId of expectedProjects) {
        stubProjectDirect(
          ctx,
          'updateOne',
          undefined,
          {
            _id: projectId,
          },
          {
            $pull: {
              collaberator_refs: ctx.userId,
              manager_refs: ctx.userId,
              reviewer_refs: ctx.userId,
              readOnly_refs: ctx.userId,
              pendingEditor_refs: ctx.userId,
              pendingReviewer_refs: ctx.userId,
              editAccessRequests: { userId: ctx.userId },
              linkSharingMember_refs: ctx.userId,
              linkSharingMemberDowngraded_refs: ctx.userId,
              tokenAccessReadOnly_refs: ctx.userId,
              tokenAccessReadAndWrite_refs: ctx.userId,
              workspaceMember_refs: ctx.userId,
              archived: ctx.userId,
              trashed: ctx.userId,
            },
          }
        )
      }
      await ctx.CollaboratorsHandler.promises.removeUserFromAllProjects(
        ctx.userId
      )
    })
  })

  describe('setCollaboratorPrivilegeLevel', function () {
    it('sets a collaborator to read-only', async function (ctx) {
      stubProjectQuery(
        ctx,
        'updateOne',
        { matchedCount: 1 },
        {
          _id: ctx.project._id,
          $or: [
            { collaberator_refs: ctx.userId },
            { readOnly_refs: ctx.userId },
            { reviewer_refs: ctx.userId },
            { linkSharingMember_refs: ctx.userId },
            { tokenAccessReadOnly_refs: ctx.userId },
            { tokenAccessReadAndWrite_refs: ctx.userId },
            { workspaceMember_refs: ctx.userId },
          ],
        },
        {
          $pull: {
            collaberator_refs: ctx.userId,
            manager_refs: ctx.userId,
            pendingEditor_refs: ctx.userId,
            pendingReviewer_refs: ctx.userId,
            reviewer_refs: ctx.userId,

            linkSharingMember_refs: ctx.userId,
            tokenAccessReadOnly_refs: ctx.userId,
            tokenAccessReadAndWrite_refs: ctx.userId,
          },
          $addToSet: { readOnly_refs: ctx.userId },
        }
      )
      await ctx.CollaboratorsHandler.promises.setCollaboratorPrivilegeLevel(
        ctx.project._id,
        ctx.userId,
        'readOnly'
      )
    })

    it('sets a collaborator to read-write', async function (ctx) {
      stubProjectQuery(
        ctx,
        'updateOne',
        { matchedCount: 1 },
        {
          _id: ctx.project._id,
          $or: [
            { collaberator_refs: ctx.userId },
            { readOnly_refs: ctx.userId },
            { reviewer_refs: ctx.userId },
            { linkSharingMember_refs: ctx.userId },
            { tokenAccessReadOnly_refs: ctx.userId },
            { tokenAccessReadAndWrite_refs: ctx.userId },
            { workspaceMember_refs: ctx.userId },
          ],
        },
        {
          $addToSet: { collaberator_refs: ctx.userId },
          $pull: {
            readOnly_refs: ctx.userId,
            reviewer_refs: ctx.userId,
            pendingEditor_refs: ctx.userId,
            pendingReviewer_refs: ctx.userId,
            editAccessRequests: { userId: ctx.userId },
            linkSharingMember_refs: ctx.userId,
            tokenAccessReadOnly_refs: ctx.userId,
            tokenAccessReadAndWrite_refs: ctx.userId,
          },
        }
      )

      await ctx.CollaboratorsHandler.promises.setCollaboratorPrivilegeLevel(
        ctx.project._id,
        ctx.userId,
        'readAndWrite'
      )
    })

    describe('sets a collaborator to reviewer when track changes is enabled for everyone', function () {
      beforeEach(function (ctx) {
        ctx.ProjectGetter.promises.getProject = sinon.stub().resolves({
          _id: new ObjectId(),
          owner_ref: ctx.addingUserId,
          name: 'Foo',
          track_changes: true,
        })
      })
      it('should correctly update the project', async function (ctx) {
        stubProjectQuery(
          ctx,
          'updateOne',
          { matchedCount: 1 },
          {
            _id: ctx.project._id,
            $or: [
              { collaberator_refs: ctx.userId },
              { readOnly_refs: ctx.userId },
              { reviewer_refs: ctx.userId },
              { linkSharingMember_refs: ctx.userId },
              { tokenAccessReadOnly_refs: ctx.userId },
              { tokenAccessReadAndWrite_refs: ctx.userId },
              { workspaceMember_refs: ctx.userId },
            ],
          },
          {
            $addToSet: { reviewer_refs: ctx.userId },
            $set: { track_changes: { [ctx.userId]: true } },
            $pull: {
              readOnly_refs: ctx.userId,
              collaberator_refs: ctx.userId,
              manager_refs: ctx.userId,
              pendingEditor_refs: ctx.userId,
              pendingReviewer_refs: ctx.userId,
              editAccessRequests: {
                userId: ctx.userId,
                privilegeLevel: 'review',
              },
              linkSharingMember_refs: ctx.userId,
              tokenAccessReadOnly_refs: ctx.userId,
              tokenAccessReadAndWrite_refs: ctx.userId,
            },
          }
        )
        await ctx.CollaboratorsHandler.promises.setCollaboratorPrivilegeLevel(
          ctx.project._id,
          ctx.userId,
          'review'
        )
      })
    })

    describe('sets a collaborator to reviewer when track changes is not enabled for everyone', function () {
      beforeEach(function (ctx) {
        ctx.ProjectGetter.promises.getProject = sinon.stub().resolves({
          _id: new ObjectId(),
          owner_ref: ctx.addingUserId,
          name: 'Foo',
          track_changes: {
            [ctx.userId]: true,
          },
        })
      })
      it('should correctly update the project', async function (ctx) {
        stubProjectQuery(
          ctx,
          'updateOne',
          { matchedCount: 1 },
          {
            _id: ctx.project._id,
            $or: [
              { collaberator_refs: ctx.userId },
              { readOnly_refs: ctx.userId },
              { reviewer_refs: ctx.userId },
              { linkSharingMember_refs: ctx.userId },
              { tokenAccessReadOnly_refs: ctx.userId },
              { tokenAccessReadAndWrite_refs: ctx.userId },
              { workspaceMember_refs: ctx.userId },
            ],
          },
          {
            $addToSet: { reviewer_refs: ctx.userId },
            $set: { [`track_changes.${ctx.userId}`]: true },
            $pull: {
              readOnly_refs: ctx.userId,
              collaberator_refs: ctx.userId,
              manager_refs: ctx.userId,
              pendingEditor_refs: ctx.userId,
              pendingReviewer_refs: ctx.userId,
              editAccessRequests: {
                userId: ctx.userId,
                privilegeLevel: 'review',
              },
              linkSharingMember_refs: ctx.userId,
              tokenAccessReadOnly_refs: ctx.userId,
              tokenAccessReadAndWrite_refs: ctx.userId,
            },
          }
        )
        await ctx.CollaboratorsHandler.promises.setCollaboratorPrivilegeLevel(
          ctx.project._id,
          ctx.userId,
          'review'
        )
      })
    })

    it('sets a collaborator to read-only as a pendingEditor', async function (ctx) {
      stubProjectQuery(
        ctx,
        'updateOne',
        { matchedCount: 1 },
        {
          _id: ctx.project._id,
          $or: [
            { collaberator_refs: ctx.userId },
            { readOnly_refs: ctx.userId },
            { reviewer_refs: ctx.userId },
            { linkSharingMember_refs: ctx.userId },
            { tokenAccessReadOnly_refs: ctx.userId },
            { tokenAccessReadAndWrite_refs: ctx.userId },
            { workspaceMember_refs: ctx.userId },
          ],
        },
        {
          $addToSet: {
            readOnly_refs: ctx.userId,
            pendingEditor_refs: ctx.userId,
          },
          $pull: {
            collaberator_refs: ctx.userId,
            manager_refs: ctx.userId,
            reviewer_refs: ctx.userId,
            pendingReviewer_refs: ctx.userId,

            linkSharingMember_refs: ctx.userId,
            tokenAccessReadOnly_refs: ctx.userId,
            tokenAccessReadAndWrite_refs: ctx.userId,
          },
        }
      )
      await ctx.CollaboratorsHandler.promises.setCollaboratorPrivilegeLevel(
        ctx.project._id,
        ctx.userId,
        'readOnly',
        { pendingEditor: true }
      )
    })

    it('sets a collaborator to read-only as a pendingReviewer', async function (ctx) {
      stubProjectQuery(
        ctx,
        'updateOne',
        { matchedCount: 1 },
        {
          _id: ctx.project._id,
          $or: [
            { collaberator_refs: ctx.userId },
            { readOnly_refs: ctx.userId },
            { reviewer_refs: ctx.userId },
            { linkSharingMember_refs: ctx.userId },
            { tokenAccessReadOnly_refs: ctx.userId },
            { tokenAccessReadAndWrite_refs: ctx.userId },
            { workspaceMember_refs: ctx.userId },
          ],
        },
        {
          $addToSet: {
            readOnly_refs: ctx.userId,
            pendingReviewer_refs: ctx.userId,
          },
          $pull: {
            collaberator_refs: ctx.userId,
            manager_refs: ctx.userId,
            reviewer_refs: ctx.userId,
            pendingEditor_refs: ctx.userId,

            linkSharingMember_refs: ctx.userId,
            tokenAccessReadOnly_refs: ctx.userId,
            tokenAccessReadAndWrite_refs: ctx.userId,
          },
        }
      )
      await ctx.CollaboratorsHandler.promises.setCollaboratorPrivilegeLevel(
        ctx.project._id,
        ctx.userId,
        'readOnly',
        { pendingReviewer: true }
      )
    })

    it('throws a NotFoundError if the project or collaborator does not exist', async function (ctx) {
      stubProjectQuery(ctx, 'updateOne', { matchedCount: 0 })
      await expect(
        ctx.CollaboratorsHandler.promises.setCollaboratorPrivilegeLevel(
          ctx.project._id,
          ctx.userId,
          'readAndWrite'
        )
      ).to.be.rejectedWith(Errors.NotFoundError)
    })

    describe('with requirePendingRequest', function () {
      it('only matches while the request is pending, and removes it in the same write', async function (ctx) {
        stubProjectQuery(
          ctx,
          'updateOne',
          { matchedCount: 1 },
          sinon.match({
            _id: ctx.project._id,
            'editAccessRequests.userId': ctx.userId,
          }),
          sinon.match({
            $pull: sinon.match({ editAccessRequests: { userId: ctx.userId } }),
            $addToSet: { collaberator_refs: ctx.userId },
          })
        )
        await ctx.CollaboratorsHandler.promises.setCollaboratorPrivilegeLevel(
          ctx.project._id,
          ctx.userId,
          'readAndWrite',
          { requirePendingRequest: true }
        )
      })

      it('throws NoPendingAccessRequestError when the request is gone', async function (ctx) {
        stubProjectQuery(ctx, 'updateOne', { matchedCount: 0 })
        await expect(
          ctx.CollaboratorsHandler.promises.setCollaboratorPrivilegeLevel(
            ctx.project._id,
            ctx.userId,
            'readAndWrite',
            { requirePendingRequest: true }
          )
        ).to.be.rejectedWith(Errors.NoPendingAccessRequestError)
      })

      it('does not require the requester to still hold access', async function (ctx) {
        stubProjectQuery(
          ctx,
          'updateOne',
          { matchedCount: 1 },
          sinon.match(query => !('$or' in query))
        )
        await ctx.CollaboratorsHandler.promises.setCollaboratorPrivilegeLevel(
          ctx.project._id,
          ctx.userId,
          'readAndWrite',
          { requirePendingRequest: true }
        )
      })
    })

    it('should write a project audit log', async function (ctx) {
      stubProjectQuery(ctx, 'updateOne', { matchedCount: 1 })
      const auditInfo = {
        initiatorId: new ObjectId(),
        ipAddress: '192.168.1.1',
      }
      await ctx.CollaboratorsHandler.promises.setCollaboratorPrivilegeLevel(
        ctx.project._id,
        ctx.userId,
        'readOnly',
        {},
        auditInfo
      )
      ctx.ProjectAuditLogHandler.addEntryInBackground.should.have.been.calledWith(
        ctx.project._id,
        'project-role-changed',
        auditInfo.initiatorId,
        auditInfo.ipAddress,
        { userId: ctx.userId, role: 'Viewer' }
      )
    })

    describe('managing editors', function () {
      it('adds the managing editor role with editor access', async function (ctx) {
        stubProjectQuery(
          ctx,
          'updateOne',
          { matchedCount: 1 },
          sinon.match.any,
          sinon.match({
            $addToSet: {
              collaberator_refs: ctx.userId,
              manager_refs: ctx.userId,
            },
          })
        )

        await ctx.CollaboratorsHandler.promises.setCollaboratorPrivilegeLevel(
          ctx.project._id,
          ctx.userId,
          'readAndWrite',
          { managingEditor: true }
        )
      })

      it('removes the role when set to plain editor access', async function (ctx) {
        stubProjectQuery(
          ctx,
          'updateOne',
          { matchedCount: 1 },
          sinon.match.any,
          sinon.match({
            $addToSet: { collaberator_refs: ctx.userId },
            $pull: sinon.match({ manager_refs: ctx.userId }),
          })
        )

        await ctx.CollaboratorsHandler.promises.setCollaboratorPrivilegeLevel(
          ctx.project._id,
          ctx.userId,
          'readAndWrite',
          { managingEditor: false }
        )
      })

      it('keeps the role when editor access is granted without saying', async function (ctx) {
        const { methodStub } = stubProjectQuery(ctx, 'updateOne', {
          matchedCount: 1,
        })

        await ctx.CollaboratorsHandler.promises.setCollaboratorPrivilegeLevel(
          ctx.project._id,
          ctx.userId,
          'readAndWrite'
        )

        const update = methodStub.firstCall.args[1]
        expect(update.$addToSet).to.not.have.property('manager_refs')
        expect(update.$pull).to.not.have.property('manager_refs')
      })

      it('ignores the role for a level below editor', async function (ctx) {
        stubProjectQuery(
          ctx,
          'updateOne',
          { matchedCount: 1 },
          sinon.match.any,
          sinon.match({
            $addToSet: { readOnly_refs: ctx.userId },
            $pull: sinon.match({ manager_refs: ctx.userId }),
          })
        )

        await ctx.CollaboratorsHandler.promises.setCollaboratorPrivilegeLevel(
          ctx.project._id,
          ctx.userId,
          'readOnly',
          { managingEditor: true }
        )
      })

      it('records the role in the project audit log', async function (ctx) {
        stubProjectQuery(ctx, 'updateOne', { matchedCount: 1 })
        const auditInfo = {
          initiatorId: new ObjectId(),
          ipAddress: '192.168.1.1',
        }

        await ctx.CollaboratorsHandler.promises.setCollaboratorPrivilegeLevel(
          ctx.project._id,
          ctx.userId,
          'readAndWrite',
          { managingEditor: true },
          auditInfo
        )

        ctx.ProjectAuditLogHandler.addEntryInBackground.should.have.been.calledWith(
          ctx.project._id,
          'project-role-changed',
          auditInfo.initiatorId,
          auditInfo.ipAddress,
          { userId: ctx.userId, role: 'Managing editor' }
        )
      })
    })

    it('accepts a user whose only access is through a shared workspace', async function (ctx) {
      stubProjectQuery(
        ctx,
        'updateOne',
        { matchedCount: 1 },
        sinon.match(query =>
          query.$or.some(clause => clause.workspaceMember_refs === ctx.userId)
        ),
        sinon.match.any
      )

      await ctx.CollaboratorsHandler.promises.setCollaboratorPrivilegeLevel(
        ctx.project._id,
        ctx.userId,
        'readAndWrite'
      )
    })
  })

  describe('requestAccess', function () {
    it('rebuilds the array via an aggregation pipeline and reports isNew=true', async function (ctx) {
      stubProjectQuery(
        ctx,
        'findOneAndUpdate',
        { _id: ctx.project._id, editAccessRequests: [] },
        { _id: ctx.project._id },
        sinon.match(update => {
          // pipeline update: [{ $set: { editAccessRequests: { $concatArrays: [...] } } }]
          const stage = Array.isArray(update) && update[0]?.$set
          const concat = stage?.editAccessRequests?.$concatArrays
          const filter = concat?.[0]?.$filter
          const appended = concat?.[1]?.[0]
          return (
            // the entry is stored as an ObjectId (not a session string) so
            // later $pulls match — compare by value
            filter?.cond?.$ne?.[1] instanceof ObjectId &&
            filter.cond.$ne[1].equals(ctx.userId) &&
            appended &&
            appended.userId instanceof ObjectId &&
            appended.userId.equals(ctx.userId) &&
            appended.privilegeLevel === 'readAndWrite' &&
            appended.requestedAt instanceof Date
          )
        }),
        sinon.match({ returnDocument: 'before' })
      )
      const result = await ctx.CollaboratorsHandler.promises.requestAccess(
        ctx.project._id,
        ctx.userId,
        'readAndWrite'
      )
      expect(result).to.deep.equal({ isNew: true })
    })

    it('reports the workspace when the project is in one', async function (ctx) {
      const workspaceId = new ObjectId()
      stubProjectQuery(
        ctx,
        'findOneAndUpdate',
        {
          _id: ctx.project._id,
          editAccessRequests: [],
          workspace_ref: workspaceId,
        },
        { _id: ctx.project._id },
        sinon.match.any,
        sinon.match({
          projection: sinon.match({ workspace_ref: 1 }),
        })
      )
      const result = await ctx.CollaboratorsHandler.promises.requestAccess(
        ctx.project._id,
        ctx.userId,
        'readAndWrite'
      )
      expect(result).to.deep.equal({
        isNew: true,
        workspaceId: workspaceId.toString(),
      })
    })

    it('reports isNew=false when the user already had a request', async function (ctx) {
      stubProjectQuery(ctx, 'findOneAndUpdate', {
        _id: ctx.project._id,
        editAccessRequests: [
          { userId: ctx.userId, privilegeLevel: 'readAndWrite' },
        ],
      })
      const result = await ctx.CollaboratorsHandler.promises.requestAccess(
        ctx.project._id,
        ctx.userId,
        'review'
      )
      expect(result).to.deep.equal({ isNew: false })
    })

    it('reports isNew=false when the project was not found', async function (ctx) {
      stubProjectQuery(ctx, 'findOneAndUpdate', null)
      const result = await ctx.CollaboratorsHandler.promises.requestAccess(
        ctx.project._id,
        ctx.userId,
        'readAndWrite'
      )
      expect(result).to.deep.equal({ isNew: false })
    })

    it('rejects unsupported privilege levels', async function (ctx) {
      await expect(
        ctx.CollaboratorsHandler.promises.requestAccess(
          ctx.project._id,
          ctx.userId,
          'readOnly'
        )
      ).to.be.rejected
      await expect(
        ctx.CollaboratorsHandler.promises.requestAccess(
          ctx.project._id,
          ctx.userId,
          'owner'
        )
      ).to.be.rejected
    })
  })

  describe('transferProjects (fork admin workflow)', function () {
    it('updates project refs and flushes each transferred project', async function (ctx) {
      const fromUserId = new ObjectId()
      const toUserId = new ObjectId()
      const project = { _id: new ObjectId() }

      stubProjectQuery(ctx, 'find', [project])
      const updateMany = ensureProjectMethodStub(ctx, 'updateMany')
      updateMany.returns({ exec: sinon.stub().resolves() })

      await ctx.CollaboratorsHandler.promises.transferProjects(
        fromUserId,
        toUserId
      )

      expect(updateMany).to.have.been.called
      expect(
        ctx.TpdsProjectFlusher.promises.flushProjectToTpds
      ).to.have.been.calledWith(project._id)
    })
  })

  describe('removeAccessRequest', function () {
    it('pulls the entry and reports the removed level from the pre-image', async function (ctx) {
      stubProjectQuery(
        ctx,
        'findOneAndUpdate',
        {
          _id: ctx.project._id,
          editAccessRequests: [
            { userId: ctx.userId, privilegeLevel: 'review' },
          ],
        },
        { _id: ctx.project._id },
        { $pull: { editAccessRequests: { userId: ctx.userId } } },
        sinon.match({ returnDocument: 'before' })
      )
      const result =
        await ctx.CollaboratorsHandler.promises.removeAccessRequest(
          ctx.project._id,
          ctx.userId
        )
      expect(result).to.deep.equal({ removed: true, privilegeLevel: 'review' })
    })

    it('reports removed=false when the user had no pending request', async function (ctx) {
      stubProjectQuery(ctx, 'findOneAndUpdate', {
        _id: ctx.project._id,
        editAccessRequests: [],
      })
      const result =
        await ctx.CollaboratorsHandler.promises.removeAccessRequest(
          ctx.project._id,
          ctx.userId
        )
      expect(result).to.deep.equal({
        removed: false,
        privilegeLevel: undefined,
      })
    })
  })
})
