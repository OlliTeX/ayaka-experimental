import express from 'express'
import { plainTextResponse } from './Response.mjs'

/*
    This wrapper is implemented specifically to handle "Premature Close" errors.
    These errors occur when the client cancels a request while static assets are being loaded.
    This issue is beyond our control, it can result in unnecessary log noise.
    Therefore, this wrapper is added to handle such errors.

    It also handles client errors raised by `send` for requests with failing
    preconditions or ranges (412 Precondition Failed, 416 Range Not
    Satisfiable). serve-static forwards these to the error handler, which would
    otherwise log them at error level and respond with a 500.
*/
function serveStaticWrapper(root, options) {
  const serveStatic = express.static(root, options)
  return (req, res, next) => {
    serveStatic(req, res, error => {
      if (!error) {
        return next()
      }

      const status = error.status ?? error.statusCode
      if (Number.isInteger(status) && status >= 400 && status < 500) {
        req.logger.addFields({ err: error })
        req.logger.setLevel('debug')
        if (res.headersSent) {
          return res.end()
        }
        // e.g. Content-Range for 416 responses
        for (const [name, value] of Object.entries(error.headers || {})) {
          res.setHeader(name, value)
        }
        res.status(status)
        return plainTextResponse(res, error.message)
      }

      if (
        error.code !== 'ERR_STREAM_PREMATURE_CLOSE' &&
        error.code !== 'ERR_STREAM_UNABLE_TO_PIPE'
      ) {
        return next(error)
      }

      req.logger.addFields({ err: error })
      req.logger.setLevel('debug')
      if (res.headersSent) {
        res.end()
      } else {
        res.status(400)
        plainTextResponse(res, 'Premature close')
      }
    })
  }
}

export default serveStaticWrapper
