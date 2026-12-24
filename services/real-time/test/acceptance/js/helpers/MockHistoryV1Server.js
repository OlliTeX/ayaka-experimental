import sinon from 'sinon'
import express from 'express'
import { z, zz, parseReq } from '@overleaf/validation-tools'
import * as schemas from '@overleaf/editor-core/lib/schemas.js'

// Mirrors history-v1's applyChange request schema (project_import.ts), so a
// test fails if real-time stops sending what history-v1 expects.
const applyChangeRequestSchema = z.object({
  params: z.strictObject({
    project_id: z.string(),
  }),
  body: z.strictObject({
    projectId: zz.objectId(),
    baseVersion: z.number().int().min(0),
    change: schemas.rawHashedChange,
  }),
})
const MockHistoryV1Server = {
  // Set per test; when unset, the happy path.
  response: null,

  // Set per test to script a different behaviour per request, oldest first.
  responses: null,

  reset() {
    MockHistoryV1Server.response = null
    MockHistoryV1Server.responses = null
    MockHistoryV1Server.applyChange.resetHistory()
  },

  applyChange: sinon.stub(),

  applyChangeRequest(req, res) {
    const { params, body: requestBody } = parseReq(
      req,
      applyChangeRequestSchema
    )
    MockHistoryV1Server.applyChange(params.project_id, requestBody)
    const behaviour = MockHistoryV1Server.responses?.length
      ? MockHistoryV1Server.responses.shift()
      : MockHistoryV1Server.response
    if (behaviour == null) {
      // Applied with nothing to rebase onto, so history returns the change as
      // it was sent.
      return res.status(201).json({
        status: 'applied',
        latestVersion: 1,
        change: requestBody.change,
      })
    }
    if (behaviour.drop) {
      return req.socket.destroy()
    }
    if (behaviour.hang) {
      return
    }
    const { status, body } = behaviour
    if (body === undefined) {
      return res.sendStatus(status)
    }
    return res.status(status).json(body)
  },

  running: false,
  run(callback) {
    if (callback == null) {
      callback = function () {}
    }
    if (MockHistoryV1Server.running) {
      return callback()
    }
    const app = express()
    app.use(express.json({ limit: '10mb' }))
    app.post(
      '/api/projects/:project_id/changes/apply',
      MockHistoryV1Server.applyChangeRequest
    )
    return app
      .listen(3100, error => {
        MockHistoryV1Server.running = true
        return callback(error)
      })
      .on('error', error => {
        console.error('error starting MockHistoryV1Server:', error.message)
        return process.exit(1)
      })
  },
}

export default MockHistoryV1Server
