import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import sinon from 'sinon'
import MockResponse from '../helpers/MockResponse.mjs'
import { setReqValidationModeForTests } from '@overleaf/validation-tools'

const modulePath = '../../../../app/src/Features/Metadata/MetaController.mjs'
const PROJECT_ID = '507f1f77bcf86cd799439011'
const DOC_ID = '507f191e810c19729de860ea'

describe('MetaController', function () {
  beforeEach(async function (ctx) {
    ctx.EditorRealTimeController = { emitToRoom: sinon.stub() }
    vi.doMock(
      '../../../../app/src/Features/Editor/EditorRealTimeController',
      () => ({ default: ctx.EditorRealTimeController })
    )
    ctx.MetadataController = (await import(modulePath)).default
  })

  afterEach(function () {
    setReqValidationModeForTests(null)
  })

  it('broadcasts a metadata update without extracting or returning document metadata', function (ctx) {
    const req = {
      params: { project_id: PROJECT_ID, doc_id: DOC_ID },
      body: { broadcast: true },
    }
    const res = new MockResponse(vi)

    ctx.MetadataController.broadcastMetadataForDoc(req, res)

    sinon.assert.calledOnce(ctx.EditorRealTimeController.emitToRoom)
    sinon.assert.calledWith(
      ctx.EditorRealTimeController.emitToRoom,
      PROJECT_ID,
      'metadata:updated'
    )
    expect(res.sendStatus).toHaveBeenCalledOnce()
    expect(res.sendStatus).toHaveBeenCalledWith(204)
    expect(res.json).not.toHaveBeenCalled()
  })

  it('accepts the legacy broadcast:false body for old editors', function (ctx) {
    const req = {
      params: { project_id: PROJECT_ID, doc_id: DOC_ID },
      body: { broadcast: false },
    }
    const res = new MockResponse(vi)

    ctx.MetadataController.broadcastMetadataForDoc(req, res)

    sinon.assert.calledWith(
      ctx.EditorRealTimeController.emitToRoom,
      PROJECT_ID,
      'metadata:updated'
    )
    expect(res.sendStatus).toHaveBeenCalledWith(204)
    expect(res.json).not.toHaveBeenCalled()
  })

  describe('request validation', function () {
    beforeEach(function () {
      setReqValidationModeForTests('enforce')
    })

    it('rejects a malformed document id', function (ctx) {
      const req = {
        params: { project_id: PROJECT_ID, doc_id: 'not-an-object-id' },
        body: { broadcast: true },
      }

      expect(() =>
        ctx.MetadataController.broadcastMetadataForDoc(req, new MockResponse(vi))
      ).toThrowError(expect.objectContaining({ name: 'InvalidParamsError' }))
      sinon.assert.notCalled(ctx.EditorRealTimeController.emitToRoom)
    })

    it('rejects an unrecognized body field', function (ctx) {
      const req = {
        params: { project_id: PROJECT_ID, doc_id: DOC_ID },
        body: { broadcast: true, evil: 'x' },
      }

      expect(() =>
        ctx.MetadataController.broadcastMetadataForDoc(req, new MockResponse(vi))
      ).toThrowError(expect.objectContaining({ name: 'InvalidRequestError' }))
      sinon.assert.notCalled(ctx.EditorRealTimeController.emitToRoom)
    })
  })
})
