import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import sinon from 'sinon'
import tk from 'timekeeper'
import moment from 'moment'
import { Project } from '../../../../app/src/models/Project.mjs'
import { DeletedProject } from '../../../../app/src/models/DeletedProject.mjs'
import mongodb from 'mongodb-legacy'
import Errors from '../../../../app/src/Features/Errors/Errors.js'
const modulePath = '../../../../app/src/Features/Project/ProjectDeleter'

const { ObjectId, ReadPreference } = mongodb
vi.mock('../../../../app/src/Features/Errors/Errors.js', () =>
  vi.importActual('../../../../app/src/Features/Errors/Errors.js')
)

function ensureModelMethodStub(ctx, storeKey, Model, method) {
  ctx[storeKey] ??= {}
  if (!ctx[storeKey][method]) {
    ctx[storeKey][method] = sinon.stub(Model, method)
  }
  return ctx[storeKey][method]
}

function registerModelAssertion(ctx, assertion) {
  ctx.modelAssertions ??= []
  ctx.modelAssertions.push(assertion)
}

function stubModelQuery(ctx, storeKey, Model, method, resolvedValue, ...args) {
  const methodStub = ensureModelMethodStub(ctx, storeKey, Model, method)
  const execStub = sinon.stub().resolves(resolvedValue)
  const configuredStub =
    args.length > 0 ? methodStub.withArgs(...args) : methodStub
  configuredStub.returns({ exec: execStub })
  registerModelAssertion(ctx, () => expect(methodStub).to.have.been.called)
  registerModelAssertion(ctx, () => expect(execStub).to.have.been.called)
  return { methodStub, execStub }
}

function stubModelDirect(ctx, storeKey, Model, method, resolvedValue, ...args) {
  const methodStub = ensureModelMethodStub(ctx, storeKey, Model, method)
  const configuredStub =
    args.length > 0 ? methodStub.withArgs(...args) : methodStub
  configuredStub.resolves(resolvedValue)
  registerModelAssertion(ctx, () => expect(methodStub).to.have.been.called)
  return { methodStub }
}

function stubModelLimitRead(
  ctx,
  storeKey,
  Model,
  method,
  resolvedValue,
  ...args
) {
  const methodStub = ensureModelMethodStub(ctx, storeKey, Model, method)
  const readStub = sinon.stub().resolves(resolvedValue)
  const limitStub = sinon.stub().returns({ read: readStub })
  const configuredStub =
    args.length > 0 ? methodStub.withArgs(...args) : methodStub
  configuredStub.returns({ limit: limitStub })
  registerModelAssertion(ctx, () => expect(methodStub).to.have.been.called)
  registerModelAssertion(ctx, () => expect(limitStub).to.have.been.called)
  registerModelAssertion(ctx, () => expect(readStub).to.have.been.called)
  return { methodStub, limitStub, readStub }
}

describe('ProjectDeleter', function () {
  beforeEach(async function (ctx) {
    tk.freeze(Date.now())
    ctx.ip = '192.170.18.1'
    ctx.project = dummyProject()

    ctx.settings = {
      shuttingDown: false,
      projectHardDeletionDelay: 1000 * 60 * 60 * 24 * 90, // 90 days
    }
    vi.doMock('@overleaf/settings', () => ({ default: ctx.settings }))
    ctx.user = {
      _id: '588f3ddae8ebc1bac07c9fa4',
      first_name: 'bjkdsjfk',
      features: {},
    }

    ctx.doc = {
      _id: '5bd975f54f62e803cb8a8fec',
      lines: ['a bunch of lines', 'for a sunny day', 'in London town'],
      ranges: {},
      project_id: '5cf9270b4eff6e186cf8b05e',
    }

    ctx.deletedProjects = [
      {
        _id: '5cf7f145c1401f0ca0eb1aaa',
        deleterData: {
          _id: '5cf7f145c1401f0ca0eb1aac',
          deletedAt: moment().subtract(95, 'days').toDate(),
          deleterId: '588f3ddae8ebc1bac07c9fa4',
          deleterIpAddress: '172.19.0.1',
          deletedProjectId: '5cf9270b4eff6e186cf8b05e',
          deletedProjectOwnerId: ctx.user._id,
        },
        project: {
          _id: '5cf9270b4eff6e186cf8b05e',
          overleaf: {
            history: {
              id: new ObjectId(),
            },
          },
        },
      },
      {
        _id: '5cf8eb11c1401f0ca0eb1ad7',
        deleterData: {
          _id: '5b74360c0fbe57011ae9938f',
          deletedAt: moment().subtract(95, 'days').toDate(),
          deleterId: '588f3ddae8ebc1bac07c9fa4',
          deleterIpAddress: '172.20.0.1',
          deletedProjectId: '5cf8f95a0c87371362c23919',
        },
        project: {
          _id: '5cf8f95a0c87371362c23919',
        },
      },
    ]

    ctx.DocumentUpdaterHandler = {
      promises: {
        flushProjectToMongoAndDelete: sinon.stub().resolves(),
      },
    }
    ctx.EditorRealTimeController = {
      emitToRoom: sinon.stub(),
    }
    ctx.TagsHandler = {
      promises: {
        removeProjectFromAllTags: sinon.stub().resolves(),
      },
    }
    ctx.CollaboratorsHandler = {
      promises: {
        removeUserFromAllProjects: sinon.stub().resolves(),
      },
    }
    ctx.CollaboratorsGetter = {
      promises: {
        getMemberIds: sinon
          .stub()
          .withArgs(ctx.project._id)
          .resolves(['member-id-1', 'member-id-2']),
      },
    }

    ctx.ProjectDetailsHandler = {
      promises: {
        generateUniqueName: sinon.stub().resolves(ctx.project.name),
      },
    }

    ctx.db = {
      projects: {
        insertOne: sinon.stub().resolves(),
      },
    }

    ctx.DocstoreManager = {
      promises: {
        archiveProject: sinon.stub().resolves(),
        destroyProject: sinon.stub().resolves(),
      },
    }
    ctx.HistoryManager = {
      promises: {
        deleteProject: sinon.stub().resolves(),
      },
    }

    ctx.Features = {
      hasFeature: sinon.stub().returns(true),
    }
    ctx.ChatApiHandler = {
      promises: {
        destroyProject: sinon.stub().resolves(),
      },
    }
    ctx.ProjectAuditLogEntry = {
      deleteMany: sinon.stub().returns({ exec: sinon.stub().resolves() }),
    }

    ctx.Modules = {
      promises: { hooks: { fire: sinon.stub().resolves() } },
    }
    ctx.session = {
      withTransaction: sinon.stub().callsFake(callback => callback()),
      endSession: sinon.stub().resolves(),
    }
    ctx.startSession = sinon.stub().resolves(ctx.session)
    vi.doMock('../../../../app/src/infrastructure/Mongoose.mjs', () => ({
      default: { startSession: ctx.startSession },
    }))

    vi.doMock('../../../../app/src/infrastructure/Modules', () => ({
      default: ctx.Modules,
    }))

    vi.doMock('../../../../app/src/infrastructure/Features', () => ({
      default: ctx.Features,
    }))

    vi.doMock(
      '../../../../app/src/Features/Editor/EditorRealTimeController',
      () => ({
        default: ctx.EditorRealTimeController,
      })
    )

    vi.doMock('../../../../app/src/models/Project', () => ({
      Project,
    }))

    vi.doMock('../../../../app/src/models/DeletedProject', () => ({
      DeletedProject,
    }))

    vi.doMock(
      '../../../../app/src/Features/DocumentUpdater/DocumentUpdaterHandler',
      () => ({
        default: ctx.DocumentUpdaterHandler,
      })
    )

    vi.doMock('../../../../app/src/Features/Tags/TagsHandler', () => ({
      default: ctx.TagsHandler,
    }))

    vi.doMock('../../../../app/src/Features/Chat/ChatApiHandler', () => ({
      default: ctx.ChatApiHandler,
    }))

    vi.doMock(
      '../../../../app/src/Features/Collaborators/CollaboratorsHandler',
      () => ({
        default: ctx.CollaboratorsHandler,
      })
    )

    vi.doMock(
      '../../../../app/src/Features/Collaborators/CollaboratorsGetter',
      () => ({
        default: ctx.CollaboratorsGetter,
      })
    )

    vi.doMock('../../../../app/src/Features/Docstore/DocstoreManager', () => ({
      default: ctx.DocstoreManager,
    }))

    vi.doMock(
      '../../../../app/src/Features/Project/ProjectDetailsHandler',
      () => ({
        default: ctx.ProjectDetailsHandler,
      })
    )

    vi.doMock('../../../../app/src/infrastructure/mongodb', () => ({
      db: ctx.db,
      ObjectId,
      READ_PREFERENCE_SECONDARY: ReadPreference.secondaryPreferred.mode,
    }))

    vi.doMock('../../../../app/src/Features/History/HistoryManager', () => ({
      default: ctx.HistoryManager,
    }))

    vi.doMock('../../../../app/src/models/ProjectAuditLogEntry', () => ({
      ProjectAuditLogEntry: ctx.ProjectAuditLogEntry,
    }))

    ctx.ProjectDeleter = (await import(modulePath)).default
  })

  afterEach(function (ctx) {
    tk.reset()
    ctx.modelAssertions?.forEach(assertion => assertion())
  })

  describe('mark as deleted by external source', function () {
    beforeEach(function (ctx) {
      stubModelQuery(
        ctx,
        'projectStubs',
        Project,
        'updateOne',
        undefined,
        { _id: ctx.project._id },
        { deletedByExternalDataSource: true }
      )
    })

    it('should update the project with the flag set to true', async function (ctx) {
      await ctx.ProjectDeleter.promises.markAsDeletedByExternalSource(
        ctx.project._id
      )
    })

    it('should tell the editor controler so users are notified', async function (ctx) {
      await ctx.ProjectDeleter.promises.markAsDeletedByExternalSource(
        ctx.project._id
      )
      expect(ctx.EditorRealTimeController.emitToRoom).to.have.been.calledWith(
        ctx.project._id,
        'projectRenamedOrDeletedByExternalSource'
      )
    })
  })

  describe('unmarkAsDeletedByExternalSource', function () {
    beforeEach(async function (ctx) {
      stubModelQuery(
        ctx,
        'projectStubs',
        Project,
        'updateOne',
        undefined,
        { _id: ctx.project._id },
        { deletedByExternalDataSource: false }
      )
      await ctx.ProjectDeleter.promises.unmarkAsDeletedByExternalSource(
        ctx.project._id
      )
    })

    it('should remove the flag from the project', function () {})
  })

  describe('deleteUsersProjects', function () {
    beforeEach(function (ctx) {
      ctx.projects = [dummyProject(), dummyProject()]
      stubModelQuery(ctx, 'projectStubs', Project, 'find', ctx.projects, {
        owner_ref: ctx.user._id,
      })
      for (const project of ctx.projects) {
        stubModelQuery(ctx, 'projectStubs', Project, 'findOne', project, {
          _id: project._id,
        })
        stubModelQuery(ctx, 'projectStubs', Project, 'deleteOne', undefined, {
          _id: project._id,
        })
        stubModelDirect(
          ctx,
          'deletedProjectStubs',
          DeletedProject,
          'updateOne',
          undefined,
          { 'deleterData.deletedProjectId': project._id },
          {
            project,
            deleterData: sinon.match.has('deletedReason', 'account-deletion'),
          },
          { upsert: true }
        )
      }
    })

    it('should delete all projects owned by the user', async function (ctx) {
      await ctx.ProjectDeleter.promises.deleteUsersProjects(ctx.user._id)
    })

    it('should remove any collaboration from this user', async function (ctx) {
      await ctx.ProjectDeleter.promises.deleteUsersProjects(ctx.user._id)
      sinon.assert.calledWith(
        ctx.CollaboratorsHandler.promises.removeUserFromAllProjects,
        ctx.user._id
      )
      sinon.assert.calledOnce(
        ctx.CollaboratorsHandler.promises.removeUserFromAllProjects
      )
    })
  })

  describe('deleteProject', function () {
    describe('managed project soft deletion', function () {
      beforeEach(function (ctx) {
        ctx.subscriptionId = new ObjectId()
        stubModelDirect(ctx, 'deletedProjectStubs', DeletedProject, 'updateOne')
        ctx.deleteExec = stubModelQuery(
          ctx,
          'projectStubs',
          Project,
          'deleteOne',
          { deletedCount: 1 }
        ).execStub
        ctx.options = {
          verify_delete: true,
          subscriptionId: ctx.subscriptionId,
          deletionBatchId: 'attempt-123',
        }
      })

      it('adds soft deletion audit log in the same transaction as project deletion', async function (ctx) {
        await ctx.ProjectDeleter.promises.deleteProject(
          ctx.project._id,
          ctx.options
        )
        sinon.assert.calledWithExactly(
          ctx.projectStubs.deleteOne,
          { _id: ctx.project._id },
          { session: ctx.session }
        )
        sinon.assert.calledWithExactly(
          ctx.Modules.promises.hooks.fire,
          'addGroupAuditLogEntry',
          {
            groupId: ctx.subscriptionId,
            operation: 'managed-project-soft-deleted',
            timestamp: new Date(),
            info: { entityId: ctx.project._id, deletionBatchId: 'attempt-123' },
          },
          ctx.session
        )
        sinon.assert.calledOnce(ctx.session.endSession)
      })

      it('throws when adding the soft deletion audit log fails and closes the database session', async function (ctx) {
        ctx.Modules.promises.hooks.fire
          .withArgs('addGroupAuditLogEntry')
          .rejects(new Error('audit unavailable'))
        await expect(
          ctx.ProjectDeleter.promises.deleteProject(
            ctx.project._id,
            ctx.options
          )
        ).to.be.rejectedWith('audit unavailable')
        sinon.assert.calledOnce(ctx.session.endSession)
      })

      it('does not add a soft deletion audit log when no project was deleted', async function (ctx) {
        ctx.deleteExec.resolves({ deletedCount: 0 })
        await ctx.ProjectDeleter.promises.deleteProject(
          ctx.project._id,
          ctx.options
        )
        sinon.assert.neverCalledWith(
          ctx.Modules.promises.hooks.fire,
          'addGroupAuditLogEntry'
        )
      })

      it('does not add a soft deletion audit log when project deletion fails', async function (ctx) {
        ctx.deleteExec.rejects(new Error('deletion failed'))
        await expect(
          ctx.ProjectDeleter.promises.deleteProject(
            ctx.project._id,
            ctx.options
          )
        ).to.be.rejectedWith('deletion failed')
        sinon.assert.neverCalledWith(
          ctx.Modules.promises.hooks.fire,
          'addGroupAuditLogEntry'
        )
        sinon.assert.calledOnce(ctx.session.endSession)
      })
    })

    beforeEach(function (ctx) {
      ctx.deleterData = {
        deletedAt: new Date(),
        deletedProjectId: ctx.project._id,
        deletedProjectOwnerId: ctx.project.owner_ref,
        deletedProjectCollaboratorIds: ctx.project.collaberator_refs,
        deletedProjectReadOnlyIds: ctx.project.readOnly_refs,
        deletedProjectReviewerIds: ctx.project.reviewer_refs,
        deletedProjectReadWriteTokenAccessIds:
          ctx.project.tokenAccessReadAndWrite_refs,
        deletedProjectReadOnlyTokenAccessIds:
          ctx.project.tokenAccessReadOnly_refs,
        deletedProjectReadWriteToken: ctx.project.tokens.readAndWrite,
        deletedProjectReadOnlyToken: ctx.project.tokens.readOnly,
        deletedProjectOverleafId: ctx.project.overleaf.id,
        deletedProjectOverleafHistoryId: ctx.project.overleaf.history.id,
        deletedProjectLastUpdatedAt: ctx.project.lastUpdated,
      }

      stubModelQuery(ctx, 'projectStubs', Project, 'findOne', ctx.project, {
        _id: ctx.project._id,
      })
    })

    it('should save a DeletedProject with additional deleterData', async function (ctx) {
      ctx.deleterData.deleterIpAddress = ctx.ip
      ctx.deleterData.deleterId = ctx.user._id
      ctx.deleterData.deletedReason = 'user'

      stubModelQuery(ctx, 'projectStubs', Project, 'deleteOne', undefined, {
        _id: ctx.project._id,
      })
      stubModelDirect(
        ctx,
        'deletedProjectStubs',
        DeletedProject,
        'updateOne',
        undefined,
        { 'deleterData.deletedProjectId': ctx.project._id },
        {
          project: ctx.project,
          deleterData: ctx.deleterData,
        },
        { upsert: true }
      )

      await ctx.ProjectDeleter.promises.deleteProject(ctx.project._id, {
        deleterUser: ctx.user,
        ipAddress: ctx.ip,
        deletedReason: 'user',
      })
    })

    it('should flushProjectToMongoAndDelete in doc updater', async function (ctx) {
      stubModelQuery(ctx, 'projectStubs', Project, 'deleteOne', undefined, {
        _id: ctx.project._id,
      })
      stubModelDirect(
        ctx,
        'deletedProjectStubs',
        DeletedProject,
        'updateOne',
        undefined
      )

      await ctx.ProjectDeleter.promises.deleteProject(ctx.project._id, {
        deleterUser: ctx.user,
        ipAddress: ctx.ip,
      })
      ctx.DocumentUpdaterHandler.promises.flushProjectToMongoAndDelete
        .calledWith(ctx.project._id)
        .should.equal(true)
    })

    it('should flush docs out of mongo', async function (ctx) {
      stubModelQuery(ctx, 'projectStubs', Project, 'deleteOne', undefined, {
        _id: ctx.project._id,
      })
      stubModelDirect(
        ctx,
        'deletedProjectStubs',
        DeletedProject,
        'updateOne',
        undefined
      )
      await ctx.ProjectDeleter.promises.deleteProject(ctx.project._id, {
        deleterUser: ctx.user,
        ipAddress: ctx.ip,
      })
      expect(
        ctx.DocstoreManager.promises.archiveProject
      ).to.have.been.calledWith(ctx.project._id)
    })

    it('should flush docs out of mongo and ignore errors', async function (ctx) {
      stubModelQuery(ctx, 'projectStubs', Project, 'deleteOne', undefined, {
        _id: ctx.project._id,
      })
      stubModelDirect(
        ctx,
        'deletedProjectStubs',
        DeletedProject,
        'updateOne',
        undefined
      )
      ctx.DocstoreManager.promises.archiveProject.rejects(new Error('foo'))
      await ctx.ProjectDeleter.promises.deleteProject(ctx.project._id, {
        deleterUser: ctx.user,
        ipAddress: ctx.ip,
      })
    })

    it('should removeProjectFromAllTags', async function (ctx) {
      stubModelQuery(ctx, 'projectStubs', Project, 'deleteOne', undefined, {
        _id: ctx.project._id,
      })
      stubModelDirect(
        ctx,
        'deletedProjectStubs',
        DeletedProject,
        'updateOne',
        undefined
      )

      await ctx.ProjectDeleter.promises.deleteProject(ctx.project._id)
      sinon.assert.calledWith(
        ctx.TagsHandler.promises.removeProjectFromAllTags,
        'member-id-1',
        ctx.project._id
      )
      sinon.assert.calledWith(
        ctx.TagsHandler.promises.removeProjectFromAllTags,
        'member-id-2',
        ctx.project._id
      )
    })

    it('should remove the project from Mongo', async function (ctx) {
      stubModelQuery(ctx, 'projectStubs', Project, 'deleteOne', undefined, {
        _id: ctx.project._id,
      })
      stubModelDirect(
        ctx,
        'deletedProjectStubs',
        DeletedProject,
        'updateOne',
        undefined
      )

      await ctx.ProjectDeleter.promises.deleteProject(ctx.project._id)
    })

    it('should fire the projectDeleted hook', async function (ctx) {
      stubModelQuery(ctx, 'projectStubs', Project, 'deleteOne', undefined, {
        _id: ctx.project._id,
      })
      stubModelDirect(
        ctx,
        'deletedProjectStubs',
        DeletedProject,
        'updateOne',
        undefined
      )

      await ctx.ProjectDeleter.promises.deleteProject(ctx.project._id)
      sinon.assert.calledWith(
        ctx.Modules.promises.hooks.fire,
        'projectDeleted',
        ctx.project._id.toString()
      )
    })
  })

  describe('expireDeletedProjectsAfterDuration', function () {
    beforeEach(async function (ctx) {
      for (const deletedProject of ctx.deletedProjects) {
        stubModelQuery(
          ctx,
          'projectStubs',
          Project,
          'findById',
          null,
          deletedProject.deleterData.deletedProjectId
        )
      }
      stubModelLimitRead(
        ctx,
        'deletedProjectStubs',
        DeletedProject,
        'find',
        ctx.deletedProjects,
        {
          'deleterData.deletedAt': {
            $lt: new Date(moment().subtract(90, 'days')),
          },
          'deleterData.verify_delete': { $ne: true },
          project: {
            $type: 'object',
          },
        },
        { 'deleterData.deletedProjectId': 1 }
      )

      for (const deletedProject of ctx.deletedProjects) {
        stubModelQuery(
          ctx,
          'deletedProjectStubs',
          DeletedProject,
          'findOne',
          deletedProject,
          {
            'deleterData.deletedProjectId': deletedProject.project._id,
          }
        )
        stubModelQuery(
          ctx,
          'deletedProjectStubs',
          DeletedProject,
          'updateOne',
          undefined,
          {
            _id: deletedProject._id,
          },
          {
            $set: {
              'deleterData.deleterIpAddress': null,
              'deleterData.expiredAt': sinon.match.instanceOf(Date),
              project: null,
            },
          }
        )
      }

      await ctx.ProjectDeleter.promises.expireDeletedProjectsAfterDuration()
    })

    it('should expire projects older than 90 days but not marked for verification', function (ctx) {
      expect(ctx.DocstoreManager.promises.destroyProject).to.have.been.called
    })
  })

  describe('expireDeletedProjectsAfterDuration when graceful shutdown is in progress', function () {
    beforeEach(async function (ctx) {
      ctx.settings.shuttingDown = true

      ctx.deletedProjectFindStub = sinon.stub(DeletedProject, 'find')
      ctx.deletedProjectFindReadStub = sinon
        .stub()
        .resolves(ctx.deletedProjects)

      ctx.deletedProjectFindLimitStub = sinon.stub().returns({
        read: ctx.deletedProjectFindReadStub,
      })
      ctx.deletedProjectFindStub
        .withArgs(
          {
            'deleterData.deletedAt': {
              $lt: new Date(moment().subtract(90, 'days')),
            },
            'deleterData.verify_delete': { $ne: true },
            project: {
              $type: 'object',
            },
          },
          { 'deleterData.deletedProjectId': 1 }
        )
        .returns({ limit: ctx.deletedProjectFindLimitStub })

      ctx.projectFindByIdStub = sinon.stub(Project, 'findById')
      ctx.projectFindByIdExecStubs = []
      ctx.deletedProjectFindOneStub = sinon.stub(DeletedProject, 'findOne')
      ctx.deletedProjectFindOneExecStubs = []
      ctx.deletedProjectUpdateOneStub = sinon.stub(DeletedProject, 'updateOne')
      ctx.deletedProjectUpdateOneExecStubs = []

      for (const deletedProject of ctx.deletedProjects) {
        const findByIdExecStub = sinon.stub().resolves(null)
        ctx.projectFindByIdExecStubs.push(findByIdExecStub)
        ctx.projectFindByIdStub
          .withArgs(deletedProject.deleterData.deletedProjectId)
          .returns({ exec: findByIdExecStub })

        const findOneExecStub = sinon.stub().resolves(deletedProject)
        ctx.deletedProjectFindOneExecStubs.push(findOneExecStub)
        ctx.deletedProjectFindOneStub
          .withArgs({
            'deleterData.deletedProjectId': deletedProject.project._id,
          })
          .returns({ exec: findOneExecStub })

        const updateOneExecStub = sinon.stub().resolves()
        ctx.deletedProjectUpdateOneExecStubs.push(updateOneExecStub)
        ctx.deletedProjectUpdateOneStub
          .withArgs(
            {
              _id: deletedProject._id,
            },
            {
              $set: {
                'deleterData.deleterIpAddress': null,
                'deleterData.expiredAt': sinon.match.instanceOf(Date),
                project: null,
              },
            }
          )
          .returns({ exec: updateOneExecStub })
      }

      await ctx.ProjectDeleter.promises.expireDeletedProjectsAfterDuration()
    })

    it('should stop processing after the first project deletion', function (ctx) {
      expect(ctx.deletedProjectFindStub).to.have.been.calledOnce
      expect(ctx.deletedProjectFindLimitStub).to.have.been.calledOnce
      expect(ctx.deletedProjectFindReadStub).to.have.been.calledOnce
      expect(ctx.projectFindByIdStub.callCount).to.equal(1)
      expect(ctx.deletedProjectFindOneStub.callCount).to.equal(1)
      expect(ctx.deletedProjectUpdateOneStub.callCount).to.equal(1)
      expect(ctx.DocstoreManager.promises.destroyProject).to.have.been
        .calledOnce
    })

    it('should log a warning about the early termination due to graceful shutdown', function (ctx) {
      expect(ctx.logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          projectCount: ctx.deletedProjects.length,
          processedCount: 1,
        }),
        'graceful shutdown in progress, stopping batch of deleted projects early'
      )
    })
  })

  describe('expireDeletedProject', function () {
    describe('managed project hard deletion', function () {
      beforeEach(function (ctx) {
        ctx.deletedProject = ctx.deletedProjects[0]
        ctx.deletedProject.deleterData.verify_delete = true
        ctx.subscriptionId = new ObjectId()
        ctx.deletedProject.deleterData.subscriptionId = ctx.subscriptionId
        ctx.projectId = ctx.deletedProject.project._id
        stubModelQuery(ctx, 'projectStubs', Project, 'findById', null)
        stubModelQuery(
          ctx,
          'deletedProjectStubs',
          DeletedProject,
          'findOne',
          ctx.deletedProject
        )
        ctx.expireExec = stubModelQuery(
          ctx,
          'deletedProjectStubs',
          DeletedProject,
          'updateOne',
          { matchedCount: 1 }
        ).execStub
      })

      it('removes project audit logs outside the transaction and adds the hard deletion audit log with stored project data removal', async function (ctx) {
        const completed =
          await ctx.ProjectDeleter.promises.expireDeletedProject(ctx.projectId)
        expect(completed).to.equal(true)
        sinon.assert.calledWithExactly(
          ctx.deletedProjectStubs.updateOne,
          {
            _id: ctx.deletedProject._id,
            'deleterData.expiredAt': null,
            project: { $type: 'object' },
          },
          {
            $set: {
              'deleterData.deleterIpAddress': null,
              'deleterData.expiredAt': new Date(),
              project: null,
            },
          },
          { session: ctx.session }
        )
        sinon.assert.calledWithExactly(ctx.ProjectAuditLogEntry.deleteMany, {
          projectId: ctx.projectId,
        })
        sinon.assert.calledWithExactly(
          ctx.Modules.promises.hooks.fire,
          'addGroupAuditLogEntry',
          {
            groupId: ctx.subscriptionId,
            operation: 'managed-project-hard-deleted',
            timestamp: new Date(),
            info: { entityId: ctx.projectId },
          },
          ctx.session
        )
        sinon.assert.calledOnce(ctx.session.endSession)
      })

      it('throws when adding the hard deletion audit log fails and closes the database session', async function (ctx) {
        ctx.Modules.promises.hooks.fire
          .withArgs('addGroupAuditLogEntry')
          .rejects(new Error('audit unavailable'))
        await expect(
          ctx.ProjectDeleter.promises.expireDeletedProject(ctx.projectId)
        ).to.be.rejectedWith('audit unavailable')
        sinon.assert.calledOnce(ctx.session.endSession)
      })

      it('does not add another hard deletion audit log when the project was already hard deleted', async function (ctx) {
        ctx.expireExec.resolves({ matchedCount: 0 })
        expect(
          await ctx.ProjectDeleter.promises.expireDeletedProject(ctx.projectId)
        ).to.equal(false)
        sinon.assert.neverCalledWith(
          ctx.Modules.promises.hooks.fire,
          'addGroupAuditLogEntry'
        )
        sinon.assert.calledOnceWithExactly(
          ctx.ProjectAuditLogEntry.deleteMany,
          { projectId: ctx.projectId }
        )
      })

      it('does not add a hard deletion audit log when removing stored project data fails', async function (ctx) {
        ctx.expireExec.rejects(new Error('redaction failed'))
        await expect(
          ctx.ProjectDeleter.promises.expireDeletedProject(ctx.projectId)
        ).to.be.rejectedWith('redaction failed')
        sinon.assert.neverCalledWith(
          ctx.Modules.promises.hooks.fire,
          'addGroupAuditLogEntry'
        )
        sinon.assert.calledOnce(ctx.session.endSession)
      })
    })

    describe('on an inactive project', function () {
      beforeEach(async function (ctx) {
        stubModelQuery(
          ctx,
          'projectStubs',
          Project,
          'findById',
          null,
          ctx.deletedProjects[0].deleterData.deletedProjectId
        )
        stubModelQuery(
          ctx,
          'deletedProjectStubs',
          DeletedProject,
          'updateOne',
          undefined,
          {
            _id: ctx.deletedProjects[0]._id,
          },
          {
            $set: {
              'deleterData.deleterIpAddress': null,
              'deleterData.expiredAt': new Date(),
              project: null,
            },
          }
        )

        stubModelQuery(
          ctx,
          'deletedProjectStubs',
          DeletedProject,
          'findOne',
          ctx.deletedProjects[0],
          {
            'deleterData.deletedProjectId': ctx.deletedProjects[0].project._id,
          }
        )

        await ctx.ProjectDeleter.promises.expireDeletedProject(
          ctx.deletedProjects[0].project._id
        )
      })

      it('should find the specified deletedProject and remove its project and ip address', function () {})

      it('should destroy the docs in docstore', function (ctx) {
        expect(
          ctx.DocstoreManager.promises.destroyProject
        ).to.have.been.calledWith(ctx.deletedProjects[0].project._id)
      })

      it('should delete the project in history', function (ctx) {
        expect(
          ctx.HistoryManager.promises.deleteProject
        ).to.have.been.calledWith(
          ctx.deletedProjects[0].project._id,
          ctx.deletedProjects[0].project.overleaf.history.id
        )
      })

      it('should destroy the chat threads and messages', function (ctx) {
        expect(
          ctx.ChatApiHandler.promises.destroyProject
        ).to.have.been.calledWith(ctx.deletedProjects[0].project._id)
      })

      it('removes the project audit logs during hard deletion', async function (ctx) {
        expect(ctx.ProjectAuditLogEntry.deleteMany).to.have.been.calledWith({
          projectId: ctx.deletedProjects[0].project._id,
        })
      })

      it('should log a completed deletion', async function (ctx) {
        expect(ctx.logger.info).toHaveBeenCalledWith(
          {
            projectId: ctx.deletedProjects[0].project._id,
            userId: ctx.user._id,
          },
          'expired deleted project successfully'
        )
      })
    })

    describe('on an active project (from an incomplete delete)', function () {
      beforeEach(async function (ctx) {
        stubModelQuery(
          ctx,
          'projectStubs',
          Project,
          'findById',
          ctx.deletedProjects[0].project,
          ctx.deletedProjects[0].deleterData.deletedProjectId
        )
        stubModelDirect(
          ctx,
          'deletedProjectStubs',
          DeletedProject,
          'deleteOne',
          undefined,
          {
            'deleterData.deletedProjectId': ctx.deletedProjects[0].project._id,
          }
        )
        await ctx.ProjectDeleter.promises.expireDeletedProject(
          ctx.deletedProjects[0].project._id
        )
      })

      it('should delete the spurious deleted project record', function () {})

      it('should not destroy the docs in docstore', function (ctx) {
        expect(ctx.DocstoreManager.promises.destroyProject).to.not.have.been
          .called
      })

      it('should not delete the project in history', function (ctx) {
        expect(ctx.HistoryManager.promises.deleteProject).to.not.have.been
          .called
      })

      it('should not destroy the chat threads and messages', function (ctx) {
        expect(ctx.ChatApiHandler.promises.destroyProject).to.not.have.been
          .called
      })
    })
  })

  describe('archiveProject', function () {
    beforeEach(function (ctx) {
      stubModelDirect(
        ctx,
        'projectStubs',
        Project,
        'updateOne',
        undefined,
        { _id: ctx.project._id },
        {
          $addToSet: { archived: new ObjectId(ctx.user._id) },
          $pull: { trashed: new ObjectId(ctx.user._id) },
        }
      )
    })

    it('should update the project', async function (ctx) {
      await ctx.ProjectDeleter.promises.archiveProject(
        ctx.project._id,
        ctx.user._id
      )
    })
  })

  describe('unarchiveProject', function () {
    beforeEach(function (ctx) {
      stubModelDirect(
        ctx,
        'projectStubs',
        Project,
        'updateOne',
        undefined,
        { _id: ctx.project._id },
        { $pull: { archived: new ObjectId(ctx.user._id) } }
      )
    })

    it('should update the project', async function (ctx) {
      await ctx.ProjectDeleter.promises.unarchiveProject(
        ctx.project._id,
        ctx.user._id
      )
    })
  })

  describe('trashProject', function () {
    beforeEach(function (ctx) {
      stubModelDirect(
        ctx,
        'projectStubs',
        Project,
        'updateOne',
        undefined,
        { _id: ctx.project._id },
        {
          $addToSet: { trashed: new ObjectId(ctx.user._id) },
          $pull: { archived: new ObjectId(ctx.user._id) },
        }
      )
    })

    it('should update the project', async function (ctx) {
      await ctx.ProjectDeleter.promises.trashProject(
        ctx.project._id,
        ctx.user._id
      )
    })
  })

  describe('untrashProject', function () {
    beforeEach(function (ctx) {
      stubModelDirect(
        ctx,
        'projectStubs',
        Project,
        'updateOne',
        undefined,
        { _id: ctx.project._id },
        { $pull: { trashed: new ObjectId(ctx.user._id) } }
      )
    })

    it('should update the project', async function (ctx) {
      await ctx.ProjectDeleter.promises.untrashProject(
        ctx.project._id,
        ctx.user._id
      )
    })
  })

  describe('restoreProject', function () {
    beforeEach(function (ctx) {
      stubModelQuery(
        ctx,
        'projectStubs',
        Project,
        'updateOne',
        undefined,
        {
          _id: ctx.project._id,
        },
        {
          $unset: { archived: true },
        }
      )
    })

    it('should unset the archive attribute', async function (ctx) {
      await ctx.ProjectDeleter.promises.restoreProject(ctx.project._id)
    })
  })

  describe('expireVerifyDeletedProjects', function () {
    beforeEach(function (ctx) {
      ctx.DeletedProjectMock = sinon.mock(DeletedProject)
      ctx.ProjectMock = sinon.mock(Project)
      ctx.subscriptionId = new ObjectId()
      ctx.projectId1 = new ObjectId()
      ctx.projectId2 = new ObjectId()

      ctx.verifiedDeletedProjects = [
        {
          _id: new ObjectId(),
          deleterData: {
            deletedProjectId: ctx.projectId1,
            subscriptionId: ctx.subscriptionId,
            verify_delete: true,
            expiresAt: moment().subtract(1, 'day').toDate(),
          },
          project: {
            _id: ctx.projectId1,
            overleaf: { history: { id: new ObjectId() } },
          },
        },
        {
          _id: new ObjectId(),
          deleterData: {
            deletedProjectId: ctx.projectId2,
            subscriptionId: ctx.subscriptionId,
            verify_delete: true,
            expiresAt: moment().subtract(1, 'day').toDate(),
          },
          project: {
            _id: ctx.projectId2,
            overleaf: { history: { id: new ObjectId() } },
          },
        },
      ]

      ctx.nowDate = new Date()
    })

    afterEach(function (ctx) {
      ctx.DeletedProjectMock.restore()
      ctx.ProjectMock.restore()
    })

    describe('when verified deleted projects exist', function () {
      beforeEach(async function (ctx) {
        ctx.DeletedProjectMock.expects('find')
          .withArgs({
            'deleterData.verify_delete': true,
            'deleterData.expiresAt': { $lte: ctx.nowDate },
            'deleterData.expiredAt': null,
            project: { $type: 'object' },
          })
          .returns({
            sort: sinon.stub().returnsThis(),
            read: sinon.stub().resolves(ctx.verifiedDeletedProjects),
          })

        for (const deletedProject of ctx.verifiedDeletedProjects) {
          ctx.ProjectMock.expects('findById')
            .withArgs(deletedProject.deleterData.deletedProjectId)
            .returns({ exec: sinon.stub().resolves(null) })

          ctx.DeletedProjectMock.expects('findOne')
            .withArgs({
              'deleterData.deletedProjectId': deletedProject.project._id,
            })
            .returns({ exec: sinon.stub().resolves(deletedProject) })

          ctx.DeletedProjectMock.expects('updateOne')
            .withArgs(
              {
                _id: deletedProject._id,
                'deleterData.expiredAt': null,
                project: { $type: 'object' },
              },
              {
                $set: {
                  'deleterData.deleterIpAddress': null,
                  'deleterData.expiredAt': ctx.nowDate,
                  project: null,
                },
              },
              { session: ctx.session }
            )
            .returns({ exec: sinon.stub().resolves({ matchedCount: 1 }) })
        }
      })

      it('should query for verify_delete projects with expiredAt null', async function (ctx) {
        const result =
          await ctx.ProjectDeleter.promises.expireVerifyDeletedProjects(
            ctx.nowDate
          )
        expect(result).to.deep.equal({ hadErrors: false })
        ctx.DeletedProjectMock.verify()
      })
    })

    describe('when no verified deleted projects exist', function () {
      beforeEach(async function (ctx) {
        ctx.DeletedProjectMock.expects('find')
          .withArgs({
            'deleterData.verify_delete': true,
            'deleterData.expiresAt': { $lte: ctx.nowDate },
            'deleterData.expiredAt': null,
            project: { $type: 'object' },
          })
          .returns({
            sort: sinon.stub().returnsThis(),
            read: sinon.stub().resolves([]),
          })

        await ctx.ProjectDeleter.promises.expireVerifyDeletedProjects(
          ctx.nowDate
        )
      })

      it('does not add audit logs when no projects are due for hard deletion', function (ctx) {
        sinon.assert.neverCalledWith(
          ctx.Modules.promises.hooks.fire,
          'addGroupAuditLogEntry'
        )
      })
    })

    describe('when expireDeletedProject fails for a project', function () {
      beforeEach(async function (ctx) {
        ctx.DeletedProjectMock.expects('find')
          .withArgs(sinon.match.object)
          .returns({
            sort: sinon.stub().returnsThis(),
            read: sinon.stub().resolves(ctx.verifiedDeletedProjects),
          })

        // First project: expireDeletedProject throws
        ctx.ProjectMock.expects('findById')
          .withArgs(ctx.projectId1)
          .returns({
            exec: sinon.stub().rejects(new Error('docstore unavailable')),
          })

        // Second project: succeeds
        ctx.ProjectMock.expects('findById')
          .withArgs(ctx.projectId2)
          .returns({ exec: sinon.stub().resolves(null) })
        ctx.DeletedProjectMock.expects('findOne')
          .withArgs({ 'deleterData.deletedProjectId': ctx.projectId2 })
          .returns({
            exec: sinon.stub().resolves(ctx.verifiedDeletedProjects[1]),
          })
        ctx.DeletedProjectMock.expects('updateOne').returns({
          exec: sinon.stub().resolves({ matchedCount: 1 }),
        })

        await ctx.ProjectDeleter.promises.expireVerifyDeletedProjects(
          ctx.nowDate
        )
      })

      it('logs one failed and one successful project hard deletion and audits the successful project', function (ctx) {
        expect(ctx.logger.info).toHaveBeenCalledWith(
          {
            subscriptionId: ctx.subscriptionId,
            initialCount: 2,
            deleted: 1,
            remaining: 1,
            failures: 1,
          },
          'completed expiration and verification batch for subscription'
        )
        sinon.assert.calledWith(
          ctx.Modules.promises.hooks.fire,
          'addGroupAuditLogEntry',
          sinon.match({
            operation: 'managed-project-hard-deleted',
            info: { entityId: ctx.projectId2 },
          })
        )
      })
    })
  })

  describe('undeleteProject', function () {
    beforeEach(function (ctx) {
      ctx.unknownProjectId = new ObjectId()
      ctx.purgedProjectId = new ObjectId()

      ctx.deletedProject = {
        _id: 'deleted',
        project: ctx.project,
        deleterData: {
          deletedProjectId: ctx.project._id,
          deletedProjectOwnerId: ctx.project.owner_ref,
        },
      }
      ctx.purgedProject = {
        _id: 'purged',
        deleterData: {
          deletedProjectId: ctx.purgedProjectId,
          deletedProjectOwnerId: 'potato',
        },
      }

      ctx.deletedProjectFindOneStub = sinon.stub(DeletedProject, 'findOne')
      ctx.deletedProjectFindOneForProjectExecStub = sinon
        .stub()
        .resolves(ctx.deletedProject)
      ctx.deletedProjectFindOneStub
        .withArgs({ 'deleterData.deletedProjectId': ctx.project._id })
        .returns({ exec: ctx.deletedProjectFindOneForProjectExecStub })
      ctx.deletedProjectFindOneForPurgedExecStub = sinon
        .stub()
        .resolves(ctx.purgedProject)
      ctx.deletedProjectFindOneStub
        .withArgs({ 'deleterData.deletedProjectId': ctx.purgedProjectId })
        .returns({ exec: ctx.deletedProjectFindOneForPurgedExecStub })
      ctx.deletedProjectFindOneForUnknownExecStub = sinon.stub().resolves(null)
      ctx.deletedProjectFindOneStub
        .withArgs({ 'deleterData.deletedProjectId': ctx.unknownProjectId })
        .returns({ exec: ctx.deletedProjectFindOneForUnknownExecStub })
      ctx.deletedProjectDeleteOneStub = sinon.stub(DeletedProject, 'deleteOne')
      ctx.deletedProjectDeleteOneExecStub = sinon.stub().resolves()
      ctx.deletedProjectDeleteOneStub
        .withArgs({ _id: 'deleted' })
        .returns({ exec: ctx.deletedProjectDeleteOneExecStub })
    })

    it('should return not found if the project does not exist', async function (ctx) {
      await expect(
        ctx.ProjectDeleter.promises.undeleteProject(
          ctx.unknownProjectId.toString()
        )
      ).to.be.rejectedWith(Errors.NotFoundError, 'project_not_found')
      expect(ctx.deletedProjectFindOneStub).to.have.been.calledWith({
        'deleterData.deletedProjectId': ctx.unknownProjectId,
      })
      expect(ctx.deletedProjectFindOneForUnknownExecStub).to.have.been
        .calledOnce
      expect(ctx.deletedProjectDeleteOneStub).not.to.have.been.called
    })

    it('should return not found if the project has been expired', async function (ctx) {
      await expect(
        ctx.ProjectDeleter.promises.undeleteProject(
          ctx.purgedProjectId.toString()
        )
      ).to.be.rejectedWith(Errors.NotFoundError, 'project_too_old_to_restore')
      expect(ctx.deletedProjectFindOneStub).to.have.been.calledWith({
        'deleterData.deletedProjectId': ctx.purgedProjectId,
      })
      expect(ctx.deletedProjectFindOneForPurgedExecStub).to.have.been.calledOnce
      expect(ctx.deletedProjectDeleteOneStub).not.to.have.been.called
    })

    it('should insert the project into the collection', async function (ctx) {
      await ctx.ProjectDeleter.promises.undeleteProject(ctx.project._id)
      expect(ctx.deletedProjectFindOneStub).to.have.been.calledWith({
        'deleterData.deletedProjectId': ctx.project._id,
      })
      expect(ctx.deletedProjectFindOneForProjectExecStub).to.have.been
        .calledOnce
      sinon.assert.calledWith(
        ctx.db.projects.insertOne,
        sinon.match({
          _id: ctx.project._id,
          name: ctx.project.name,
        })
      )
    })

    it('should clear the archive bit', async function (ctx) {
      ctx.project.archived = true
      await ctx.ProjectDeleter.promises.undeleteProject(ctx.project._id)
      expect(ctx.deletedProjectFindOneForProjectExecStub).to.have.been
        .calledOnce
      sinon.assert.calledWith(
        ctx.db.projects.insertOne,
        sinon.match({ archived: undefined })
      )
    })

    it('should generate a unique name for the project', async function (ctx) {
      await ctx.ProjectDeleter.promises.undeleteProject(ctx.project._id)
      expect(ctx.deletedProjectFindOneForProjectExecStub).to.have.been
        .calledOnce
      sinon.assert.calledWith(
        ctx.ProjectDetailsHandler.promises.generateUniqueName,
        ctx.project.owner_ref
      )
    })

    it('should add a suffix to the project name', async function (ctx) {
      await ctx.ProjectDeleter.promises.undeleteProject(ctx.project._id)
      expect(ctx.deletedProjectFindOneForProjectExecStub).to.have.been
        .calledOnce
      sinon.assert.calledWith(
        ctx.ProjectDetailsHandler.promises.generateUniqueName,
        ctx.project.owner_ref,
        ctx.project.name + ' (Restored)'
      )
    })

    it('should remove the DeletedProject', async function (ctx) {
      await ctx.ProjectDeleter.promises.undeleteProject(ctx.project._id)
      expect(ctx.deletedProjectDeleteOneStub).to.have.been.calledWith({
        _id: 'deleted',
      })
      expect(ctx.deletedProjectDeleteOneExecStub).to.have.been.calledOnce
    })
  })
})

function dummyProject() {
  return {
    _id: new ObjectId(),
    lastUpdated: new Date(),
    rootFolder: [],
    collaberator_refs: [new ObjectId(), new ObjectId()],
    readOnly_refs: [new ObjectId(), new ObjectId()],
    reviewer_refs: [new ObjectId()],
    tokenAccessReadAndWrite_refs: [new ObjectId(), new ObjectId()],
    tokenAccessReadOnly_refs: [new ObjectId(), new ObjectId()],
    owner_ref: new ObjectId(),
    tokens: {
      readOnly: 'wombat',
      readAndWrite: 'potato',
    },
    overleaf: {
      id: 1234,
      history: {
        id: 5678,
      },
    },
    name: 'a very scientific analysis of spooky ghosts',
  }
}
