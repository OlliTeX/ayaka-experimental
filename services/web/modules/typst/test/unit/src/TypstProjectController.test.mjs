import { beforeEach, describe, expect, it, vi } from 'vitest'
import sinon from 'sinon'

const MODULE_PATH = '../../../app/src/TypstProjectController.mjs'

// Drives POST /project/new/typst with the real parseReq/fs/lodash (templates
// live in app/templates/project_files), mocking only the domain handlers.
describe('TypstProjectController.newTypstProject', function () {
  beforeEach(async function (ctx) {
    ctx.userId = 'user-123'
    ctx.user = {
      first_name: 'Ada',
      last_name: 'Lovelace',
      email: 'ada@example.com',
      _id: ctx.userId,
    }
    ctx.project = {
      _id: 'proj-1',
      owner_ref: 'user',
      rootFolder: [{ _id: 'rootfolder-1' }],
      rootDoc_id: null,
    }

    ctx.SessionManager = {
      getSessionUser: sinon.stub().returns(ctx.user),
    }
    ctx.ProjectDetailsHandler = {
      promises: { validateProjectName: sinon.stub().resolves() },
    }
    ctx.ProjectCreationHandler = {
      promises: {
        createBlankProject: sinon.stub().resolves(ctx.project),
      },
    }
    ctx.ProjectEntityUpdateHandler = {
      promises: {
        addDoc: sinon
          .stub()
          .resolves({ doc: { _id: 'doc-1', _originalId: 'orig-1' } }),
        setRootDoc: sinon.stub().resolves(),
        addFile: sinon.stub().resolves({}),
      },
    }
    ctx.ProjectAuditLogHandler = {
      addEntryIfManagedInBackground: sinon.stub(),
    }

    vi.doMock(
      '../../../../../app/src/Features/Authentication/SessionManager.mjs',
      () => ({ default: ctx.SessionManager })
    )
    vi.doMock(
      '../../../../../app/src/Features/Project/ProjectDetailsHandler.mjs',
      () => ({ default: ctx.ProjectDetailsHandler })
    )
    vi.doMock(
      '../../../../../app/src/Features/Project/ProjectCreationHandler.mjs',
      () => ({ default: ctx.ProjectCreationHandler })
    )
    vi.doMock(
      '../../../../../app/src/Features/Project/ProjectEntityUpdateHandler.mjs',
      () => ({ default: ctx.ProjectEntityUpdateHandler })
    )
    vi.doMock(
      '../../../../../app/src/Features/Project/ProjectAuditLogHandler.mjs',
      () => ({ default: ctx.ProjectAuditLogHandler })
    )

    const mod = await import(MODULE_PATH)
    ctx.controller = mod.default

    ctx.req = {
      session: { user: ctx.user },
      body: { projectName: 'My Paper', template: 'basic' },
      ip: '203.0.113.7',
    }
    ctx.res = { json: sinon.stub() }
    ctx.call = async () => ctx.controller.newTypstProject(ctx.req, ctx.res)
    ctx.addedDocNames = () =>
      ctx.ProjectEntityUpdateHandler.promises.addDoc
        .getCalls()
        .map(c => c.args[2])
  })

  describe('success', function () {
    it('creates a basic project and returns the expected shape', async function (ctx) {
      await ctx.call()
      expect(
        ctx.ProjectDetailsHandler.promises.validateProjectName.calledWith(
          'My Paper'
        )
      ).to.equal(true)
      expect(
        ctx.ProjectCreationHandler.promises.createBlankProject.calledWith(
          ctx.userId,
          'My Paper',
          { compiler: 'typst' }
        )
      ).to.equal(true)
      expect(ctx.addedDocNames()).to.deep.equal(['main.typ'])
      expect(
        ctx.ProjectEntityUpdateHandler.promises.setRootDoc.calledWith(
          'proj-1',
          'doc-1'
        )
      ).to.equal(true)
      expect(
        ctx.ProjectAuditLogHandler.addEntryIfManagedInBackground.calledWith(
          'proj-1',
          'project-created',
          'user',
          '203.0.113.7'
        )
      ).to.equal(true)
      expect(ctx.res.json.calledOnce).to.equal(true)
      expect(ctx.res.json.firstCall.args[0]).to.deep.equal({
        project_id: 'proj-1',
        owner_ref: 'user',
        owner: {
          first_name: 'Ada',
          last_name: 'Lovelace',
          email: 'ada@example.com',
          _id: ctx.userId,
        },
      })
    })

    it('seeds article templates (main.typ as root + references.bib)', async function (ctx) {
      ctx.req.body = { projectName: 'P', template: 'article' }
      await ctx.call()
      expect(ctx.addedDocNames()).to.deep.equal([
        'main.typ',
        'references.bib',
      ])
      expect(
        ctx.ProjectEntityUpdateHandler.promises.setRootDoc.callCount
      ).to.equal(1)
    })

    it('seeds example templates (main.typ + sample.bib + frog.jpg file)', async function (ctx) {
      ctx.req.body = { projectName: 'P', template: 'example' }
      await ctx.call()
      expect(ctx.addedDocNames()).to.deep.equal(['main.typ', 'sample.bib'])
      // frog.jpg is attached as a file, not a doc.
      expect(
        ctx.ProjectEntityUpdateHandler.promises.addFile.calledOnce
      ).to.equal(true)
    })

    it('falls back to basic when the template is not recognised', async function (ctx) {
      ctx.req.body = { projectName: 'P', template: 'bogus' }
      await ctx.call()
      expect(ctx.addedDocNames()).to.deep.equal(['main.typ'])
    })

    it('treats a missing template as basic', async function (ctx) {
      ctx.req.body = { projectName: 'P' }
      await ctx.call()
      expect(ctx.addedDocNames()).to.deep.equal(['main.typ'])
    })
  })

  describe('failure', function () {
    it('rethrows a project-name validation error and does not respond', async function (ctx) {
      const err = new Error('project name must not contain / or \\')
      err.name = 'InvalidNameError'
      ctx.ProjectDetailsHandler.promises.validateProjectName.rejects(err)
      let threw = null
      try {
        await ctx.call()
      } catch (e) {
        threw = e
      }
      expect(threw).to.equal(err)
      expect(ctx.res.json.called).to.equal(false)
      expect(
        ctx.ProjectCreationHandler.promises.createBlankProject.called
      ).to.equal(false)
    })

    it('rethrows when project creation fails', async function (ctx) {
      const err = new Error('db down')
      ctx.ProjectCreationHandler.promises.createBlankProject.rejects(err)
      let threw = null
      try {
        await ctx.call()
      } catch (e) {
        threw = e
      }
      expect(threw).to.equal(err)
      expect(ctx.res.json.called).to.equal(false)
      expect(
        ctx.ProjectAuditLogHandler.addEntryIfManagedInBackground.called
      ).to.equal(false)
    })
  })
})
