import { vi, expect, describe, beforeEach, afterEach, it } from 'vitest'

 
// TODO: This file was created by bulk-decaffeinate.
// Fix any style issues and re-enable lint.
/*
 * decaffeinate suggestions:
 * DS101: Remove unnecessary use of Array.from
 * DS102: Remove unnecessary code created because of implicit returns
 * Full docs: https://github.com/decaffeinate/decaffeinate/blob/master/docs/suggestions.md
 */
import sinon from 'sinon'
import tk from 'timekeeper'
import Errors from '../../../app/js/Errors.js'
const modulePath = '../../../app/js/WebsocketController.js'
const { UpdateTooLargeError, CodedError } = Errors

describe('WebsocketController', function () {
  beforeEach(async function (ctx) {
    tk.freeze(new Date())
    ctx.project_id = 'project-id-123'
    ctx.user = {
      _id: (ctx.user_id = 'user-id-123'),
      first_name: 'James',
      last_name: 'Allen',
      email: 'james@example.com',
      signUpDate: new Date('2014-01-01'),
      loginCount: 42,
    }
    ctx.callback = sinon.stub()
    ctx.client = {
      disconnected: false,
      id: (ctx.client_id = 'mock-client-id-123'),
      publicId: `other-id-${Math.random()}`,
      ol_context: {},
      join: sinon.stub(),
      leave: sinon.stub(),
    }

    vi.doMock('../../../app/js/WebApiManager', () => ({
      default: (ctx.WebApiManager = {}),
    }))

    vi.doMock('../../../app/js/AuthorizationManager', () => ({
      default: (ctx.AuthorizationManager = {}),
    }))

    vi.doMock('../../../app/js/DocumentUpdaterManager', () => ({
      default: (ctx.DocumentUpdaterManager = {}),
    }))

    vi.doMock('../../../app/js/HistoryV1Manager', () => ({
      default: (ctx.HistoryV1Manager = {}),
    }))

    vi.doMock('../../../app/js/ConnectedUsersManager', () => ({
      default: (ctx.ConnectedUsersManager = {}),
    }))

    vi.doMock('../../../app/js/WebsocketLoadBalancer', () => ({
      default: (ctx.WebsocketLoadBalancer = {}),
    }))

    vi.doMock('@overleaf/metrics', () => ({
      default: (ctx.metrics = {
        inc: sinon.stub(),
        set: sinon.stub(),
        histogram: sinon.stub(),
      }),
    }))

    vi.doMock('../../../app/js/RoomManager', () => ({
      default: (ctx.RoomManager = {}),
    }))

    ctx.WebsocketController = (await import(modulePath)).default
  })

  afterEach(function () {
    return tk.reset()
  })

  describe('joinProject', function () {
    describe('when authorised', function () {
      beforeEach(function (ctx) {
        ctx.client.id = 'mock-client-id'
        ctx.project = {
          name: 'Test Project',
          owner: {
            _id: (ctx.owner_id = 'mock-owner-id-123'),
          },
        }
        ctx.privilegeLevel = 'owner'
        ctx.ConnectedUsersManager.updateUserPosition = sinon
          .stub()
          .callsArgAsync(4)
        ctx.isRestrictedUser = true
        ctx.isTokenMember = true
        ctx.isInvitedMember = true
        ctx.WebApiManager.joinProject = sinon
          .stub()
          .callsArgWith(2, null, ctx.project, ctx.privilegeLevel, {
            isRestrictedUser: ctx.isRestrictedUser,
            isTokenMember: ctx.isTokenMember,
            isInvitedMember: ctx.isInvitedMember,
          })
        ctx.RoomManager.joinProject = sinon.stub().callsArg(2)
        return ctx.WebsocketController.joinProject(
          ctx.client,
          ctx.user,
          ctx.project_id,
          ctx.callback
        )
      })

      it('should load the project from web', function (ctx) {
        return ctx.WebApiManager.joinProject
          .calledWith(ctx.project_id, ctx.user)
          .should.equal(true)
      })

      it('should join the project room', function (ctx) {
        return ctx.RoomManager.joinProject
          .calledWith(ctx.client, ctx.project_id)
          .should.equal(true)
      })

      it('should set the privilege level on the client', function (ctx) {
        return ctx.client.ol_context.privilege_level.should.equal(
          ctx.privilegeLevel
        )
      })
      it("should set the user's id on the client", function (ctx) {
        return ctx.client.ol_context.user_id.should.equal(ctx.user._id)
      })

      it('should set the history author', function (ctx) {
        return ctx.client.ol_context.history_author.should.equal(ctx.user._id)
      })

      it('should set no history author for an anonymous user', async function (ctx) {
        // The raw change schema accepts an ObjectId or null, and the string 'anonymous-user' is neither.
        await new Promise((resolve, reject) => {
          ctx.WebsocketController.joinProject(
            ctx.client,
            { _id: 'anonymous-user' },
            ctx.project_id,
            err => (err ? reject(err) : resolve())
          )
        })
        expect(ctx.client.ol_context.history_author).to.equal(null)
      })
      it("should set the user's email on the client", function (ctx) {
        return ctx.client.ol_context.email.should.equal(ctx.user.email)
      })
      it("should set the user's first_name on the client", function (ctx) {
        return ctx.client.ol_context.first_name.should.equal(
          ctx.user.first_name
        )
      })
      it("should set the user's last_name on the client", function (ctx) {
        return ctx.client.ol_context.last_name.should.equal(ctx.user.last_name)
      })
      it("should set the user's sign up date on the client", function (ctx) {
        return ctx.client.ol_context.signup_date.should.equal(
          ctx.user.signUpDate
        )
      })
      it("should set the user's login_count on the client", function (ctx) {
        return ctx.client.ol_context.login_count.should.equal(
          ctx.user.loginCount
        )
      })
      it('should set the connected time on the client', function (ctx) {
        return ctx.client.ol_context.connected_time.should.equal(new Date())
      })
      it('should set the project_id on the client', function (ctx) {
        return ctx.client.ol_context.project_id.should.equal(ctx.project_id)
      })
      it('should set the project owner id on the client', function (ctx) {
        return ctx.client.ol_context.owner_id.should.equal(ctx.owner_id)
      })
      it('should set the is_restricted_user flag on the client', function (ctx) {
        return ctx.client.ol_context.is_restricted_user.should.equal(
          ctx.isRestrictedUser
        )
      })
      it('should set the is_token_member flag on the client', function (ctx) {
        ctx.client.ol_context.is_token_member.should.equal(ctx.isTokenMember)
      })
      it('should set the is_invited_member flag on the client', function (ctx) {
        ctx.client.ol_context.is_invited_member.should.equal(
          ctx.isInvitedMember
        )
      })
      it('should call the callback with the project, privilegeLevel and protocolVersion', function (ctx) {
        return ctx.callback
          .calledWith(
            null,
            ctx.project,
            ctx.privilegeLevel,
            ctx.WebsocketController.PROTOCOL_VERSION
          )
          .should.equal(true)
      })

      it('should mark the user as connected in ConnectedUsersManager', function (ctx) {
        return ctx.ConnectedUsersManager.updateUserPosition
          .calledWith(ctx.project_id, ctx.client.publicId, ctx.user, null)
          .should.equal(true)
      })

      return it('should increment the join-project metric', function (ctx) {
        return ctx.metrics.inc
          .calledWith('editor.join-project')
          .should.equal(true)
      })
    })

    describe('when not authorized', function () {
      beforeEach(function (ctx) {
        ctx.WebApiManager.joinProject = sinon
          .stub()
          .callsArgWith(2, null, null, null)
        return ctx.WebsocketController.joinProject(
          ctx.client,
          ctx.user,
          ctx.project_id,
          ctx.callback
        )
      })

      it('should return an error', function (ctx) {
        return ctx.callback
          .calledWith(sinon.match({ message: 'not authorized' }))
          .should.equal(true)
      })

      return it('should not log an error', function (ctx) {
        return ctx.logger.error.called.should.equal(false)
      })
    })

    describe('when the subscribe failed', function () {
      beforeEach(function (ctx) {
        ctx.client.id = 'mock-client-id'
        ctx.project = {
          name: 'Test Project',
          owner: {
            _id: (ctx.owner_id = 'mock-owner-id-123'),
          },
        }
        ctx.privilegeLevel = 'owner'
        ctx.ConnectedUsersManager.updateUserPosition = sinon
          .stub()
          .callsArgAsync(4)
        ctx.isRestrictedUser = true
        ctx.isTokenMember = true
        ctx.isInvitedMember = true
        ctx.WebApiManager.joinProject = sinon
          .stub()
          .callsArgWith(2, null, ctx.project, ctx.privilegeLevel, {
            isRestrictedUser: ctx.isRestrictedUser,
            isTokenMember: ctx.isTokenMember,
            isInvitedMember: ctx.isInvitedMember,
          })
        ctx.RoomManager.joinProject = sinon
          .stub()
          .callsArgWith(2, new Error('subscribe failed'))
        return ctx.WebsocketController.joinProject(
          ctx.client,
          ctx.user,
          ctx.project_id,
          ctx.callback
        )
      })

      return it('should return an error', function (ctx) {
        ctx.callback
          .calledWith(sinon.match({ message: 'subscribe failed' }))
          .should.equal(true)
        return ctx.callback.args[0][0].message.should.equal('subscribe failed')
      })
    })

    describe('when the client has disconnected', function () {
      beforeEach(function (ctx) {
        ctx.client.disconnected = true
        ctx.WebApiManager.joinProject = sinon.stub().callsArg(2)
        return ctx.WebsocketController.joinProject(
          ctx.client,
          ctx.user,
          ctx.project_id,
          ctx.callback
        )
      })

      it('should not call WebApiManager.joinProject', function (ctx) {
        return expect(ctx.WebApiManager.joinProject.called).to.equal(false)
      })

      it('should call the callback with no details', function (ctx) {
        return expect(ctx.callback.args[0]).to.deep.equal([])
      })

      return it('should increment the editor.join-project.disconnected metric with a status', function (ctx) {
        return expect(
          ctx.metrics.inc.calledWith('editor.join-project.disconnected', 1, {
            status: 'immediately',
          })
        ).to.equal(true)
      })
    })

    return describe('when the client disconnects while WebApiManager.joinProject is running', function () {
      beforeEach(function (ctx) {
        ctx.WebApiManager.joinProject = (project, user, cb) => {
          ctx.client.disconnected = true
          return cb(null, ctx.project, ctx.privilegeLevel, {
            isRestrictedUser: ctx.isRestrictedUser,
            isTokenMember: ctx.isTokenMember,
            isInvitedMember: ctx.isInvitedMember,
          })
        }

        return ctx.WebsocketController.joinProject(
          ctx.client,
          ctx.user,
          ctx.project_id,
          ctx.callback
        )
      })

      it('should call the callback with no details', function (ctx) {
        return expect(ctx.callback.args[0]).to.deep.equal([])
      })

      return it('should increment the editor.join-project.disconnected metric with a status', function (ctx) {
        return expect(
          ctx.metrics.inc.calledWith('editor.join-project.disconnected', 1, {
            status: 'after-web-api-call',
          })
        ).to.equal(true)
      })
    })
  })

  describe('leaveProject', function () {
    beforeEach(function (ctx) {
      ctx.DocumentUpdaterManager.flushProjectToMongoAndDelete = sinon
        .stub()
        .callsArg(1)
      ctx.ConnectedUsersManager.markUserAsDisconnected = sinon
        .stub()
        .callsArg(2)
      ctx.WebsocketLoadBalancer.emitToRoom = sinon.stub()
      ctx.RoomManager.leaveProjectAndDocs = sinon.stub()
      ctx.clientsInRoom = []
      ctx.io = {
        sockets: {
          clients: roomId => {
            if (roomId !== ctx.project_id) {
              throw 'expected room_id to be project_id'
            }
            return ctx.clientsInRoom
          },
        },
      }
      ctx.client.ol_context.project_id = ctx.project_id
      ctx.client.ol_context.user_id = ctx.user_id
      ctx.WebsocketController.FLUSH_IF_EMPTY_DELAY = 0
      tk.reset()
    }) // Allow setTimeout to work.

    describe('when the client did not joined a project yet', function () {
      beforeEach(async function (ctx) {
        await new Promise((resolve, reject) => {
          ctx.client.ol_context = {}
          ctx.WebsocketController.leaveProject(ctx.io, ctx.client, err => {
            if (err) return reject(err)
            resolve()
          })
        })
      })

      it('should bail out when calling leaveProject', function (ctx) {
        ctx.WebsocketLoadBalancer.emitToRoom.called.should.equal(false)
        ctx.RoomManager.leaveProjectAndDocs.called.should.equal(false)
        ctx.ConnectedUsersManager.markUserAsDisconnected.called.should.equal(
          false
        )
      })

      it('should not inc any metric', function (ctx) {
        ctx.metrics.inc.called.should.equal(false)
      })
    })

    describe('when the project is empty', function () {
      beforeEach(async function (ctx) {
        await new Promise((resolve, reject) => {
          ctx.clientsInRoom = []
          ctx.WebsocketController.leaveProject(ctx.io, ctx.client, err => {
            if (err) return reject(err)
            resolve()
          })
        })
      })

      it('should end clientTracking.clientDisconnected to the project room', function (ctx) {
        ctx.WebsocketLoadBalancer.emitToRoom
          .calledWith(
            ctx.project_id,
            'clientTracking.clientDisconnected',
            ctx.client.publicId
          )
          .should.equal(true)
      })

      it('should mark the user as disconnected', function (ctx) {
        ctx.ConnectedUsersManager.markUserAsDisconnected
          .calledWith(ctx.project_id, ctx.client.publicId)
          .should.equal(true)
      })

      it('should flush the project in the document updater', function (ctx) {
        ctx.DocumentUpdaterManager.flushProjectToMongoAndDelete
          .calledWith(ctx.project_id)
          .should.equal(true)
      })

      it('should increment the leave-project metric', function (ctx) {
        ctx.metrics.inc.calledWith('editor.leave-project').should.equal(true)
      })

      it('should track the disconnection in RoomManager', function (ctx) {
        ctx.RoomManager.leaveProjectAndDocs
          .calledWith(ctx.client)
          .should.equal(true)
      })
    })

    describe('when the project is not empty', function () {
      beforeEach(async function (ctx) {
        await new Promise((resolve, reject) => {
          ctx.clientsInRoom = ['mock-remaining-client']
          ctx.io = {
            sockets: {
              clients: roomId => {
                if (roomId !== ctx.project_id) {
                  throw 'expected room_id to be project_id'
                }
                return ctx.clientsInRoom
              },
            },
          }
          ctx.WebsocketController.leaveProject(ctx.io, ctx.client, err => {
            if (err) return reject(err)
            resolve()
          })
        })
      })

      it('should not flush the project in the document updater', function (ctx) {
        ctx.DocumentUpdaterManager.flushProjectToMongoAndDelete.called.should.equal(
          false
        )
      })
    })

    describe('when client has not authenticated', function () {
      beforeEach(async function (ctx) {
        await new Promise((resolve, reject) => {
          ctx.client.ol_context.user_id = null
          ctx.client.ol_context.project_id = null
          ctx.WebsocketController.leaveProject(ctx.io, ctx.client, err => {
            if (err) return reject(err)
            resolve()
          })
        })
      })

      it('should not end clientTracking.clientDisconnected to the project room', function (ctx) {
        ctx.WebsocketLoadBalancer.emitToRoom
          .calledWith(
            ctx.project_id,
            'clientTracking.clientDisconnected',
            ctx.client.publicId
          )
          .should.equal(false)
      })

      it('should not mark the user as disconnected', function (ctx) {
        ctx.ConnectedUsersManager.markUserAsDisconnected
          .calledWith(ctx.project_id, ctx.client.publicId)
          .should.equal(false)
      })

      it('should not flush the project in the document updater', function (ctx) {
        ctx.DocumentUpdaterManager.flushProjectToMongoAndDelete
          .calledWith(ctx.project_id)
          .should.equal(false)
      })

      it('should not increment the leave-project metric', function (ctx) {
        ctx.metrics.inc.calledWith('editor.leave-project').should.equal(false)
      })
    })

    describe('when client has not joined a project', function () {
      beforeEach(async function (ctx) {
        await new Promise((resolve, reject) => {
          ctx.client.ol_context.user_id = ctx.user_id
          ctx.client.ol_context.project_id = null
          ctx.WebsocketController.leaveProject(ctx.io, ctx.client, err => {
            if (err) return reject(err)
            resolve()
          })
        })
      })

      it('should not end clientTracking.clientDisconnected to the project room', function (ctx) {
        ctx.WebsocketLoadBalancer.emitToRoom
          .calledWith(
            ctx.project_id,
            'clientTracking.clientDisconnected',
            ctx.client.publicId
          )
          .should.equal(false)
      })

      it('should not mark the user as disconnected', function (ctx) {
        ctx.ConnectedUsersManager.markUserAsDisconnected
          .calledWith(ctx.project_id, ctx.client.publicId)
          .should.equal(false)
      })

      it('should not flush the project in the document updater', function (ctx) {
        ctx.DocumentUpdaterManager.flushProjectToMongoAndDelete
          .calledWith(ctx.project_id)
          .should.equal(false)
      })

      it('should not increment the leave-project metric', function (ctx) {
        ctx.metrics.inc.calledWith('editor.leave-project').should.equal(false)
      })
    })

    describe('recording the delete or undo updates of the session', function () {
      beforeEach(function (ctx) {
        ctx.client.ol_context.privilege_level = 'review'
        ctx.client.ol_context.ot_migration_stage = 0
        ctx.WebsocketController._assertClientCanApplyUpdate = sinon
          .stub()
          .yields()
        ctx.DocumentUpdaterManager.queueChange = sinon.stub().callsArg(3)
      })

      function applyUpdate(ctx, op) {
        ctx.WebsocketController.applyOtUpdate(
          ctx.client,
          'doc-id-123',
          { op },
          sinon.stub()
        )
      }

      async function leaveProject(ctx, client) {
        await new Promise((resolve, reject) => {
          ctx.WebsocketController.leaveProject(ctx.io, client, err => {
            if (err) return reject(err)
            resolve()
          })
        })
      }

      it('records 0 for a session with no delete or undo updates', async function (ctx) {
        applyUpdate(ctx, [{ i: 'foo', p: 3 }])
        applyUpdate(ctx, [{ c: 'foo', p: 3, t: 'thread-id' }])
        await leaveProject(ctx, ctx.client)
        expect(ctx.metrics.histogram).to.have.been.calledOnceWithExactly(
          'editor.leave-project.delete-or-undo-updates',
          0,
          [0, 1, 10, 100, 1000]
        )
      })

      it('records how many delete or undo updates the session sent', async function (ctx) {
        applyUpdate(ctx, [{ d: 'foo', p: 3 }])
        applyUpdate(ctx, [{ i: 'foo', p: 3, u: true }])
        applyUpdate(ctx, [{ i: 'foo', p: 3 }])
        await leaveProject(ctx, ctx.client)
        expect(ctx.metrics.histogram).to.have.been.calledOnceWithExactly(
          'editor.leave-project.delete-or-undo-updates',
          2,
          [0, 1, 10, 100, 1000]
        )
      })

      it('does not count an update that fails authorization', async function (ctx) {
        ctx.client.disconnect = sinon.stub()
        ctx.WebsocketController._assertClientCanApplyUpdate = sinon
          .stub()
          .yields(new Error('not authorized'))
        applyUpdate(ctx, [{ d: 'foo', p: 3 }])
        await leaveProject(ctx, ctx.client)
        expect(ctx.metrics.histogram).to.have.been.calledOnceWithExactly(
          'editor.leave-project.delete-or-undo-updates',
          0,
          [0, 1, 10, 100, 1000]
        )
      })

      it('records only sessions on stage 0 projects', async function (ctx) {
        const historyOtClient = {
          ...ctx.client,
          ol_context: {
            ...ctx.client.ol_context,
            ot_migration_stage: 1,
            share_js_delete_or_undo_updates: 5,
          },
        }
        await leaveProject(ctx, historyOtClient)
        await leaveProject(ctx, ctx.client)
        expect(ctx.metrics.histogram).to.have.been.calledOnceWithExactly(
          'editor.leave-project.delete-or-undo-updates',
          0,
          [0, 1, 10, 100, 1000]
        )
      })

      it('records only reviewer sessions', async function (ctx) {
        const editorClient = {
          ...ctx.client,
          ol_context: {
            ...ctx.client.ol_context,
            privilege_level: 'readAndWrite',
            share_js_delete_or_undo_updates: 5,
          },
        }
        await leaveProject(ctx, editorClient)
        await leaveProject(ctx, ctx.client)
        expect(ctx.metrics.histogram).to.have.been.calledOnceWithExactly(
          'editor.leave-project.delete-or-undo-updates',
          0,
          [0, 1, 10, 100, 1000]
        )
      })
    })
  })

  describe('waitForCompile', function () {
    beforeEach(function (ctx) {
      ctx.client.ol_context = {
        project_id: ctx.project_id,
        user_id: ctx.user_id,
      }
      ctx.client.remoteIp = '192.0.2.1'
      ctx.WebApiManager.waitForCompile = sinon.stub()
      ctx.wait = buildId =>
        ctx.WebsocketController.waitForCompile(
          ctx.client,
          buildId,
          'standard',
          'n2d',
          'clsi-1',
          2,
          ctx.callback
        )
    })

    it('should wait on web for the build of the project', function (ctx) {
      ctx.wait('build-1')
      expect(ctx.WebApiManager.waitForCompile).to.have.been.calledWith(
        ctx.project_id,
        ctx.user_id,
        '192.0.2.1',
        'build-1',
        'standard',
        'n2d',
        'clsi-1',
        2
      )
    })

    it('should end the wait before when the client waits again', function (ctx) {
      ctx.wait('build-1')
      ctx.wait('build-2')
      const [first, second] = ctx.WebApiManager.waitForCompile
        .getCalls()
        .map(call => call.args[8])
      expect(first.aborted).to.be.true
      expect(second.aborted).to.be.false
    })

    it('should not wait for a client that left', function (ctx) {
      ctx.client.disconnected = true
      ctx.wait('build-1')
      expect(ctx.callback).to.have.been.calledOnce
      expect(ctx.WebApiManager.waitForCompile).not.to.have.been.called
    })

    it('should turn away a client that has not joined a project', function (ctx) {
      ctx.client.ol_context = {}
      ctx.wait('build-1')
      expect(ctx.callback).to.have.been.calledOnce
      expect(ctx.callback.firstCall.args[0])
        .to.have.property('name')
        .that.equals('NotJoinedError')
      expect(ctx.WebApiManager.waitForCompile).not.to.have.been.called
    })
  })

  describe('joinDoc', function () {
    beforeEach(function (ctx) {
      ctx.doc_id = 'doc-id-123'
      ctx.doc_lines = ['doc', 'lines']
      ctx.version = 42
      ctx.ops = ['mock', 'ops']
      ctx.ranges = { mock: 'ranges' }
      ctx.options = {}

      ctx.client.ol_context.project_id = ctx.project_id
      ctx.client.ol_context.is_restricted_user = false
      ctx.AuthorizationManager.addAccessToDoc = sinon.stub().yields()
      ctx.AuthorizationManager.assertClientCanViewProject = sinon
        .stub()
        .callsArgWith(1, null)
      ctx.DocumentUpdaterManager.getDocument = sinon
        .stub()
        .callsArgWith(3, null, {
          lines: ctx.doc_lines,
          version: ctx.version,
          ranges: ctx.ranges,
          ops: ctx.ops,
        })
    })

    describe('works', function () {
      beforeEach(function (ctx) {
        ctx.WebsocketController.joinDoc(
          ctx.client,
          ctx.doc_id,
          -1,
          ctx.options,
          ctx.callback
        )
      })

      it('should check that the client is authorized to view the project', function (ctx) {
        ctx.AuthorizationManager.assertClientCanViewProject
          .calledWith(ctx.client)
          .should.equal(true)
      })

      it('should get the document from the DocumentUpdaterManager with fromVersion', function (ctx) {
        ctx.DocumentUpdaterManager.getDocument
          .calledWith(ctx.project_id, ctx.doc_id, -1)
          .should.equal(true)
      })

      it('should add permissions for the client to access the doc', function (ctx) {
        ctx.AuthorizationManager.addAccessToDoc
          .calledWith(ctx.client, ctx.doc_id)
          .should.equal(true)
      })

      it('should call the callback with the lines, version, ranges and ops', function (ctx) {
        ctx.callback
          .calledWith(null, ctx.doc_lines, ctx.version, ctx.ops, ctx.ranges)
          .should.equal(true)
      })

      it('should increment the join-doc metric', function (ctx) {
        ctx.metrics.inc.calledWith('editor.join-doc').should.equal(true)
      })
    })

    describe('with a fromVersion', function () {
      beforeEach(function (ctx) {
        ctx.fromVersion = 40
        ctx.WebsocketController.joinDoc(
          ctx.client,
          ctx.doc_id,
          ctx.fromVersion,
          ctx.options,
          ctx.callback
        )
      })

      it('should get the document from the DocumentUpdaterManager with fromVersion', function (ctx) {
        ctx.DocumentUpdaterManager.getDocument
          .calledWith(ctx.project_id, ctx.doc_id, ctx.fromVersion)
          .should.equal(true)
      })
    })

    describe('with doclines that need escaping', function () {
      beforeEach(function (ctx) {
        ctx.doc_lines.push(['räksmörgås'])
        ctx.WebsocketController.joinDoc(
          ctx.client,
          ctx.doc_id,
          -1,
          ctx.options,
          ctx.callback
        )
      })

      it('should call the callback with the escaped lines', function (ctx) {
        const escapedLines = ctx.callback.args[0][1]
        const escapedWord = escapedLines.pop()
        escapedWord.should.equal('rÃ¤ksmÃ¶rgÃ¥s')
        // Check that unescaping works
        decodeURIComponent(escape(escapedWord)).should.equal('räksmörgås')
      })
    })

    describe('with comments that need encoding', function () {
      beforeEach(function (ctx) {
        ctx.ranges.comments = [{ op: { c: 'räksmörgås' } }]
        ctx.WebsocketController.joinDoc(
          ctx.client,
          ctx.doc_id,
          -1,
          { encodeRanges: true },
          ctx.callback
        )
      })

      it('should call the callback with the encoded comment', function (ctx) {
        const encodedComments = ctx.callback.args[0][4]
        const encodedComment = encodedComments.comments.pop()
        const encodedCommentText = encodedComment.op.c
        encodedCommentText.should.equal('rÃ¤ksmÃ¶rgÃ¥s')
      })
    })

    describe('with changes that need encoding', function () {
      it('should call the callback with the encoded insert change', function (ctx) {
        ctx.ranges.changes = [{ op: { i: 'räksmörgås' } }]
        ctx.WebsocketController.joinDoc(
          ctx.client,
          ctx.doc_id,
          -1,
          { encodeRanges: true },
          ctx.callback
        )

        const encodedChanges = ctx.callback.args[0][4]
        const encodedChange = encodedChanges.changes.pop()
        const encodedChangeText = encodedChange.op.i
        encodedChangeText.should.equal('rÃ¤ksmÃ¶rgÃ¥s')
      })

      it('should call the callback with the encoded delete change', function (ctx) {
        ctx.ranges.changes = [{ op: { d: 'räksmörgås' } }]
        ctx.WebsocketController.joinDoc(
          ctx.client,
          ctx.doc_id,
          -1,
          { encodeRanges: true },
          ctx.callback
        )

        const encodedChanges = ctx.callback.args[0][4]
        const encodedChange = encodedChanges.changes.pop()
        const encodedChangeText = encodedChange.op.d
        encodedChangeText.should.equal('rÃ¤ksmÃ¶rgÃ¥s')
      })
    })

    describe('when not authorized', function () {
      beforeEach(function (ctx) {
        ctx.AuthorizationManager.assertClientCanViewProject = sinon
          .stub()
          .callsArgWith(1, (ctx.err = new Error('not authorized')))
        ctx.WebsocketController.joinDoc(
          ctx.client,
          ctx.doc_id,
          -1,
          ctx.options,
          ctx.callback
        )
      })

      it('should call the callback with an error', function (ctx) {
        ctx.callback
          .calledWith(sinon.match({ message: 'not authorized' }))
          .should.equal(true)
      })

      it('should not call the DocumentUpdaterManager', function (ctx) {
        ctx.DocumentUpdaterManager.getDocument.called.should.equal(false)
      })
    })

    describe('when the DocumentUpdaterManager returns an error', function () {
      beforeEach(function (ctx) {
        ctx.err = new Error('document updater error')
        ctx.DocumentUpdaterManager.getDocument = sinon
          .stub()
          .callsArgWith(3, ctx.err)
        ctx.WebsocketController.joinDoc(
          ctx.client,
          ctx.doc_id,
          -1,
          ctx.options,
          ctx.callback
        )
      })

      it('should call the callback with the error', function (ctx) {
        ctx.callback
          .calledWith(sinon.match({ message: 'document updater error' }))
          .should.equal(true)
      })
    })

    describe('with a restricted client', function () {
      beforeEach(function (ctx) {
        ctx.ranges.comments = [{ op: { a: 1 } }, { op: { a: 2 } }]
        ctx.client.ol_context.is_restricted_user = true
        ctx.WebsocketController.joinDoc(
          ctx.client,
          ctx.doc_id,
          -1,
          ctx.options,
          ctx.callback
        )
      })

      it('should overwrite ranges.comments with an empty list', function (ctx) {
        const ranges = ctx.callback.args[0][4]
        expect(ranges.comments).to.deep.equal([])
      })
    })

    describe('when the client has disconnected', function () {
      beforeEach(function (ctx) {
        ctx.client.disconnected = true
        ctx.WebsocketController.joinDoc(
          ctx.client,
          ctx.doc_id,
          -1,
          ctx.options,
          ctx.callback
        )
      })

      it('should call the callback with no details', function (ctx) {
        expect(ctx.callback.args[0]).to.deep.equal([])
      })

      it('should increment the editor.join-doc.disconnected metric with a status', function (ctx) {
        expect(
          ctx.metrics.inc.calledWith('editor.join-doc.disconnected', 1, {
            status: 'immediately',
          })
        ).to.equal(true)
      })

      it('should not get the document', function (ctx) {
        expect(ctx.DocumentUpdaterManager.getDocument.called).to.equal(false)
      })
    })

    describe('when the client disconnects while auth checks are running', function () {
      beforeEach(async function (ctx) {
        await new Promise((resolve, reject) => {
          ctx.AuthorizationManager.assertClientCanViewProject = (
            client,
            cb
          ) => {
            ctx.client.disconnected = true
            cb()
          }

          ctx.WebsocketController.joinDoc(
            ctx.client,
            ctx.doc_id,
            -1,
            ctx.options,
            (...args) => {
              ctx.callback(...args)
              resolve()
            }
          )
        })
      })

      it('should call the callback with no details', function (ctx) {
        expect(ctx.callback.called).to.equal(true)
        expect(ctx.callback.args[0]).to.deep.equal([])
      })

      it('should increment the editor.join-doc.disconnected metric with a status', function (ctx) {
        expect(
          ctx.metrics.inc.calledWith('editor.join-doc.disconnected', 1, {
            status: 'after-client-auth-check',
          })
        ).to.equal(true)
      })

      it('should not get the document', function (ctx) {
        expect(ctx.DocumentUpdaterManager.getDocument.called).to.equal(false)
      })
    })

    describe('when the client disconnects while DocumentUpdaterManager.getDocument is running', function () {
      beforeEach(function (ctx) {
        ctx.DocumentUpdaterManager.getDocument = (
          projectId,
          docId,
          fromVersion,
          callback
        ) => {
          ctx.client.disconnected = true
          return callback(null, {
            lines: ctx.doc_lines,
            version: ctx.version,
            ranges: ctx.ranges,
            ops: ctx.ops,
          })
        }

        ctx.WebsocketController.joinDoc(
          ctx.client,
          ctx.doc_id,
          -1,
          ctx.options,
          ctx.callback
        )
      })

      it('should call the callback with no details', function (ctx) {
        expect(ctx.callback.args[0]).to.deep.equal([])
      })

      it('should increment the editor.join-doc.disconnected metric with a status', function (ctx) {
        expect(
          ctx.metrics.inc.calledWith('editor.join-doc.disconnected', 1, {
            status: 'after-doc-updater-call',
          })
        ).to.equal(true)
      })
    })
  })

  describe('leaveDoc', function () {
    beforeEach(function (ctx) {
      ctx.doc_id = 'doc-id-123'
      ctx.client.ol_context.project_id = ctx.project_id
      ctx.WebsocketController.leaveDoc(ctx.client, ctx.doc_id, ctx.callback)
    })

    it('should call the callback', function (ctx) {
      ctx.callback.called.should.equal(true)
    })
  })

  describe('getConnectedUsers', function () {
    beforeEach(function (ctx) {
      ctx.client.ol_context.project_id = ctx.project_id
      ctx.users = ['mock', 'users']
      ctx.WebsocketLoadBalancer.emitToRoom = sinon.stub()
      ctx.ConnectedUsersManager.getConnectedUsers = sinon
        .stub()
        .callsArgWith(1, null, ctx.users)
    })

    describe('when authorized', function () {
      beforeEach(async function (ctx) {
        await new Promise((resolve, reject) => {
          ctx.AuthorizationManager.assertClientCanViewProject = sinon
            .stub()
            .callsArgWith(1, null)
          ctx.WebsocketController.getConnectedUsers(ctx.client, (...args) => {
            ctx.callback(...Array.from(args || []))
            resolve()
          })
        })
      })

      it('should check that the client is authorized to view the project', function (ctx) {
        ctx.AuthorizationManager.assertClientCanViewProject
          .calledWith(ctx.client)
          .should.equal(true)
      })

      it('should broadcast a request to update the client list', function (ctx) {
        ctx.WebsocketLoadBalancer.emitToRoom
          .calledWith(ctx.project_id, 'clientTracking.refresh')
          .should.equal(true)
      })

      it('should get the connected users for the project', function (ctx) {
        ctx.ConnectedUsersManager.getConnectedUsers
          .calledWith(ctx.project_id)
          .should.equal(true)
      })

      it('should  the users', function (ctx) {
        ctx.callback.calledWith(null, ctx.users).should.equal(true)
      })

      it('should increment the get-connected-users metric', function (ctx) {
        ctx.metrics.inc
          .calledWith('editor.get-connected-users')
          .should.equal(true)
      })
    })

    describe('when not authorized', function () {
      beforeEach(function (ctx) {
        ctx.AuthorizationManager.assertClientCanViewProject = sinon
          .stub()
          .callsArgWith(1, (ctx.err = new Error('not authorized')))
        ctx.WebsocketController.getConnectedUsers(ctx.client, ctx.callback)
      })

      it('should not get the connected users for the project', function (ctx) {
        ctx.ConnectedUsersManager.getConnectedUsers.called.should.equal(false)
      })

      it('should return an error', function (ctx) {
        ctx.callback.calledWith(ctx.err).should.equal(true)
      })
    })

    describe('when restricted user', function () {
      beforeEach(function (ctx) {
        ctx.client.ol_context.is_restricted_user = true
        ctx.AuthorizationManager.assertClientCanViewProject = sinon
          .stub()
          .callsArgWith(1, null)
        ctx.WebsocketController.getConnectedUsers(ctx.client, ctx.callback)
      })

      it('should return an empty array of users', function (ctx) {
        ctx.callback.calledWith(null, []).should.equal(true)
      })

      it('should not get the connected users for the project', function (ctx) {
        ctx.ConnectedUsersManager.getConnectedUsers.called.should.equal(false)
      })
    })

    describe('when the client has disconnected', function () {
      beforeEach(function (ctx) {
        ctx.client.disconnected = true
        ctx.AuthorizationManager.assertClientCanViewProject = sinon.stub()
        ctx.WebsocketController.getConnectedUsers(ctx.client, ctx.callback)
      })

      it('should call the callback with no details', function (ctx) {
        expect(ctx.callback.args[0]).to.deep.equal([])
      })

      it('should not check permissions', function (ctx) {
        expect(
          ctx.AuthorizationManager.assertClientCanViewProject.called
        ).to.equal(false)
      })
    })
  })

  describe('updateClientPosition', function () {
    beforeEach(function (ctx) {
      ctx.WebsocketLoadBalancer.emitToRoom = sinon.stub()
      ctx.ConnectedUsersManager.updateUserPosition = sinon
        .stub()
        .callsArgAsync(4)
      ctx.AuthorizationManager.assertClientCanViewProjectAndDoc = sinon
        .stub()
        .callsArgWith(2, null)
      ctx.update = {
        doc_id: (ctx.doc_id = 'doc-id-123'),
        row: (ctx.row = 42),
        column: (ctx.column = 37),
      }
    })

    describe('with a logged in user', function () {
      beforeEach(async function (ctx) {
        await new Promise((resolve, reject) => {
          ctx.client.ol_context = {
            project_id: ctx.project_id,
            first_name: (ctx.first_name = 'Douglas'),
            last_name: (ctx.last_name = 'Adams'),
            email: (ctx.email = 'joe@example.com'),
            user_id: (ctx.user_id = 'user-id-123'),
          }

          ctx.populatedCursorData = {
            doc_id: ctx.doc_id,
            id: ctx.client.publicId,
            name: `${ctx.first_name} ${ctx.last_name}`,
            row: ctx.row,
            column: ctx.column,
            email: ctx.email,
            user_id: ctx.user_id,
          }
          ctx.WebsocketController.updateClientPosition(
            ctx.client,
            ctx.update,
            err => {
              if (err) return reject(err)
              resolve()
            }
          )
        })
      })

      it("should send the update to the project room with the user's name", function (ctx) {
        ctx.WebsocketLoadBalancer.emitToRoom
          .calledWith(
            ctx.project_id,
            'clientTracking.clientUpdated',
            ctx.populatedCursorData
          )
          .should.equal(true)
      })

      it('should send the  cursor data to the connected user manager', async function (ctx) {
        await new Promise((resolve, reject) => {
          ctx.ConnectedUsersManager.updateUserPosition
            .calledWith(
              ctx.project_id,
              ctx.client.publicId,
              {
                _id: ctx.user_id,
                email: ctx.email,
                first_name: ctx.first_name,
                last_name: ctx.last_name,
              },
              {
                row: ctx.row,
                column: ctx.column,
                doc_id: ctx.doc_id,
              }
            )
            .should.equal(true)
          resolve()
        })
      })

      it('should increment the update-client-position metric at 0.1 frequency', function (ctx) {
        ctx.metrics.inc
          .calledWith('editor.update-client-position', 0.1)
          .should.equal(true)
      })
    })

    describe('with a logged in user who has no last_name set', function () {
      beforeEach(async function (ctx) {
        await new Promise((resolve, reject) => {
          ctx.client.ol_context = {
            project_id: ctx.project_id,
            first_name: (ctx.first_name = 'Douglas'),
            last_name: undefined,
            email: (ctx.email = 'joe@example.com'),
            user_id: (ctx.user_id = 'user-id-123'),
          }

          ctx.populatedCursorData = {
            doc_id: ctx.doc_id,
            id: ctx.client.publicId,
            name: `${ctx.first_name}`,
            row: ctx.row,
            column: ctx.column,
            email: ctx.email,
            user_id: ctx.user_id,
          }
          ctx.WebsocketController.updateClientPosition(
            ctx.client,
            ctx.update,
            err => {
              if (err) return reject(err)
              resolve()
            }
          )
        })
      })

      it("should send the update to the project room with the user's name", function (ctx) {
        ctx.WebsocketLoadBalancer.emitToRoom
          .calledWith(
            ctx.project_id,
            'clientTracking.clientUpdated',
            ctx.populatedCursorData
          )
          .should.equal(true)
      })

      it('should send the  cursor data to the connected user manager', async function (ctx) {
        await new Promise((resolve, reject) => {
          ctx.ConnectedUsersManager.updateUserPosition
            .calledWith(
              ctx.project_id,
              ctx.client.publicId,
              {
                _id: ctx.user_id,
                email: ctx.email,
                first_name: ctx.first_name,
                last_name: undefined,
              },
              {
                row: ctx.row,
                column: ctx.column,
                doc_id: ctx.doc_id,
              }
            )
            .should.equal(true)
          resolve()
        })
      })

      it('should increment the update-client-position metric at 0.1 frequency', function (ctx) {
        ctx.metrics.inc
          .calledWith('editor.update-client-position', 0.1)
          .should.equal(true)
      })
    })

    describe('with a logged in user who has no first_name set', function () {
      beforeEach(async function (ctx) {
        await new Promise((resolve, reject) => {
          ctx.client.ol_context = {
            project_id: ctx.project_id,
            first_name: undefined,
            last_name: (ctx.last_name = 'Adams'),
            email: (ctx.email = 'joe@example.com'),
            user_id: (ctx.user_id = 'user-id-123'),
          }

          ctx.populatedCursorData = {
            doc_id: ctx.doc_id,
            id: ctx.client.publicId,
            name: `${ctx.last_name}`,
            row: ctx.row,
            column: ctx.column,
            email: ctx.email,
            user_id: ctx.user_id,
          }
          ctx.WebsocketController.updateClientPosition(
            ctx.client,
            ctx.update,
            err => {
              if (err) return reject(err)
              resolve()
            }
          )
        })
      })

      it("should send the update to the project room with the user's name", function (ctx) {
        ctx.WebsocketLoadBalancer.emitToRoom
          .calledWith(
            ctx.project_id,
            'clientTracking.clientUpdated',
            ctx.populatedCursorData
          )
          .should.equal(true)
      })

      it('should send the  cursor data to the connected user manager', async function (ctx) {
        await new Promise((resolve, reject) => {
          ctx.ConnectedUsersManager.updateUserPosition
            .calledWith(
              ctx.project_id,
              ctx.client.publicId,
              {
                _id: ctx.user_id,
                email: ctx.email,
                first_name: undefined,
                last_name: ctx.last_name,
              },
              {
                row: ctx.row,
                column: ctx.column,
                doc_id: ctx.doc_id,
              }
            )
            .should.equal(true)
          resolve()
        })
      })

      it('should increment the update-client-position metric at 0.1 frequency', function (ctx) {
        ctx.metrics.inc
          .calledWith('editor.update-client-position', 0.1)
          .should.equal(true)
      })
    })
    describe('with a logged in user who has no names set', function () {
      beforeEach(async function (ctx) {
        await new Promise((resolve, reject) => {
          ctx.client.ol_context = {
            project_id: ctx.project_id,
            first_name: undefined,
            last_name: undefined,
            email: (ctx.email = 'joe@example.com'),
            user_id: (ctx.user_id = 'user-id-123'),
          }
          ctx.WebsocketController.updateClientPosition(
            ctx.client,
            ctx.update,
            err => {
              if (err) return reject(err)
              resolve()
            }
          )
        })
      })

      it('should send the update to the project name with no name', function (ctx) {
        ctx.WebsocketLoadBalancer.emitToRoom
          .calledWith(ctx.project_id, 'clientTracking.clientUpdated', {
            doc_id: ctx.doc_id,
            id: ctx.client.publicId,
            user_id: ctx.user_id,
            name: '',
            row: ctx.row,
            column: ctx.column,
            email: ctx.email,
          })
          .should.equal(true)
      })
    })

    describe('with an anonymous user', function () {
      beforeEach(async function (ctx) {
        await new Promise((resolve, reject) => {
          ctx.client.ol_context = {
            project_id: ctx.project_id,
          }
          ctx.WebsocketController.updateClientPosition(
            ctx.client,
            ctx.update,
            err => {
              if (err) return reject(err)
              resolve()
            }
          )
        })
      })

      it('should send the update to the project room with no name', function (ctx) {
        ctx.WebsocketLoadBalancer.emitToRoom
          .calledWith(ctx.project_id, 'clientTracking.clientUpdated', {
            doc_id: ctx.doc_id,
            id: ctx.client.publicId,
            name: '',
            row: ctx.row,
            column: ctx.column,
          })
          .should.equal(true)
      })

      it('should not send cursor data to the connected user manager', async function (ctx) {
        await new Promise((resolve, reject) => {
          ctx.ConnectedUsersManager.updateUserPosition.called.should.equal(
            false
          )
          resolve()
        })
      })
    })

    describe('on a project whose file tree lives in history', function () {
      beforeEach(async function (ctx) {
        ctx.AuthorizationManager.assertClientCanViewProject = sinon
          .stub()
          .callsArgWith(1, null)
        ctx.AuthorizationManager.assertClientCanViewProjectAndDoc = sinon.stub()
        ctx.update = {
          doc_id: (ctx.pathname = 'chapters/main.tex'),
          row: ctx.row,
          column: ctx.column,
        }
        ctx.client.ol_context = {
          project_id: ctx.project_id,
          first_name: (ctx.first_name = 'Douglas'),
          last_name: (ctx.last_name = 'Adams'),
          email: (ctx.email = 'joe@example.com'),
          user_id: (ctx.user_id = 'user-id-123'),
          ot_migration_stage: 11,
        }
        await new Promise((resolve, reject) => {
          ctx.WebsocketController.updateClientPosition(
            ctx.client,
            ctx.update,
            err => {
              if (err) return reject(err)
              resolve()
            }
          )
        })
      })

      it('should check that the client can view the project, not a doc of it', function (ctx) {
        expect(ctx.AuthorizationManager.assertClientCanViewProject).to.have.been
          .called
        expect(ctx.AuthorizationManager.assertClientCanViewProjectAndDoc).to.not
          .have.been.called
      })

      it('should send the update to the project room', function (ctx) {
        expect(ctx.WebsocketLoadBalancer.emitToRoom).to.have.been.calledWith(
          ctx.project_id,
          'clientTracking.clientUpdated',
          {
            doc_id: ctx.pathname,
            id: ctx.client.publicId,
            name: `${ctx.first_name} ${ctx.last_name}`,
            row: ctx.row,
            column: ctx.column,
            email: ctx.email,
            user_id: ctx.user_id,
          }
        )
      })

      it('should record the position against the pathname', function (ctx) {
        expect(
          ctx.ConnectedUsersManager.updateUserPosition
        ).to.have.been.calledWith(
          ctx.project_id,
          ctx.client.publicId,
          {
            _id: ctx.user_id,
            email: ctx.email,
            first_name: ctx.first_name,
            last_name: ctx.last_name,
          },
          {
            row: ctx.row,
            column: ctx.column,
            doc_id: ctx.pathname,
          }
        )
      })
    })

    describe('when the client has disconnected', function () {
      beforeEach(async function (ctx) {
        await new Promise((resolve, reject) => {
          ctx.client.disconnected = true
          ctx.AuthorizationManager.assertClientCanViewProjectAndDoc =
            sinon.stub()
          ctx.WebsocketController.updateClientPosition(
            ctx.client,
            ctx.update,
            (...args) => {
              ctx.callback(...args)
              if (args[0]) return reject(args[0])
              resolve()
            }
          )
        })
      })

      it('should call the callback with no details', function (ctx) {
        expect(ctx.callback.args[0]).to.deep.equal([])
      })

      it('should not check permissions', function (ctx) {
        expect(
          ctx.AuthorizationManager.assertClientCanViewProjectAndDoc.called
        ).to.equal(false)
      })
    })
  })

  describe('applyOtUpdate', function () {
    beforeEach(function (ctx) {
      ctx.update = { op: [{ p: 12, i: 'foo' }] }
      ctx.client.ol_context.user_id = ctx.user_id
      ctx.client.ol_context.project_id = ctx.project_id
      ctx.WebsocketController._assertClientCanApplyUpdate = sinon
        .stub()
        .yields()
      ctx.DocumentUpdaterManager.queueChange = sinon.stub().callsArg(3)
    })

    describe('succesfully', function () {
      beforeEach(function (ctx) {
        ctx.WebsocketController.applyOtUpdate(
          ctx.client,
          ctx.doc_id,
          ctx.update,
          ctx.callback
        )
      })

      it('should set the source of the update to the client id', function (ctx) {
        ctx.update.meta.source.should.equal(ctx.client.publicId)
      })

      it('should set the user_id of the update to the user id', function (ctx) {
        ctx.update.meta.user_id.should.equal(ctx.user_id)
      })

      it('should queue the update', function (ctx) {
        ctx.DocumentUpdaterManager.queueChange
          .calledWith(ctx.project_id, ctx.doc_id, ctx.update)
          .should.equal(true)
      })

      it('should call the callback', function (ctx) {
        ctx.callback.called.should.equal(true)
      })

      it('should increment the doc updates', function (ctx) {
        ctx.metrics.inc.calledWith('editor.doc-update').should.equal(true)
      })
    })

    describe('unsuccessfully', function () {
      beforeEach(function (ctx) {
        ctx.client.disconnect = sinon.stub()
        ctx.DocumentUpdaterManager.queueChange = sinon
          .stub()
          .callsArgWith(3, (ctx.error = new Error('Something went wrong')))
        ctx.WebsocketController.applyOtUpdate(
          ctx.client,
          ctx.doc_id,
          ctx.update,
          ctx.callback
        )
      })

      it('should disconnect the client', function (ctx) {
        ctx.client.disconnect.called.should.equal(true)
      })

      it('should not log an error', function (ctx) {
        ctx.logger.error.called.should.equal(false)
      })

      it('should call the callback with the error', function (ctx) {
        ctx.callback.calledWith(ctx.error).should.equal(true)
      })
    })

    describe('when not authorized', function () {
      beforeEach(function (ctx) {
        ctx.client.disconnect = sinon.stub()
        ctx.WebsocketController._assertClientCanApplyUpdate = sinon
          .stub()
          .yields((ctx.error = new Error('not authorized')))
        ctx.WebsocketController.applyOtUpdate(
          ctx.client,
          ctx.doc_id,
          ctx.update,
          ctx.callback
        )
      })

      // This happens in a setTimeout to allow the client a chance to receive the error first.
      // I'm not sure how to unit test, but it is acceptance tested.
      // it "should disconnect the client", ->
      // 	@client.disconnect.called.should.equal true

      it('should not log a warning', function (ctx) {
        ctx.logger.warn.called.should.equal(false)
      })

      it('should call the callback with the error', function (ctx) {
        ctx.callback.calledWith(ctx.error).should.equal(true)
      })
    })

    describe('counting updates by privilege level', function () {
      function applyUpdateAs(ctx, privilegeLevel, op) {
        ctx.client.ol_context.privilege_level = privilegeLevel
        ctx.WebsocketController.applyOtUpdate(
          ctx.client,
          ctx.doc_id,
          { op },
          ctx.callback
        )
      }

      function expectCounted(ctx, privilegeLevel, deleteOrUndo) {
        expect(ctx.metrics.inc).to.have.been.calledWith(
          'editor.doc-update.by-privilege-level',
          1,
          { privilegeLevel, deleteOrUndo }
        )
      }

      it('counts a reviewer delete as a delete or undo', function (ctx) {
        applyUpdateAs(ctx, 'review', [{ d: 'foo', p: 3 }])
        expectCounted(ctx, 'review', 'true')
      })

      it('counts a reviewer undo insert as a delete or undo', function (ctx) {
        applyUpdateAs(ctx, 'review', [{ i: 'foo', p: 3, u: true }])
        expectCounted(ctx, 'review', 'true')
      })

      it('counts a reviewer plain insert as not a delete or undo', function (ctx) {
        applyUpdateAs(ctx, 'review', [{ i: 'foo', p: 3 }])
        expectCounted(ctx, 'review', 'false')
      })

      it('counts a comment-only update as not a delete or undo', function (ctx) {
        applyUpdateAs(ctx, 'readOnly', [{ c: 'foo', p: 3, t: 'thread-id' }])
        expectCounted(ctx, 'readOnly', 'false')
      })

      it('counts an editor delete under the editor privilege level', function (ctx) {
        applyUpdateAs(ctx, 'readAndWrite', [{ d: 'foo', p: 3 }])
        expectCounted(ctx, 'readAndWrite', 'true')
      })

      it('counts an update as a delete or undo when a later op deletes', function (ctx) {
        applyUpdateAs(ctx, 'review', [
          { i: 'a', p: 0 },
          { d: 'b', p: 5 },
        ])
        expectCounted(ctx, 'review', 'true')
      })

      it('counts only updates that pass authorization', function (ctx) {
        ctx.client.disconnect = sinon.stub()
        ctx.WebsocketController._assertClientCanApplyUpdate = sinon.stub()
        ctx.WebsocketController._assertClientCanApplyUpdate
          .onFirstCall()
          .yields(new Error('not authorized'))
        ctx.WebsocketController._assertClientCanApplyUpdate
          .onSecondCall()
          .yields()
        applyUpdateAs(ctx, 'review', [{ d: 'foo', p: 3 }])
        applyUpdateAs(ctx, 'review', [{ d: 'foo', p: 3 }])
        expect(ctx.metrics.inc.withArgs('editor.doc-update.by-privilege-level'))
          .to.have.been.calledOnce
      })
    })

    describe('update_too_large', function () {
      beforeEach(async function (ctx) {
        await new Promise((resolve, reject) => {
          ctx.client.disconnect = sinon.stub()
          ctx.client.emit = sinon.stub()
          ctx.client.ol_context.user_id = ctx.user_id
          ctx.client.ol_context.project_id = ctx.project_id
          const error = new UpdateTooLargeError(7372835)
          ctx.DocumentUpdaterManager.queueChange = sinon
            .stub()
            .callsArgWith(3, error)
          ctx.WebsocketController.applyOtUpdate(
            ctx.client,
            ctx.doc_id,
            ctx.update,
            ctx.callback
          )
          setTimeout(() => resolve(), 1)
        })
      })

      it('should call the callback with no error', function (ctx) {
        ctx.callback.called.should.equal(true)
        ctx.callback.args[0].should.deep.equal([])
      })

      it('should log a warning with the size and context', function (ctx) {
        ctx.logger.warn.called.should.equal(true)
        ctx.logger.warn.args[0].should.deep.equal([
          {
            userId: ctx.user_id,
            projectId: ctx.project_id,
            docId: ctx.doc_id,
            updateSize: 7372835,
          },
          'update is too large',
        ])
      })

      describe('after 100ms', function () {
        beforeEach(async function () {
          await new Promise(resolve => {
            setTimeout(resolve, 100)
          })
        })

        it('should send an otUpdateError the client', function (ctx) {
          ctx.client.emit.calledWith('otUpdateError').should.equal(true)
        })

        it('should disconnect the client', function (ctx) {
          ctx.client.disconnect.called.should.equal(true)
        })
      })

      describe('when the client disconnects during the next 100ms', function () {
        beforeEach(async function (ctx) {
          await new Promise((resolve, reject) => {
            ctx.client.disconnected = true
            setTimeout(resolve, 100)
          })
        })

        it('should not send an otUpdateError the client', function (ctx) {
          ctx.client.emit.calledWith('otUpdateError').should.equal(false)
        })

        it('should not disconnect the client', function (ctx) {
          ctx.client.disconnect.called.should.equal(false)
        })

        it('should increment the editor.doc-update.disconnected metric with a status', function (ctx) {
          expect(
            ctx.metrics.inc.calledWith('editor.doc-update.disconnected', 1, {
              status: 'at-otUpdateError',
            })
          ).to.equal(true)
        })
      })
    })
  })

  function assertAuthorizationOutcome(err, target, methodNames, ctx) {
    if (target === 'reject') {
      expect(err).to.exist
      expect(err.name).to.equal('NotAuthorizedError')
      for (const name of methodNames) {
        expect(ctx.AuthorizationManager[name]).to.not.have.been.called
      }
    } else {
      expect(err).to.be.null
      expect(ctx.AuthorizationManager[target]).to.have.been.calledOnce
      for (const other of methodNames.filter(name => name !== target)) {
        expect(ctx.AuthorizationManager[other]).to.not.have.been.called
      }
    }
  }

  describe('_assertClientCanApplyUpdate', function () {
    const SAMPLE_UPDATES = {
      shareJsTextInsert: { op: [{ i: 'foo', p: 42 }] },
      shareJsTextDelete: { op: [{ d: 'foo', p: 42 }] },
      shareJsComment: { op: [{ c: 'bar', p: 132 }] },
      shareJsTrackChanges: {
        op: [{ i: 'foo', p: 42 }],
        meta: { tc: '123456' },
      },
      historyOtTextInsert: { op: [{ textOperation: ['hello'] }] },
      historyOtTextDelete: { op: [{ textOperation: [-3] }] },
      historyOtAddComment: {
        op: [{ commentId: 'c-1', ranges: [{ pos: 0, length: 5 }] }],
      },
      historyOtDeleteComment: { op: [{ deleteComment: 'c-1' }] },
      historyOtResolveComment: {
        op: [{ commentId: 'c-1', resolved: true }],
      },
      historyOtTrackChangesInsert: {
        op: [
          {
            textOperation: [
              {
                i: 'x',
                tracking: {
                  type: 'insert',
                  userId: 'u-1',
                  ts: '2026-07-15',
                },
              },
            ],
          },
        ],
      },
      historyOtTrackChangesDelete: {
        op: [
          {
            textOperation: [
              {
                r: 3,
                tracking: {
                  type: 'delete',
                  userId: 'u-1',
                  ts: '2026-07-15',
                },
              },
            ],
          },
        ],
      },
    }

    beforeEach(function (ctx) {
      ctx.edit_update = {
        op: [
          { i: 'foo', p: 42 },
          { c: 'bar', p: 132 },
        ],
      } // comments may still be in an edit op
      ctx.comment_update = { op: [{ c: 'bar', p: 132 }] }
      ctx.AuthorizationManager.assertClientCanEditProjectAndDoc = sinon.stub()
      ctx.AuthorizationManager.assertClientCanReviewProjectAndDoc = sinon.stub()
      ctx.AuthorizationManager.assertClientCanViewProjectAndDoc = sinon.stub()
    })

    describe('with a read-write client', function () {
      it('should return successfully', async function (ctx) {
        await new Promise((resolve, reject) => {
          ctx.AuthorizationManager.assertClientCanEditProjectAndDoc.yields(null)
          ctx.WebsocketController._assertClientCanApplyUpdate(
            ctx.client,
            ctx.doc_id,
            ctx.edit_update,
            error => {
              expect(error).to.be.null
              resolve()
            }
          )
        })
      })
    })

    describe('with a read-only client and an edit op', function () {
      it('should return an error', async function (ctx) {
        await new Promise((resolve, reject) => {
          ctx.AuthorizationManager.assertClientCanEditProjectAndDoc.yields(
            new Error('not authorized')
          )
          ctx.AuthorizationManager.assertClientCanViewProjectAndDoc.yields(null)
          ctx.WebsocketController._assertClientCanApplyUpdate(
            ctx.client,
            ctx.doc_id,
            ctx.edit_update,
            error => {
              expect(error.message).to.equal('not authorized')
              resolve()
            }
          )
        })
      })
    })

    describe('with a read-only client and a comment op', function () {
      it('should return successfully', async function (ctx) {
        await new Promise((resolve, reject) => {
          ctx.AuthorizationManager.assertClientCanEditProjectAndDoc.yields(
            new Error('not authorized')
          )
          ctx.AuthorizationManager.assertClientCanViewProjectAndDoc.yields(null)
          ctx.WebsocketController._assertClientCanApplyUpdate(
            ctx.client,
            ctx.doc_id,
            ctx.comment_update,
            error => {
              expect(error).to.be.null
              resolve()
            }
          )
        })
      })
    })

    describe('with a restricted client', function () {
      it('all updates are rejected outright', async function (ctx) {
        ctx.client.ol_context.is_restricted_user = true

        for (const [name, update] of Object.entries(SAMPLE_UPDATES)) {
          const error = await new Promise(resolve => {
            ctx.WebsocketController._assertClientCanApplyUpdate(
              ctx.client,
              ctx.doc_id,
              update,
              resolve
            )
          })
          expect(error, `expected ${name} to be rejected`).to.exist
          expect(error.name).to.equal('NotAuthorizedError')
        }
      })
    })

    describe('with a totally unauthorized client', function () {
      it('should return an error', async function (ctx) {
        await new Promise((resolve, reject) => {
          ctx.AuthorizationManager.assertClientCanEditProjectAndDoc.yields(
            new Error('not authorized')
          )
          ctx.AuthorizationManager.assertClientCanViewProjectAndDoc.yields(
            new Error('not authorized')
          )
          ctx.WebsocketController._assertClientCanApplyUpdate(
            ctx.client,
            ctx.doc_id,
            ctx.comment_update,
            error => {
              expect(error.message).to.equal('not authorized')
              resolve()
            }
          )
        })
      })
    })

    describe('with a review client', function () {
      it('op with tc should succeed', async function (ctx) {
        await new Promise((resolve, reject) => {
          ctx.AuthorizationManager.assertClientCanEditProjectAndDoc.yields(
            new Error('not authorized')
          )
          ctx.AuthorizationManager.assertClientCanViewProjectAndDoc.yields(null)
          ctx.AuthorizationManager.assertClientCanReviewProjectAndDoc.yields(
            null
          )
          ctx.WebsocketController._assertClientCanApplyUpdate(
            ctx.client,
            ctx.doc_id,
            { op: [{ p: 10, i: 'a' }], meta: { tc: '123456' } },
            error => {
              expect(error).to.be.null
              resolve()
            }
          )
        })
      })

      it('op without tc should fail', async function (ctx) {
        await new Promise((resolve, reject) => {
          ctx.AuthorizationManager.assertClientCanEditProjectAndDoc.yields(
            new Error('not authorized')
          )
          ctx.AuthorizationManager.assertClientCanViewProjectAndDoc.yields(null)
          ctx.AuthorizationManager.assertClientCanReviewProjectAndDoc.yields(
            null
          )
          ctx.WebsocketController._assertClientCanApplyUpdate(
            ctx.client,
            ctx.doc_id,
            { op: [{ p: 10, i: 'a' }] },
            error => {
              expect(error.message).to.equal('not authorized')
              resolve()
            }
          )
        })
      })
    })

    describe('with a history-OT client', function () {
      const DOC_ASSERTIONS = [
        'assertClientCanViewProjectAndDoc',
        'assertClientCanReviewProjectAndDoc',
        'assertClientCanEditProjectAndDoc',
      ]

      const tracking = {
        insert: { type: 'insert', userId: 'user-id-123', ts: '2026-07-15' },
        delete: { type: 'delete', userId: 'user-id-123', ts: '2026-07-15' },
        none: { type: 'none' },
      }

      beforeEach(function (ctx) {
        ctx.client.ol_context.user_id = ctx.user_id
        ctx.client.ol_context.history_author = ctx.user_id
      })

      async function expectRoutedTo(ctx, target, update) {
        for (const name of DOC_ASSERTIONS) {
          ctx.AuthorizationManager[name].yields(
            target === 'reject' || name === target
              ? null
              : new Error('not authorized')
          )
        }
        const err = await new Promise(resolve => {
          ctx.WebsocketController._assertClientCanApplyUpdate(
            ctx.client,
            ctx.doc_id,
            update,
            resolve
          )
        })
        assertAuthorizationOutcome(err, target, DOC_ASSERTIONS, ctx)
      }

      it('should route an add-comment op to view access', async function (ctx) {
        await expectRoutedTo(ctx, 'assertClientCanViewProjectAndDoc', {
          op: [{ commentId: 'comment-id', ranges: [{ pos: 0, length: 3 }] }],
        })
      })

      it('should route a tracked insertion to review access', async function (ctx) {
        await expectRoutedTo(ctx, 'assertClientCanReviewProjectAndDoc', {
          op: [{ textOperation: [5, { i: 'x', tracking: tracking.insert }] }],
        })
      })

      it('should route a tracked deletion to review access', async function (ctx) {
        await expectRoutedTo(ctx, 'assertClientCanReviewProjectAndDoc', {
          op: [{ textOperation: [{ r: 3, tracking: tracking.delete }] }],
        })
      })

      it('should route accepting a tracked change (clearing tracking) to edit access', async function (ctx) {
        await expectRoutedTo(ctx, 'assertClientCanEditProjectAndDoc', {
          op: [{ textOperation: [{ r: 3, tracking: tracking.none }] }],
        })
      })

      it('should route an untracked insertion to edit access', async function (ctx) {
        await expectRoutedTo(ctx, 'assertClientCanEditProjectAndDoc', {
          op: [{ textOperation: ['plain'] }],
        })
      })

      it('should route an untracked deletion to edit access', async function (ctx) {
        await expectRoutedTo(ctx, 'assertClientCanEditProjectAndDoc', {
          op: [{ textOperation: [-3] }],
        })
      })

      it('should route a mix of tracked and untracked ops to edit access', async function (ctx) {
        await expectRoutedTo(ctx, 'assertClientCanEditProjectAndDoc', {
          op: [
            { textOperation: [{ i: 'x', tracking: tracking.insert }] },
            { textOperation: ['plain'] },
          ],
        })
      })

      it('should route an op that is both a text edit and a comment to edit access', async function (ctx) {
        // EditOperationBuilder resolves textOperation first, so an op carrying comment fields as well is still applied as a text edit.
        await expectRoutedTo(ctx, 'assertClientCanEditProjectAndDoc', {
          op: [
            {
              textOperation: ['permanent'],
              commentId: 'comment-id',
              ranges: [{ pos: 0, length: 3 }],
            },
          ],
        })
      })

      it('should route a resolve-comment op to edit access', async function (ctx) {
        // Only add-comment ops (commentId + ranges) are recognised as comment
        // updates; resolving a comment currently requires edit access.
        await expectRoutedTo(ctx, 'assertClientCanEditProjectAndDoc', {
          op: [{ commentId: 'comment-id', resolved: true }],
        })
      })

      it('should reject a tracked insertion naming another user as its author', async function (ctx) {
        await expectRoutedTo(ctx, 'reject', {
          op: [
            {
              textOperation: [
                { i: 'x', tracking: { ...tracking.insert, userId: 'other' } },
              ],
            },
          ],
        })
      })

      it('should reject a tracked deletion naming another user as its author', async function (ctx) {
        await expectRoutedTo(ctx, 'reject', {
          op: [
            {
              textOperation: [
                { r: 3, tracking: { ...tracking.delete, userId: 'other' } },
              ],
            },
          ],
        })
      })

      it('should reject a tracked change from an anonymous client', async function (ctx) {
        ctx.client.ol_context.user_id = 'anonymous-user'
        ctx.client.ol_context.history_author = null
        await expectRoutedTo(ctx, 'reject', {
          op: [
            {
              textOperation: [
                {
                  i: 'x',
                  tracking: { ...tracking.insert, userId: 'anonymous' },
                },
              ],
            },
          ],
        })
      })

      it('should route a permanent history-OT insertion carrying meta.tc to edit access', async function (ctx) {
        // meta.tc is a legacy (sharejs) tracked-changes id seed and is
        // meaningless for history-OT, where tracking is carried by the op.
        // A review-only client must not be able to make a permanent edit by
        // attaching it.
        await expectRoutedTo(ctx, 'assertClientCanEditProjectAndDoc', {
          op: [{ textOperation: ['permanent untracked text'] }],
          meta: { tc: 'tracked-change-id' },
        })
      })

      it('should route a permanent history-OT deletion carrying meta.tc to edit access', async function (ctx) {
        await expectRoutedTo(ctx, 'assertClientCanEditProjectAndDoc', {
          op: [{ textOperation: [-3] }],
          meta: { tc: 'tracked-change-id' },
        })
      })
    })
  })

  describe('applyHistoryOt', function () {
    const EDITOR_ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301'
    const HISTORY_ID = 'history-id-456'
    // Shapes the rpc schema accepts, though these tests bypass it: ObjectId
    // comment ids, and tracking props with a user and a timestamp.
    const COMMENT_ID = '65b9d7fb2a1b2c3d4e5f6a7e'
    const USER_ID = '65b9d7fb2a1b2c3d4e5f6a7f'
    const OTHER_USER_ID = '65b9d7fb2a1b2c3d4e5f6a70'
    const TRACKING = {
      type: 'insert',
      userId: USER_ID,
      ts: '2025-01-02T03:04:05.678Z',
    }

    const SAMPLE_OPERATIONS = {
      addFile: [{ pathname: 'new.tex', file: { hash: 'a' } }],
      moveFile: [{ pathname: 'a.tex', newPathname: 'b.tex' }],
      removeFile: [{ pathname: 'a.tex', newPathname: '' }],
      setMetadata: [{ pathname: 'a.tex', metadata: { main: true } }],
      plainTextInsert: [{ pathname: 'a.tex', textOperation: ['hello'] }],
      plainTextDelete: [{ pathname: 'a.tex', textOperation: [-3] }],
      commentOnly: [
        {
          pathname: 'a.tex',
          commentId: COMMENT_ID,
          ranges: [{ pos: 0, length: 1 }],
        },
      ],
      trackedChangesInsert: [
        {
          pathname: 'a.tex',
          textOperation: [3, { i: 'inserted', tracking: TRACKING }],
        },
      ],
      trackedChangesDelete: [
        {
          pathname: 'a.tex',
          textOperation: [
            {
              r: 3,
              tracking: {
                type: 'delete',
                userId: TRACKING.userId,
                ts: TRACKING.ts,
              },
            },
          ],
        },
      ],
    }

    function makeChange(operations) {
      return {
        operations,
        timestamp: '2025-01-02T03:04:05.678Z',
      }
    }

    beforeEach(function (ctx) {
      ctx.user_id = USER_ID
      ctx.client.ol_context = {
        project_id: ctx.project_id,
        user_id: ctx.user_id,
        history_author: ctx.user_id,
        history_id: HISTORY_ID,
        ot_migration_stage: 11,
        privilege_level: 'owner',
      }
      ctx.client.historyClientId = EDITOR_ID
      ctx.client.transport = 'websocket'
      ctx.client.disconnect = sinon.stub()
      ctx.client.emit = sinon.stub()
      ctx.AuthorizationManager.assertClientCanEditProject = sinon
        .stub()
        .yields(null)
      ctx.AuthorizationManager.assertClientCanReviewProject = sinon
        .stub()
        .yields(null)
      ctx.AuthorizationManager.assertClientCanViewProject = sinon
        .stub()
        .yields(null)
      // Applied with nothing to rebase onto: history returns the change as sent.
      ctx.HistoryV1Manager.applyChange = sinon
        .stub()
        .callsFake(async (historyId, projectId, baseVersion, change) => ({
          status: 'applied',
          latestVersion: 8,
          change,
        }))
    })

    it('should stamp the author, the editor id and forward to history', async function (ctx) {
      const change = makeChange([{ pathname: 'new.tex', file: { hash: 'a' } }])

      await new Promise(resolve => {
        ctx.WebsocketController.applyHistoryOt(ctx.client, change, 7, resolve)
      })

      expect(ctx.HistoryV1Manager.applyChange).to.have.been.calledWith(
        HISTORY_ID,
        ctx.project_id,
        7,
        change
      )
      expect(change.v2Authors).to.deep.equal([ctx.user_id])
      expect(change.origin).to.deep.equal({
        kind: 'editor',
        historyClientId: EDITOR_ID,
      })
    })

    it('should pass the outcome back unchanged', async function (ctx) {
      ctx.HistoryV1Manager.applyChange = sinon
        .stub()
        .resolves({ status: 'dedupe', latestVersion: 12 })

      const result = await new Promise((resolve, reject) => {
        ctx.WebsocketController.applyHistoryOt(
          ctx.client,
          makeChange([{ pathname: 'a.tex', file: { hash: 'a' } }]),
          7,
          (err, result) => (err ? reject(err) : resolve(result))
        )
      })

      expect(result).to.deep.equal({ status: 'dedupe', latestVersion: 12 })
    })

    it('should record an author of null as null', async function (ctx) {
      // What an anonymous connection and one with no session user both hold, decided when they joined.
      ctx.client.ol_context.history_author = null
      const change = makeChange([{ pathname: 'a.tex', file: { hash: 'a' } }])

      await new Promise(resolve => {
        ctx.WebsocketController.applyHistoryOt(ctx.client, change, 7, resolve)
      })

      expect(change.v2Authors).to.deep.equal([null])
    })

    describe('when the change is too large to submit', function () {
      beforeEach(function (ctx) {
        ctx.HistoryV1Manager.applyChange = sinon
          .stub()
          .rejects(new UpdateTooLargeError(9999999))
      })

      it('reports an error rather than a bare success', async function (ctx) {
        // A bare callback() would read as "your change landed" for a change
        // that was never written.
        const { err, result } = await new Promise(resolve => {
          ctx.WebsocketController.applyHistoryOt(
            ctx.client,
            makeChange([{ pathname: 'big.tex', file: { content: 'x' } }]),
            7,
            (err, result) => resolve({ err, result })
          )
        })

        expect(err).to.exist
        expect(err.info.code).to.equal('UpdateTooLarge')
        expect(result).to.not.exist
      })

      it('does not emit or disconnect', async function (ctx) {
        await new Promise(resolve => {
          ctx.WebsocketController.applyHistoryOt(
            ctx.client,
            makeChange([{ pathname: 'big.tex', file: { content: 'x' } }]),
            7,
            resolve
          )
        })

        expect(ctx.client.emit).to.not.have.been.called
        expect(ctx.client.disconnect).to.not.have.been.called
      })
    })

    describe('gating', function () {
      it('should reject a project below the file-tree stage', async function (ctx) {
        ctx.client.ol_context.ot_migration_stage = 10

        const err = await new Promise(resolve => {
          ctx.WebsocketController.applyHistoryOt(
            ctx.client,
            makeChange([{ pathname: 'a.tex', file: { hash: 'a' } }]),
            7,
            resolve
          )
        })

        expect(err.info.code).to.equal('HistoryOTNotMigrated')
        expect(ctx.HistoryV1Manager.applyChange).to.not.have.been.called
      })

      it('should reject a client that sent no historyClientId', async function (ctx) {
        delete ctx.client.historyClientId

        const err = await new Promise(resolve => {
          ctx.WebsocketController.applyHistoryOt(
            ctx.client,
            makeChange([{ pathname: 'a.tex', file: { hash: 'a' } }]),
            7,
            resolve
          )
        })

        expect(err.info.code).to.equal('MissingHistoryClientId')
        expect(ctx.HistoryV1Manager.applyChange).to.not.have.been.called
      })

      it('should reject when the client has not joined a project', async function (ctx) {
        ctx.client.ol_context = {}

        const err = await new Promise(resolve => {
          ctx.WebsocketController.applyHistoryOt(
            ctx.client,
            makeChange([{ pathname: 'a.tex', file: { hash: 'a' } }]),
            7,
            resolve
          )
        })

        expect(err.info.code).to.equal('NotJoined')
        expect(err.message).to.equal('no project_id found on client')
        expect(ctx.HistoryV1Manager.applyChange).to.not.have.been.called
      })
    })

    describe('when applying the change fails', function () {
      it('reports a gate refusal as not allowed on the callback and does not disconnect', async function (ctx) {
        ctx.AuthorizationManager.assertClientCanEditProject = sinon
          .stub()
          .yields(new Errors.NotAuthorizedError())

        const err = await new Promise(resolve => {
          ctx.WebsocketController.applyHistoryOt(
            ctx.client,
            makeChange([{ pathname: 'new.tex', file: { hash: 'a' } }]),
            7,
            resolve
          )
        })

        expect(err.info.code).to.equal('ChangeNotAllowed')
        expect(ctx.client.emit).to.not.have.been.called
        expect(ctx.client.disconnect).to.not.have.been.called

        await new Promise(resolve => setTimeout(resolve, 100))

        expect(ctx.client.disconnect).to.not.have.been.called
      })

      it('reports an invalid change on the callback and does not disconnect', async function (ctx) {
        ctx.HistoryV1Manager.applyChange = sinon
          .stub()
          .rejects(
            new CodedError('change rejected by history', 'InvalidChange')
          )

        const err = await new Promise(resolve => {
          ctx.WebsocketController.applyHistoryOt(
            ctx.client,
            makeChange([{ pathname: 'a.tex', textOperation: ['x'] }]),
            7,
            resolve
          )
        })

        expect(err.info.code).to.equal('InvalidChange')
        expect(ctx.client.emit).to.not.have.been.called
        expect(ctx.client.disconnect).to.not.have.been.called

        await new Promise(resolve => setTimeout(resolve, 100))

        expect(ctx.client.disconnect).to.not.have.been.called
      })

      it('reports history being unavailable on the callback and does not disconnect', async function (ctx) {
        ctx.HistoryV1Manager.applyChange = sinon
          .stub()
          .rejects(
            new CodedError('history is unavailable', 'HistoryUnavailable')
          )

        const err = await new Promise(resolve => {
          ctx.WebsocketController.applyHistoryOt(
            ctx.client,
            makeChange([{ pathname: 'a.tex', file: { hash: 'a' } }]),
            7,
            resolve
          )
        })

        expect(err.info.code).to.equal('HistoryUnavailable')
        expect(ctx.client.emit).to.not.have.been.called
        expect(ctx.client.disconnect).to.not.have.been.called

        await new Promise(resolve => setTimeout(resolve, 100))

        expect(ctx.client.disconnect).to.not.have.been.called
      })
    })

    describe('access level required by the operations', function () {
      const ASSERTIONS = [
        'assertClientCanViewProject',
        'assertClientCanReviewProject',
        'assertClientCanEditProject',
      ]

      async function expectLevel(ctx, assertion, operations) {
        const err = await new Promise(resolve => {
          ctx.WebsocketController.applyHistoryOt(
            ctx.client,
            makeChange(operations),
            7,
            resolve
          )
        })
        if (assertion === 'reject') {
          expect(err?.info?.code).to.equal('ChangeNotAllowed')
          expect(err.cause.name).to.equal('NotAuthorizedError')
          for (const name of ASSERTIONS) {
            expect(ctx.AuthorizationManager[name]).to.not.have.been.called
          }
          expect(ctx.HistoryV1Manager.applyChange).to.not.have.been.called
          expect(ctx.client.disconnect).to.not.have.been.called
        } else {
          assertAuthorizationOutcome(err, assertion, ASSERTIONS, ctx)
        }
      }

      it('all changes are rejected outright for a restricted user', async function (ctx) {
        ctx.client.ol_context.is_restricted_user = true

        for (const [name, operations] of Object.entries(SAMPLE_OPERATIONS)) {
          const err = await new Promise(resolve => {
            ctx.WebsocketController.applyHistoryOt(
              ctx.client,
              makeChange(operations),
              7,
              resolve
            )
          })
          expect(
            err?.info?.code,
            `expected ${name} to be refused as ChangeNotAllowed`
          ).to.equal('ChangeNotAllowed')
          expect(err.cause.name).to.equal('NotAuthorizedError')
          expect(ctx.HistoryV1Manager.applyChange).to.not.have.been.called
        }
      })

      it('adding a file needs edit access', async function (ctx) {
        await expectLevel(ctx, 'assertClientCanEditProject', [
          { pathname: 'new.tex', file: { hash: 'a' } },
        ])
      })

      it('moving a file needs edit access', async function (ctx) {
        await expectLevel(ctx, 'assertClientCanEditProject', [
          { pathname: 'a.tex', newPathname: 'b.tex' },
        ])
      })

      it('removing a file needs edit access', async function (ctx) {
        // A remove is a move to the empty pathname.
        await expectLevel(ctx, 'assertClientCanEditProject', [
          { pathname: 'a.tex', newPathname: '' },
        ])
      })

      it('setting file metadata needs edit access', async function (ctx) {
        await expectLevel(ctx, 'assertClientCanEditProject', [
          { pathname: 'a.tex', metadata: { main: true } },
        ])
      })

      it('a plain text edit needs edit access', async function (ctx) {
        await expectLevel(ctx, 'assertClientCanEditProject', [
          { pathname: 'a.tex', textOperation: ['hello'] },
        ])
      })

      // TODO(history-ot reviewers): unskip once reviewing works where the file tree is in history.
      // eslint-disable-next-line @vitest/no-disabled-tests
      it.skip('a comment-only change needs only view access', async function (ctx) {
        await expectLevel(ctx, 'assertClientCanViewProject', [
          {
            pathname: 'a.tex',
            commentId: COMMENT_ID,
            ranges: [{ pos: 0, length: 1 }],
          },
        ])
      })

      // TODO(history-ot reviewers): unskip once reviewing works where the file tree is in history.
      // eslint-disable-next-line @vitest/no-disabled-tests
      it.skip('a tracked-changes-only change needs review access', async function (ctx) {
        await expectLevel(ctx, 'assertClientCanReviewProject', [
          {
            pathname: 'a.tex',
            textOperation: [3, { i: 'inserted', tracking: TRACKING }],
          },
        ])
      })

      // TODO(history-ot reviewers): unskip once reviewing works where the file tree is in history.
      // eslint-disable-next-line @vitest/no-disabled-tests
      it.skip('an operation that is both a tracked change and a comment needs review access', async function (ctx) {
        await expectLevel(ctx, 'assertClientCanReviewProject', [
          {
            pathname: 'a.tex',
            textOperation: [3, { i: 'inserted', tracking: TRACKING }],
            commentId: COMMENT_ID,
            ranges: [{ pos: 0, length: 1 }],
          },
        ])
      })

      it('a comment-only change needs edit access', async function (ctx) {
        await expectLevel(ctx, 'assertClientCanEditProject', [
          {
            pathname: 'a.tex',
            commentId: COMMENT_ID,
            ranges: [{ pos: 0, length: 1 }],
          },
        ])
      })

      it('a tracked-changes-only change needs edit access', async function (ctx) {
        await expectLevel(ctx, 'assertClientCanEditProject', [
          {
            pathname: 'a.tex',
            textOperation: [3, { i: 'inserted', tracking: TRACKING }],
          },
        ])
      })

      it('an operation that is both a text edit and a comment needs edit access', async function (ctx) {
        // EditOperationBuilder resolves textOperation first, so history applies this as a permanent edit however it is classified here.
        await expectLevel(ctx, 'assertClientCanEditProject', [
          {
            pathname: 'a.tex',
            textOperation: ['permanent'],
            commentId: COMMENT_ID,
            ranges: [{ pos: 0, length: 1 }],
          },
        ])
      })

      it('an operation that is both a tracked change and a comment needs edit access', async function (ctx) {
        await expectLevel(ctx, 'assertClientCanEditProject', [
          {
            pathname: 'a.tex',
            textOperation: [3, { i: 'inserted', tracking: TRACKING }],
            commentId: COMMENT_ID,
            ranges: [{ pos: 0, length: 1 }],
          },
        ])
      })

      it('takes the strictest level across a mixed change', async function (ctx) {
        // A comment op alongside a file add must not let a viewer through.
        await expectLevel(ctx, 'assertClientCanEditProject', [
          {
            pathname: 'a.tex',
            commentId: COMMENT_ID,
            ranges: [{ pos: 0, length: 1 }],
          },
          { pathname: 'new.tex', file: { hash: 'a' } },
        ])
      })

      it('routes a tracked change alongside a plain edit to edit access', async function (ctx) {
        await expectLevel(ctx, 'assertClientCanEditProject', [
          {
            pathname: 'a.tex',
            textOperation: [3, { i: 'x', tracking: TRACKING }],
          },
          { pathname: 'b.tex', textOperation: ['permanent'] },
        ])
      })

      it('refuses a tracked insertion naming another user as its author', async function (ctx) {
        await expectLevel(ctx, 'reject', [
          {
            pathname: 'a.tex',
            textOperation: [
              3,
              { i: 'x', tracking: { ...TRACKING, userId: OTHER_USER_ID } },
            ],
          },
        ])
      })

      it('refuses a tracked deletion naming another user as its author', async function (ctx) {
        await expectLevel(ctx, 'reject', [
          {
            pathname: 'a.tex',
            textOperation: [
              {
                r: 3,
                tracking: {
                  ...TRACKING,
                  type: 'delete',
                  userId: OTHER_USER_ID,
                },
              },
            ],
          },
        ])
      })

      it('refuses a change whose later operation names another author', async function (ctx) {
        await expectLevel(ctx, 'reject', [
          {
            pathname: 'a.tex',
            textOperation: [3, { i: 'x', tracking: TRACKING }],
          },
          {
            pathname: 'b.tex',
            textOperation: [
              { i: 'y', tracking: { ...TRACKING, userId: OTHER_USER_ID } },
            ],
          },
        ])
      })

      it('refuses a tracked change from an anonymous client', async function (ctx) {
        ctx.client.ol_context.user_id = 'anonymous-user'
        ctx.client.ol_context.history_author = null
        await expectLevel(ctx, 'reject', [
          {
            pathname: 'a.tex',
            textOperation: [3, { i: 'x', tracking: TRACKING }],
          },
        ])
      })

      it("lets anyone who may edit clear another user's tracking", async function (ctx) {
        await expectLevel(ctx, 'assertClientCanEditProject', [
          {
            pathname: 'a.tex',
            textOperation: [{ r: 3, tracking: { type: 'none' } }],
          },
        ])
      })

      it('does not forward the change when authorization fails', async function (ctx) {
        ctx.AuthorizationManager.assertClientCanEditProject = sinon
          .stub()
          .yields(new Errors.NotAuthorizedError())

        const err = await new Promise(resolve => {
          ctx.WebsocketController.applyHistoryOt(
            ctx.client,
            makeChange([{ pathname: 'new.tex', file: { hash: 'a' } }]),
            7,
            resolve
          )
        })

        expect(err.info.code).to.equal('ChangeNotAllowed')
        expect(ctx.HistoryV1Manager.applyChange).to.not.have.been.called
      })
    })

    describe('reporting comment lifecycle actions to web', function () {
      const OTHER_COMMENT_ID = '65b9d7fb2a1b2c3d4e5f6a80'
      const RANGES = [{ pos: 0, length: 5 }]

      beforeEach(function (ctx) {
        ctx.WebApiManager.promises = {
          notifyCommentLifecycleActions: sinon.stub().resolves(),
        }
      })

      // One request per change: each entry is the actions it carried. The
      // change's id, the last argument, is checked on its own.
      function reported(ctx) {
        return ctx.WebApiManager.promises.notifyCommentLifecycleActions
          .getCalls()
          .map(call => call.args.slice(0, 3))
      }

      async function apply(ctx, operations) {
        await new Promise(resolve => {
          ctx.WebsocketController.applyHistoryOt(
            ctx.client,
            makeChange(operations),
            7,
            resolve
          )
        })
      }

      it('should report the change the actions came in, so a resend is recognised', async function (ctx) {
        await apply(ctx, [
          { pathname: 'main.tex', commentId: COMMENT_ID, resolved: true },
        ])

        const [call] =
          ctx.WebApiManager.promises.notifyCommentLifecycleActions.getCalls()
        expect(call.args[3]).to.equal(
          `${EDITOR_ID}:${ctx.user_id}:${new Date('2025-01-02T03:04:05.678Z').getTime()}`
        )
      })

      it('should report resolving a comment', async function (ctx) {
        await apply(ctx, [
          { pathname: 'main.tex', commentId: COMMENT_ID, resolved: true },
        ])

        expect(reported(ctx)).to.deep.equal([
          [
            ctx.project_id,
            ctx.user_id,
            [{ threadId: COMMENT_ID, action: 'resolve' }],
          ],
        ])
      })

      it('should report reopening a comment', async function (ctx) {
        await apply(ctx, [
          { pathname: 'main.tex', commentId: COMMENT_ID, resolved: false },
        ])

        expect(reported(ctx)).to.deep.equal([
          [
            ctx.project_id,
            ctx.user_id,
            [{ threadId: COMMENT_ID, action: 'reopen' }],
          ],
        ])
      })

      it('should report deleting a comment', async function (ctx) {
        await apply(ctx, [{ pathname: 'main.tex', deleteComment: COMMENT_ID }])

        expect(reported(ctx)).to.deep.equal([
          [
            ctx.project_id,
            ctx.user_id,
            [{ threadId: COMMENT_ID, action: 'delete' }],
          ],
        ])
      })

      it('should report a comment re-added in the resolved state', async function (ctx) {
        await apply(ctx, [
          {
            pathname: 'main.tex',
            commentId: COMMENT_ID,
            ranges: RANGES,
            resolved: true,
          },
        ])

        expect(reported(ctx)).to.deep.equal([
          [
            ctx.project_id,
            ctx.user_id,
            [{ threadId: COMMENT_ID, action: 'resolve' }],
          ],
        ])
      })

      it('should report nothing for a comment added unresolved', async function (ctx) {
        // Indistinguishable from a comment being created, which chat already has.
        await apply(ctx, [
          {
            pathname: 'main.tex',
            commentId: COMMENT_ID,
            ranges: RANGES,
            resolved: false,
          },
        ])

        expect(reported(ctx)).to.deep.equal([])
      })

      it('should report nothing for a new comment', async function (ctx) {
        await apply(ctx, [
          { pathname: 'main.tex', commentId: COMMENT_ID, ranges: RANGES },
        ])

        expect(reported(ctx)).to.deep.equal([])
      })

      it('should report nothing for a text edit', async function (ctx) {
        await apply(ctx, [
          { pathname: 'main.tex', textOperation: [5, 'hello'] },
        ])

        expect(reported(ctx)).to.deep.equal([])
      })

      it('should report every action in one change as one request, in order', async function (ctx) {
        // An offline client replays everything as one change, so the request
        // count must not grow with the number of comments touched.
        await apply(ctx, [
          { pathname: 'main.tex', commentId: COMMENT_ID, resolved: true },
          { pathname: 'other.tex', deleteComment: OTHER_COMMENT_ID },
          { pathname: 'main.tex', commentId: COMMENT_ID, resolved: false },
        ])

        expect(reported(ctx)).to.deep.equal([
          [
            ctx.project_id,
            ctx.user_id,
            [
              { threadId: COMMENT_ID, action: 'resolve' },
              { threadId: OTHER_COMMENT_ID, action: 'delete' },
              { threadId: COMMENT_ID, action: 'reopen' },
            ],
          ],
        ])
      })

      it('should report the actions in the change history wrote', async function (ctx) {
        ctx.HistoryV1Manager.applyChange = sinon.stub().resolves({
          status: 'applied',
          latestVersion: 8,
          change: makeChange([
            { pathname: 'other.tex', deleteComment: OTHER_COMMENT_ID },
          ]),
        })

        await apply(ctx, [
          { pathname: 'main.tex', commentId: COMMENT_ID, resolved: true },
        ])

        expect(reported(ctx)).to.deep.equal([
          [
            ctx.project_id,
            ctx.user_id,
            [{ threadId: OTHER_COMMENT_ID, action: 'delete' }],
          ],
        ])
      })

      it('should report nothing for an action the rebase dropped', async function (ctx) {
        // A resolve on a comment another change deleted first.
        ctx.HistoryV1Manager.applyChange = sinon.stub().resolves({
          status: 'applied',
          latestVersion: 8,
          change: makeChange([
            { pathname: 'main.tex', noOp: true },
            { pathname: 'main.tex', textOperation: [5, 'hello'] },
          ]),
        })

        await apply(ctx, [
          { pathname: 'main.tex', commentId: COMMENT_ID, resolved: true },
          { pathname: 'main.tex', textOperation: [5, 'hello'] },
        ])

        expect(reported(ctx)).to.deep.equal([])
      })

      it('should report from the change as sent when history does not return one', async function (ctx) {
        // A history-v1 deployed before it returned the change.
        ctx.HistoryV1Manager.applyChange = sinon
          .stub()
          .resolves({ status: 'applied', latestVersion: 8 })

        await apply(ctx, [
          { pathname: 'main.tex', commentId: COMMENT_ID, resolved: true },
        ])

        expect(reported(ctx)).to.deep.equal([
          [
            ctx.project_id,
            ctx.user_id,
            [{ threadId: COMMENT_ID, action: 'resolve' }],
          ],
        ])
      })

      it('should still report a change history had already applied', async function (ctx) {
        // A resend after a lost response: the change is in the document, so
        // chat must hear of it. Chat keeps the first resolve's timestamp.
        ctx.HistoryV1Manager.applyChange = sinon
          .stub()
          .callsFake(async (historyId, projectId, baseVersion, change) => ({
            status: 'dedupe',
            latestVersion: 8,
            change,
          }))

        await apply(ctx, [
          { pathname: 'main.tex', commentId: COMMENT_ID, resolved: true },
        ])

        expect(reported(ctx)).to.deep.equal([
          [
            ctx.project_id,
            ctx.user_id,
            [{ threadId: COMMENT_ID, action: 'resolve' }],
          ],
        ])
      })

      it('should report nothing for an action a resent change lost in its rebase', async function (ctx) {
        // A lost response after a rebase: history returns the change the
        // earlier attempt wrote.
        ctx.HistoryV1Manager.applyChange = sinon.stub().resolves({
          status: 'dedupe',
          latestVersion: 8,
          change: makeChange([
            { pathname: 'main.tex', noOp: true },
            { pathname: 'main.tex', textOperation: [5, 'hello'] },
          ]),
        })

        await apply(ctx, [
          { pathname: 'main.tex', commentId: COMMENT_ID, resolved: true },
          { pathname: 'main.tex', textOperation: [5, 'hello'] },
        ])

        expect(reported(ctx)).to.deep.equal([])
      })

      it('should report nothing when the rebase left no operations', async function (ctx) {
        ctx.HistoryV1Manager.applyChange = sinon
          .stub()
          .resolves({ status: 'no-op', latestVersion: 8 })

        await apply(ctx, [
          { pathname: 'main.tex', commentId: COMMENT_ID, resolved: true },
        ])

        expect(reported(ctx)).to.deep.equal([])
      })

      it('should report nothing for an anonymous client', async function (ctx) {
        // Web has no user to record the action against.
        ctx.client.ol_context.user_id = 'anonymous-user'

        await apply(ctx, [
          { pathname: 'main.tex', commentId: COMMENT_ID, resolved: true },
        ])

        expect(reported(ctx)).to.deep.equal([])
      })

      it('should answer the client only once the report is done', async function (ctx) {
        // The client sends its next change on the answer, which keeps one
        // client's reports in order.
        let finishReport
        ctx.WebApiManager.promises.notifyCommentLifecycleActions = sinon
          .stub()
          .returns(
            new Promise(resolve => {
              finishReport = resolve
            })
          )
        const answered = sinon.stub()

        ctx.WebsocketController.applyHistoryOt(
          ctx.client,
          makeChange([
            { pathname: 'main.tex', commentId: COMMENT_ID, resolved: true },
          ]),
          7,
          answered
        )
        await vi.waitFor(() => {
          expect(ctx.WebApiManager.promises.notifyCommentLifecycleActions).to
            .have.been.calledOnce
        })
        expect(answered).to.not.have.been.called

        finishReport()
        await vi.waitFor(() => {
          expect(answered).to.have.been.calledOnceWith(null, {
            status: 'applied',
            latestVersion: 8,
          })
        })
      })

      it('should log a failed report, which is all a failure produces', async function (ctx) {
        const error = new Error('web is down')
        ctx.WebApiManager.promises.notifyCommentLifecycleActions = sinon
          .stub()
          .rejects(error)

        await apply(ctx, [
          { pathname: 'main.tex', commentId: COMMENT_ID, resolved: true },
        ])

        ctx.logger.warn.should.have.been.calledWith(
          {
            err: error,
            projectId: ctx.project_id,
            actions: [{ threadId: COMMENT_ID, action: 'resolve' }],
          },
          'failed to notify web of comment lifecycle actions'
        )
      })

      it('should answer the client even when the report fails', async function (ctx) {
        ctx.WebApiManager.promises.notifyCommentLifecycleActions = sinon
          .stub()
          .rejects(new Error('web is down'))

        const result = await new Promise((resolve, reject) => {
          ctx.WebsocketController.applyHistoryOt(
            ctx.client,
            makeChange([
              { pathname: 'main.tex', commentId: COMMENT_ID, resolved: true },
            ]),
            7,
            (err, result) => (err ? reject(err) : resolve(result))
          )
        })

        expect(result).to.deep.equal({ status: 'applied', latestVersion: 8 })
      })
    })
  })

  describe('applyOtUpdate with a tracked change naming another author', function () {
    it('should refuse it without queueing it', async function (ctx) {
      ctx.client.ol_context = {
        project_id: ctx.project_id,
        user_id: ctx.user_id,
        history_author: ctx.user_id,
      }
      ctx.client.disconnect = sinon.stub()
      ctx.AuthorizationManager.assertClientCanReviewProjectAndDoc = sinon
        .stub()
        .yields(null)
      ctx.DocumentUpdaterManager.queueChange = sinon.stub().callsArg(3)

      const err = await new Promise(resolve => {
        ctx.WebsocketController.applyOtUpdate(
          ctx.client,
          'doc-id',
          {
            op: [
              {
                textOperation: [
                  {
                    i: 'x',
                    tracking: {
                      type: 'insert',
                      userId: 'other-user-id',
                      ts: '2026-07-15',
                    },
                  },
                ],
              },
            ],
          },
          resolve
        )
      })

      expect(err.name).to.equal('NotAuthorizedError')
      expect(ctx.DocumentUpdaterManager.queueChange).to.not.have.been.called
    })
  })

  describe('applyOtUpdate on a migrated project', function () {
    it('should refuse to forward to document-updater', async function (ctx) {
      ctx.client.ol_context = {
        project_id: ctx.project_id,
        user_id: ctx.user_id,
        ot_migration_stage: 11,
      }
      ctx.DocumentUpdaterManager.queueChange = sinon.stub()

      const err = await new Promise(resolve => {
        ctx.WebsocketController.applyOtUpdate(
          ctx.client,
          'doc-id',
          { op: [{ i: 'foo', p: 0 }] },
          resolve
        )
      })

      expect(err.info.code).to.equal('HistoryOTMigrated')
      expect(ctx.DocumentUpdaterManager.queueChange).to.not.have.been.called
    })
  })
})
