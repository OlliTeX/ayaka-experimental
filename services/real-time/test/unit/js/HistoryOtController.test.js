import { vi, expect, describe, beforeEach, it } from 'vitest'

import sinon from 'sinon'
import MockClient from './helpers/MockClient.js'
import path from 'node:path'

const modulePath = path.join(
  import.meta.dirname,
  '../../../app/js/HistoryOtController'
)

describe('HistoryOtController', function () {
  const SENDER_PUBLIC_ID = 'P.sender'
  const SENDER_EDITOR_ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301'
  const SENDER_USER_ID = '65b9d7fb2a1b2c3d4e5f6a7b'

  beforeEach(async function (ctx) {
    ctx.project_id = 'project-id-123'
    // As applyHistoryOt stamps it: the author from the session, and the editor
    // id from the handshake.
    ctx.change = {
      operations: [{ pathname: 'new.tex', file: { hash: 'a' } }],
      timestamp: '2025-01-02T03:04:05.678Z',
      v2Authors: [SENDER_USER_ID],
      origin: { kind: 'editor', historyClientId: SENDER_EDITOR_ID },
    }
    ctx.message = {
      project_id: ctx.project_id,
      baseVersion: 7,
      change: ctx.change,
    }

    vi.doMock('@overleaf/settings', () => ({
      default: (ctx.settings = { checkEventOrder: false }),
    }))

    vi.doMock('../../../app/js/EventLogger', () => ({
      default: (ctx.EventLogger = { checkEventOrder: sinon.stub() }),
    }))

    ctx.HistoryOtController = (await import(modulePath)).default

    ctx.sender = new MockClient()
    ctx.sender.publicId = SENDER_PUBLIC_ID
    ctx.sender.historyClientId = SENDER_EDITOR_ID
    ctx.sender.ol_context = {
      user_id: SENDER_USER_ID,
      history_author: SENDER_USER_ID,
    }
    ctx.collaborator = new MockClient()
    ctx.collaborator.publicId = 'P.collaborator'
    ctx.collaborator.historyClientId = '5f2504e0-4f89-41d3-9a0c-0305e82c3399'
    ctx.collaborator.ol_context = {
      user_id: '65b9d7fb2a1b2c3d4e5f6a7c',
      history_author: '65b9d7fb2a1b2c3d4e5f6a7c',
    }

    ctx.io = {
      sockets: {
        clients: sinon.stub().returns([ctx.sender, ctx.collaborator]),
      },
    }
  })

  it('says nothing to the tab that submitted the change', function (ctx) {
    ctx.HistoryOtController.handleAppliedChangeMessage(
      ctx.io,
      ctx.message,
      ctx.project_id
    )

    expect(ctx.sender.emit).to.not.have.been.called
  })

  it('gives the change to a client claiming the editor id of another account', function (ctx) {
    // The editor id is client-supplied, so it must not decide alone who is
    // skipped.
    const impostor = new MockClient()
    impostor.publicId = 'P.impostor'
    impostor.historyClientId = SENDER_EDITOR_ID
    impostor.ol_context = {
      user_id: '65b9d7fb2a1b2c3d4e5f6a7d',
      history_author: '65b9d7fb2a1b2c3d4e5f6a7d',
    }
    ctx.io.sockets.clients.returns([impostor])

    ctx.HistoryOtController.handleAppliedChangeMessage(
      ctx.io,
      ctx.message,
      ctx.project_id
    )

    expect(impostor.emit).to.have.been.calledWith('historyOtUpdateApplied', {
      baseVersion: 7,
      change: ctx.change,
    })
  })

  it('says nothing to an anonymous tab that submitted the change', function (ctx) {
    // Anonymous connections all record a null author, so only the editor id
    // tells them apart.
    ctx.message.change = { ...ctx.change, v2Authors: [null] }
    ctx.sender.ol_context = { user_id: 'anonymous-user', history_author: null }

    ctx.HistoryOtController.handleAppliedChangeMessage(
      ctx.io,
      ctx.message,
      ctx.project_id
    )

    expect(ctx.sender.emit).to.not.have.been.called
    expect(ctx.collaborator.emit).to.have.been.called
  })

  it('gives everyone the change when it carries no historyClientId', function (ctx) {
    ctx.message.change = { ...ctx.change, origin: { kind: 'dropbox' } }

    ctx.HistoryOtController.handleAppliedChangeMessage(
      ctx.io,
      ctx.message,
      ctx.project_id
    )

    for (const client of [ctx.sender, ctx.collaborator]) {
      expect(client.emit).to.have.been.calledWith('historyOtUpdateApplied', {
        baseVersion: 7,
        change: ctx.message.change,
      })
    }
  })

  it('gives a client that presented no historyClientId the change', function (ctx) {
    ctx.sender.historyClientId = undefined

    ctx.HistoryOtController.handleAppliedChangeMessage(
      ctx.io,
      ctx.message,
      ctx.project_id
    )

    expect(ctx.sender.emit).to.have.been.calledWith('historyOtUpdateApplied', {
      baseVersion: 7,
      change: ctx.change,
    })
  })

  it('gives every other client the change itself', function (ctx) {
    ctx.HistoryOtController.handleAppliedChangeMessage(
      ctx.io,
      ctx.message,
      ctx.project_id
    )

    expect(ctx.collaborator.emit).to.have.been.calledWith(
      'historyOtUpdateApplied',
      { baseVersion: 7, change: ctx.change }
    )
  })

  it('emits once per client when the room lists one twice', function (ctx) {
    // socket.io v0.9 can return duplicate entries for a client.
    ctx.io.sockets.clients.returns([
      ctx.collaborator,
      ctx.collaborator,
      ctx.sender,
    ])

    ctx.HistoryOtController.handleAppliedChangeMessage(
      ctx.io,
      ctx.message,
      ctx.project_id
    )

    expect(ctx.collaborator.emit).to.have.been.calledOnce
  })

  it('does no work when nobody is connected', function (ctx) {
    ctx.io.sockets.clients.returns([])

    ctx.HistoryOtController.handleAppliedChangeMessage(
      ctx.io,
      ctx.message,
      ctx.project_id
    )

    expect(ctx.sender.emit).to.not.have.been.called
  })

  describe('with event-order checking enabled', function () {
    beforeEach(function (ctx) {
      ctx.settings.checkEventOrder = true
      ctx.message._id = 'hv1:host:rnd-1'
    })

    it('skips a duplicate message', function (ctx) {
      ctx.EventLogger.checkEventOrder.returns('duplicate')

      ctx.HistoryOtController.handleAppliedChangeMessage(
        ctx.io,
        ctx.message,
        ctx.project_id
      )

      expect(ctx.sender.emit).to.not.have.been.called
      expect(ctx.collaborator.emit).to.not.have.been.called
    })

    it('delivers a message that is not a duplicate', function (ctx) {
      ctx.EventLogger.checkEventOrder.returns('newEvent')

      ctx.HistoryOtController.handleAppliedChangeMessage(
        ctx.io,
        ctx.message,
        ctx.project_id
      )

      expect(ctx.collaborator.emit).to.have.been.called
    })
  })
})
