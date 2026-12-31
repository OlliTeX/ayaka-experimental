import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import sinon from 'sinon'
import {
  InvalidRequestError,
  setReqValidationModeForTests,
} from '@overleaf/validation-tools'
const modulePath =
  '../../../../app/src/Features/LinkedFiles/LinkedFilesController.mjs'

const HISTORY_ID = '123456789'
const BLOB_HASH = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678'

// Run one controller action and settle on the response it produces.
function callController(ctx, action, req) {
  return new Promise((resolve, reject) => {
    const res = {
      json: body => resolve({ statusCode: 200, body }),
      sendStatus: statusCode => resolve({ statusCode }),
    }
    ctx.LinkedFilesController[action](req, res, err =>
      reject(err || new Error('next called unexpectedly'))
    )
  })
}

describe('LinkedFilesController', function () {
  beforeEach(function (ctx) {
    ctx.fakeTime = new Date()
    ctx.clock = sinon.useFakeTimers(ctx.fakeTime.getTime())
  })

  afterEach(function (ctx) {
    ctx.clock.restore()
  })

  afterEach(function () {
    setReqValidationModeForTests(null)
  })

  beforeEach(async function (ctx) {
    // With `isolate: false`, a static client import retains the editor-core
    // classes from before `vi.resetModules()`. Load the client in the same
    // dynamic module graph as the controller so `instanceof MoveFileOperation`
    // checks see the same class identities.
    ctx.HistoryV1Client = (await import('@overleaf/editor-core/lib/client'))
      .HistoryV1Client
    ctx.userId = 'user-id'
    ctx.Agent = {
      promises: {
        createLinkedFile: sinon.stub().resolves(),
        refreshLinkedFile: sinon.stub().resolves(),
      },
    }
    // project_id, parent_folder_id and file_id are validated as Mongo
    // ObjectIds, so use well-formed values throughout.
    ctx.projectId = '507f1f77bcf86cd799439011'
    ctx.parentFolderId = '507f191e810c19729de860eb'
    // must be one of the real, schema-validated provider literals; 'url' is
    // the simplest shape (a single required `url` field in `data`).
    ctx.provider = 'url'
    ctx.fileName = 'linked-file-name'
    ctx.data = { url: 'https://example.com/foo' }
    ctx.LinkedFilesHandler = {
      promises: {
        getFileById: sinon.stub(),
      },
    }
    ctx.AnalyticsManager = { recordEventForSession: sinon.stub() }
    ctx.SessionManager = {
      getLoggedInUserId: sinon.stub().returns(ctx.userId),
    }
    ctx.EditorRealTimeController = { emitToRoom: sinon.stub() }
    ctx.UrlAgent = {}
    ctx.ProjectFileAgent = {}
    ctx.ProjectOutputFileAgent = {}
    ctx.EditorController = {}
    ctx.ProjectLocator = {}
    ctx.logger = {
      error: sinon.stub(),
      warn: sinon.stub(),
    }
    // parseReq logs through the same stub, so find the call this suite is about
    // rather than assuming it is the only one.
    ctx.lastLinkedFileWarning = () =>
      ctx.logger.warn
        .getCalls()
        .filter(call => call.args[1] === 'failed to create/refresh linked file')
        .pop()?.args[0]
    ctx.settings = { enabledLinkedFileTypes: [] }
    ctx.SplitTestHandler = {
      promises: { featureFlagEnabled: sinon.stub().resolves(false) },
    }
    ctx.project = {
      _id: ctx.projectId,
      overleaf: { history: { id: HISTORY_ID, otMigrationStage: 11 } },
    }
    ctx.ProjectGetter = {
      promises: { getProject: sinon.stub().resolves(ctx.project) },
    }
    ctx.snapshotFiles = {}
    ctx.historyChanges = []
    ctx.historyVersion = 0
    // History holds `ctx.snapshotFiles` at `ctx.historyVersion`, reached by
    // `ctx.historyChanges`.
    ctx.givenHistory = (version, changes) => {
      ctx.historyVersion = version
      ctx.historyChanges = changes
    }
    ctx.HistoryManager = { promises: {} }
    ctx.historyClient = {
      getLatestChunk: sinon.stub().callsFake(async () => ({
        chunk: {
          history: {
            snapshot: { files: ctx.snapshotFiles },
            changes: ctx.historyChanges,
          },
          startVersion: ctx.historyVersion - ctx.historyChanges.length,
        },
      })),
      getAllChangesSince: sinon.stub().resolves([]),
      // The chunk fold is the library's, over the stubbed chunk read: what a
      // test says about a chunk is then what the code under test sees.
      getHeadSnapshot: historyId =>
        ctx.HistoryV1Client.prototype.getHeadSnapshot.call(
          ctx.historyClient,
          historyId
        ),
    }

    vi.doMock('../../../../app/src/Features/Project/ProjectGetter', () => ({
      default: ctx.ProjectGetter,
    }))

    vi.doMock(
      '../../../../app/src/Features/History/HistoryV1Client.mjs',
      () => ({ default: ctx.historyClient })
    )

    vi.doMock(
      '../../../../app/src/Features/History/HistoryManager.mjs',
      () => ({
        default: ctx.HistoryManager,
      })
    )

    vi.doMock(
      '../../../../app/src/Features/SplitTests/SplitTestHandler',
      () => ({
        default: ctx.SplitTestHandler,
      })
    )

    vi.doMock(
      '../../../../app/src/Features/Authentication/SessionManager',
      () => ({
        default: ctx.SessionManager,
      })
    )

    vi.doMock(
      '../../../../app/src/Features/Analytics/AnalyticsManager',
      () => ({
        default: ctx.AnalyticsManager,
      })
    )

    vi.doMock(
      '../../../../app/src/Features/LinkedFiles/LinkedFilesHandler',
      () => ({
        default: ctx.LinkedFilesHandler,
      })
    )

    vi.doMock(
      '../../../../app/src/Features/Editor/EditorRealTimeController',
      () => ({
        default: ctx.EditorRealTimeController,
      })
    )

    vi.doMock('../../../../app/src/Features/LinkedFiles/UrlAgent', () => ({
      default: ctx.UrlAgent,
    }))

    vi.doMock(
      '../../../../app/src/Features/LinkedFiles/ProjectFileAgent',
      () => ({
        default: ctx.ProjectFileAgent,
      })
    )

    vi.doMock(
      '../../../../app/src/Features/LinkedFiles/ProjectOutputFileAgent',
      () => ({
        default: ctx.ProjectOutputFileAgent,
      })
    )

    vi.doMock('../../../../app/src/Features/Editor/EditorController', () => ({
      default: ctx.EditorController,
    }))

    vi.doMock('../../../../app/src/Features/Project/ProjectLocator', () => ({
      default: ctx.ProjectLocator,
    }))

    vi.doMock('@overleaf/logger', () => ({
      default: ctx.logger,
    }))

    vi.doMock('@overleaf/settings', () => ({
      default: ctx.settings,
    }))

    ctx.LinkedFilesController = (await import(modulePath)).default
    ctx.LinkedFilesController._getAgent = sinon.stub().resolves(ctx.Agent)
  })

  describe('createLinkedFile', function () {
    beforeEach(function (ctx) {
      ctx.req = {
        params: { project_id: ctx.projectId },
        body: {
          name: ctx.fileName,
          provider: ctx.provider,
          data: ctx.data,
          parent_folder_id: ctx.parentFolderId,
        },
      }
      ctx.next = sinon.stub()
    })

    it('sets importedAt timestamp on linkedFileData', async function (ctx) {
      await new Promise((resolve, reject) => {
        ctx.next = sinon
          .stub()
          .callsFake(err =>
            reject(err || new Error('next called unexpectedly'))
          )
        ctx.res = {
          json: () => {
            expect(ctx.Agent.promises.createLinkedFile).to.have.been.calledWith(
              ctx.projectId,
              {
                url: 'https://example.com/foo',
                provider: ctx.provider,
                importedAt: ctx.fakeTime.toISOString(),
              },
              ctx.fileName,
              { parentFolderId: ctx.parentFolderId },
              ctx.userId,
              false
            )
            resolve()
          },
        }
        ctx.LinkedFilesController.createLinkedFile(ctx.req, ctx.res, ctx.next)
      })
    })

    it('passes on the linked-file-from-history assignment', async function (ctx) {
      ctx.SplitTestHandler.promises.featureFlagEnabled.resolves(true)
      await new Promise((resolve, reject) => {
        ctx.next = sinon
          .stub()
          .callsFake(err =>
            reject(err || new Error('next called unexpectedly'))
          )
        ctx.res = {
          json: () => {
            expect(
              ctx.SplitTestHandler.promises.featureFlagEnabled
            ).to.have.been.calledWith(
              ctx.req,
              ctx.res,
              'linked-file-from-history',
              { includeReferer: true }
            )
            expect(
              ctx.Agent.promises.createLinkedFile.firstCall.args[5]
            ).to.equal(true)
            resolve()
          },
        }
        ctx.LinkedFilesController.createLinkedFile(ctx.req, ctx.res, ctx.next)
      })
    })

    it('rejects a mendeley group_id containing a path separator without calling the agent', async function (ctx) {
      setReqValidationModeForTests('enforce')
      ctx.req.body.provider = 'mendeley'
      ctx.req.body.data = { group_id: 'abcd/../../etc' }
      await new Promise(resolve => {
        ctx.next = sinon.stub().callsFake(() => resolve())
        ctx.res = {
          json: () => resolve(),
          sendStatus: () => resolve(),
        }
        ctx.LinkedFilesController.createLinkedFile(ctx.req, ctx.res, ctx.next)
      })
      expect(ctx.next).to.have.been.calledOnce
      expect(ctx.next.firstCall.args[0]?.name).to.equal('InvalidRequestError')
      expect(ctx.Agent.promises.createLinkedFile).to.not.have.been.called
    })

    it('rejects a project_output_file build_id that is not in the hex-hyphen-hex shape without calling the agent', async function (ctx) {
      setReqValidationModeForTests('enforce')
      ctx.req.body.provider = 'project_output_file'
      ctx.req.body.data = {
        source_output_file_path: 'output.pdf',
        build_id: 'not-a-valid-build-id',
      }
      await new Promise(resolve => {
        ctx.next = sinon.stub().callsFake(() => resolve())
        ctx.res = {
          json: () => resolve(),
          sendStatus: () => resolve(),
        }
        ctx.LinkedFilesController.createLinkedFile(ctx.req, ctx.res, ctx.next)
      })
      expect(ctx.next).to.have.been.calledOnce
      expect(ctx.next.firstCall.args[0]?.name).to.equal('InvalidRequestError')
      expect(ctx.Agent.promises.createLinkedFile).to.not.have.been.called
    })

    it('logs the failure with the linked file data redacted', async function (ctx) {
      const error = new Error('agent failed')
      ctx.Agent.promises.createLinkedFile.rejects(error)
      ctx.req.body.data = { url: 'https://example.com/foo?token=secret' }

      await new Promise(resolve => {
        ctx.next = sinon.stub().callsFake(() => resolve())
        ctx.res = { json: () => resolve(), sendStatus: () => resolve() }
        ctx.LinkedFilesController.createLinkedFile(ctx.req, ctx.res, ctx.next)
      })

      expect(ctx.next).to.have.been.calledWith(error)
      expect(ctx.lastLinkedFileWarning()).to.deep.equal({
        error,
        req: ctx.req,
        projectId: ctx.projectId,
        userId: ctx.userId,
        parentFolderId: ctx.parentFolderId,
        linkedFileData: {
          provider: ctx.provider,
          url: 'https://example.com/<redacted>',
          importedAt: ctx.fakeTime.toISOString(),
        },
      })
    })
  })
  describe('refreshLinkedFiles', function () {
    beforeEach(function (ctx) {
      ctx.fileId = '507f191e810c19729de860ea'
      ctx.data.provider = ctx.provider
      ctx.file = {
        name: ctx.fileName,
        linkedFileData: {
          ...ctx.data,
          importedAt: new Date(2020, 1, 1).toISOString(),
        },
      }
      ctx.LinkedFilesHandler.promises.getFileById
        .withArgs(ctx.projectId, ctx.fileId)
        .resolves({
          file: ctx.file,
          path: 'fake-path',
          parentFolder: {
            _id: 'parent-folder-id',
          },
        })
      ctx.req = {
        params: { project_id: ctx.projectId, file_id: ctx.fileId },
        body: {},
      }
      ctx.next = sinon.stub()
    })

    it('resets importedAt timestamp on linkedFileData', async function (ctx) {
      await new Promise((resolve, reject) => {
        ctx.next = sinon
          .stub()
          .callsFake(err =>
            reject(err || new Error('next called unexpectedly'))
          )
        ctx.res = {
          json: () => {
            expect(
              ctx.Agent.promises.refreshLinkedFile
            ).to.have.been.calledWith(
              ctx.projectId,
              {
                ...ctx.data,
                importedAt: ctx.fakeTime.toISOString(),
              },
              ctx.fileName,
              { parentFolderId: 'parent-folder-id' },
              ctx.userId,
              false
            )
            resolve()
          },
        }
        ctx.LinkedFilesController.refreshLinkedFile(ctx.req, ctx.res, ctx.next)
      })
    })

    it('rejects invalid params without calling the agent', async function (ctx) {
      setReqValidationModeForTests('enforce')
      ctx.req.params.file_id = 'not-an-object-id'
      await new Promise(resolve => {
        ctx.next = sinon.stub().callsFake(() => resolve())
        ctx.res = {
          json: () => resolve(),
          sendStatus: () => resolve(),
        }
        ctx.LinkedFilesController.refreshLinkedFile(ctx.req, ctx.res, ctx.next)
      })
      expect(ctx.next).to.have.been.calledOnce
      expect(ctx.next.firstCall.args[0]?.name).to.equal('InvalidParamsError')
      expect(ctx.Agent.promises.refreshLinkedFile).to.not.have.been.called
    })

    it('logs the failure with the linked file data redacted', async function (ctx) {
      const error = new Error('agent failed')
      ctx.Agent.promises.refreshLinkedFile.rejects(error)
      ctx.file.linkedFileData.url = 'https://example.com/foo?token=secret'

      await new Promise(resolve => {
        ctx.next = sinon.stub().callsFake(() => resolve())
        ctx.res = { json: () => resolve(), sendStatus: () => resolve() }
        ctx.LinkedFilesController.refreshLinkedFile(ctx.req, ctx.res, ctx.next)
      })

      expect(ctx.next).to.have.been.calledWith(error)
      expect(ctx.lastLinkedFileWarning()).to.deep.equal({
        error,
        req: ctx.req,
        projectId: ctx.projectId,
        userId: ctx.userId,
        parentFolderId: 'parent-folder-id',
        linkedFileData: {
          provider: ctx.provider,
          url: 'https://example.com/<redacted>',
          importedAt: ctx.fakeTime.toISOString(),
        },
      })
    })

    describe('when bib file re-indexing is required', function () {
      const clientId = 'client-id'
      beforeEach(function (ctx) {
        ctx.req.body.shouldReindexReferences = true
        ctx.req.body.clientId = clientId
      })

      it('informs clients to re-index bib references', async function (ctx) {
        await new Promise((resolve, reject) => {
          ctx.next = sinon
            .stub()
            .callsFake(err =>
              reject(err || new Error('next called unexpectedly'))
            )
          ctx.res = {
            json: () => {
              expect(
                ctx.EditorRealTimeController.emitToRoom
              ).to.have.been.calledWith(
                ctx.projectId,
                'references:keys:updated',
                [],
                true,
                clientId
              )
              resolve()
            },
          }
          ctx.LinkedFilesController.refreshLinkedFile(
            ctx.req,
            ctx.res,
            ctx.next
          )
        })
      })
    })
  })

  describe('createLinkedFileByPath', function () {
    beforeEach(function (ctx) {
      ctx.pathname = 'refs/linked.bib'
      ctx.req = {
        params: { project_id: ctx.projectId },
        body: {
          path: ctx.pathname,
          baseVersion: 0,
          provider: ctx.provider,
          data: ctx.data,
        },
      }
      ctx.createLinkedFileByPath = () =>
        callController(ctx, 'createLinkedFileByPath', ctx.req)
    })

    it('imports at the pathname and answers with it', async function (ctx) {
      expect(await ctx.createLinkedFileByPath()).to.deep.equal({
        statusCode: 200,
        body: { path: ctx.pathname },
      })

      expect(ctx.Agent.promises.createLinkedFile).to.have.been.calledWith(
        ctx.projectId,
        {
          url: 'https://example.com/foo',
          provider: ctx.provider,
          importedAt: ctx.fakeTime.toISOString(),
        },
        'linked.bib',
        { pathname: ctx.pathname, baseVersion: 0 },
        ctx.userId,
        true
      )
    })

    it('records a bib file import against the session', async function (ctx) {
      await ctx.createLinkedFileByPath()

      expect(
        ctx.AnalyticsManager.recordEventForSession
      ).to.have.been.calledWith(ctx.req.session, 'linked-bib-file', {
        integration: ctx.provider,
      })
    })

    it('records nothing for a file that is not a bibliography', async function (ctx) {
      ctx.req.body.path = 'figures/plot.png'

      await ctx.createLinkedFileByPath()

      expect(ctx.AnalyticsManager.recordEventForSession).to.not.have.been.called
    })

    it('reads the source from history without asking the split test', async function (ctx) {
      // The split test rolls this out to the projects whose file tree is in mongo. Here
      // the tree is in history, which is where the source is read from either way.
      ctx.SplitTestHandler.promises.featureFlagEnabled.resolves(false)

      await ctx.createLinkedFileByPath()

      expect(ctx.SplitTestHandler.promises.featureFlagEnabled).to.not.have.been
        .called
      expect(ctx.Agent.promises.createLinkedFile.firstCall.args[5]).to.equal(
        true
      )
    })

    it('refuses a project whose file tree is not in history', async function (ctx) {
      ctx.project.overleaf.history.otMigrationStage = 10

      expect(await ctx.createLinkedFileByPath()).to.deep.equal({
        statusCode: 409,
      })
      expect(ctx.Agent.promises.createLinkedFile).to.not.have.been.called
    })

    it('refuses a pathname history would not accept', async function (ctx) {
      ctx.req.body.path = '../outside.bib'

      await expect(ctx.createLinkedFileByPath()).to.be.rejectedWith(
        InvalidRequestError
      )
      expect(ctx.Agent.promises.createLinkedFile).to.not.have.been.called
    })

    it('refuses a provider no agent answers for', async function (ctx) {
      ctx.req.body.provider = 'dropbox'

      await expect(ctx.createLinkedFileByPath()).to.be.rejectedWith(
        InvalidRequestError
      )
      expect(ctx.Agent.promises.createLinkedFile).to.not.have.been.called
    })

    it('refuses data the provider it names has no field for', async function (ctx) {
      ctx.req.body.data = { url: 'https://example.com/foo', evil: 1 }

      await expect(ctx.createLinkedFileByPath()).to.be.rejectedWith(
        InvalidRequestError
      )
      expect(ctx.Agent.promises.createLinkedFile).to.not.have.been.called
    })

    it('refuses data that states the provider itself, which the server stamps', async function (ctx) {
      ctx.req.body.data = {
        url: 'https://example.com/foo',
        provider: 'url',
      }

      await expect(ctx.createLinkedFileByPath()).to.be.rejectedWith(
        InvalidRequestError
      )
      expect(ctx.Agent.promises.createLinkedFile).to.not.have.been.called
    })
  })

  describe('refreshLinkedFileByPath', function () {
    beforeEach(function (ctx) {
      ctx.pathname = 'refs/linked.bib'
      ctx.linkedFileData = {
        provider: ctx.provider,
        importedAt: new Date(2020, 1, 1).toISOString(),
      }
      ctx.snapshotFiles = {
        [ctx.pathname]: {
          hash: BLOB_HASH,
          stringLength: 42,
          metadata: ctx.linkedFileData,
        },
        'main.tex': { hash: BLOB_HASH, stringLength: 42 },
      }
      ctx.req = {
        params: { project_id: ctx.projectId },
        body: { path: ctx.pathname, baseVersion: 0 },
      }
      ctx.refreshLinkedFileByPath = () =>
        callController(ctx, 'refreshLinkedFileByPath', ctx.req)
    })

    it('refreshes the file the snapshot holds at the pathname', async function (ctx) {
      expect(await ctx.refreshLinkedFileByPath()).to.deep.equal({
        statusCode: 200,
        body: { path: ctx.pathname },
      })

      expect(ctx.historyClient.getLatestChunk).to.have.been.calledWith(
        HISTORY_ID
      )
      expect(ctx.Agent.promises.refreshLinkedFile).to.have.been.calledWith(
        ctx.projectId,
        {
          provider: ctx.provider,
          importedAt: ctx.fakeTime.toISOString(),
        },
        'linked.bib',
        { pathname: ctx.pathname, baseVersion: 0 },
        ctx.userId,
        true
      )
    })

    it('follows a rename of the file since the version the client read', async function (ctx) {
      const renamed = 'refs/renamed.bib'
      // History has taken a rename, so the client's pathname names the file
      // only as of version 0.
      ctx.givenHistory(1, [
        {
          operations: [{ pathname: ctx.pathname, newPathname: renamed }],
          timestamp: '2026-01-02T03:04:05.000Z',
          authors: [],
        },
      ])

      expect(await ctx.refreshLinkedFileByPath()).to.deep.equal({
        statusCode: 200,
        body: { path: renamed },
      })

      expect(ctx.Agent.promises.refreshLinkedFile).to.have.been.calledWith(
        ctx.projectId,
        {
          provider: ctx.provider,
          importedAt: ctx.fakeTime.toISOString(),
        },
        'renamed.bib',
        // The version the pathname was resolved at, so the import does not
        // follow this rename twice.
        { pathname: renamed, baseVersion: 1 },
        ctx.userId,
        true
      )
    })

    it('refuses a project whose file tree is not in history', async function (ctx) {
      ctx.project.overleaf.history.otMigrationStage = 10

      expect(await ctx.refreshLinkedFileByPath()).to.deep.equal({
        statusCode: 409,
      })
      expect(ctx.historyClient.getLatestChunk).to.not.have.been.called
    })

    it('refuses a pathname history would not accept', async function (ctx) {
      ctx.req.body.path = '../outside.bib'

      await expect(ctx.refreshLinkedFileByPath()).to.be.rejectedWith(
        InvalidRequestError
      )
      expect(ctx.Agent.promises.refreshLinkedFile).to.not.have.been.called
    })

    it('reports a pathname that holds no file', async function (ctx) {
      ctx.req.body.path = 'refs/other.bib'

      expect(await ctx.refreshLinkedFileByPath()).to.deep.equal({
        statusCode: 404,
      })
      expect(ctx.Agent.promises.refreshLinkedFile).to.not.have.been.called
    })

    it('reports a file that is not linked', async function (ctx) {
      ctx.req.body.path = 'main.tex'

      expect(await ctx.refreshLinkedFileByPath()).to.deep.equal({
        statusCode: 409,
      })
      expect(ctx.Agent.promises.refreshLinkedFile).to.not.have.been.called
    })

    it('informs clients to re-index bib references', async function (ctx) {
      const clientId = '3f2504e0-4f89-41d3-9a0c-0305e82c3301'
      ctx.req.body.shouldReindexReferences = true
      ctx.req.body.clientId = clientId

      await ctx.refreshLinkedFileByPath()

      expect(ctx.EditorRealTimeController.emitToRoom).to.have.been.calledWith(
        ctx.projectId,
        'references:keys:updated',
        [],
        true,
        clientId
      )
    })
  })

  describe('handleError', function () {
    function redactedDataFor(ctx, linkedFileData) {
      ctx.LinkedFilesController.handleError(
        new Error('agent failed'),
        {},
        linkedFileData,
        {},
        {},
        sinon.stub()
      )
      return ctx.lastLinkedFileWarning().linkedFileData
    }

    it('keeps only the origin of a url', function (ctx) {
      expect(
        redactedDataFor(ctx, {
          provider: 'url',
          url: 'https://example.com/secret/path?token=secret',
        })
      ).to.deep.equal({
        provider: 'url',
        url: 'https://example.com/<redacted>',
      })
    })

    it('reports a url it cannot parse, leaving the input alone', function (ctx) {
      const linkedFileData = { provider: 'url', url: 'not-a-url' }

      expect(redactedDataFor(ctx, linkedFileData)).to.deep.equal({
        provider: 'url',
        url: '<bad input>',
      })
      expect(linkedFileData.url).to.equal('not-a-url')
    })

    it('redacts the build id of an output file', function (ctx) {
      expect(
        redactedDataFor(ctx, {
          provider: 'project_output_file',
          source_project_id: ctx.projectId,
          source_output_file_path: 'output.pdf',
          build_id: '1234abcd-5678ef90',
          clsiServerId: 'clsi-server-id',
        })
      ).to.deep.equal({
        provider: 'project_output_file',
        source_project_id: ctx.projectId,
        source_output_file_path: 'output.pdf',
        build_id: '<redacted>',
        clsiServerId: 'clsi-server-id',
      })
    })

    it('redacts the value of a field it does not know', function (ctx) {
      expect(
        redactedDataFor(ctx, {
          provider: 'project_file',
          source_entity_path: 'refs/linked.bib',
          new_secret_field: 'hunter2',
        })
      ).to.deep.equal({
        provider: 'project_file',
        source_entity_path: 'refs/linked.bib',
        new_secret_field: '<redacted>',
      })
    })
  })
})
