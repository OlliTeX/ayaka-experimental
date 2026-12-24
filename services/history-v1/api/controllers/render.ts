import HTTPStatus from 'http-status'
import type { Response } from 'express'

function makeErrorRenderer(status: number) {
  return (res: Response, message?: string) => {
    res.status(status).json({ message: message || HTTPStatus[status] })
  }
}

export default {
  badRequest: makeErrorRenderer(HTTPStatus.BAD_REQUEST),
  notFound: makeErrorRenderer(HTTPStatus.NOT_FOUND),
  unprocessableEntity: makeErrorRenderer(HTTPStatus.UNPROCESSABLE_ENTITY),
  conflict: makeErrorRenderer(HTTPStatus.CONFLICT),
  requestEntityTooLarge: makeErrorRenderer(HTTPStatus.REQUEST_ENTITY_TOO_LARGE),
}
