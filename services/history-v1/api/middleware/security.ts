import basicAuth from 'basic-auth'
import type {
  Express,
  Request,
  Response,
  NextFunction,
  RequestHandler,
} from 'express'
import Settings from '@overleaf/settings'
import HTTPStatus from 'http-status'
import jwt from 'jsonwebtoken'
import tsscmp from 'tsscmp'
import { parseReq, z } from '@overleaf/validation-tools'
import schemas from '../schema.ts'

type HttpError = Error & {
  statusCode?: number
  headers?: Record<string, string>
}

type JWTAuthMode = 'jwt' | 'token' | 'either'

type DecodedJWT = { project_id: string | number }

// middleware schema is non-strict: it validates only the field this
// middleware consumes; the route schema stays responsible for strictness
const tokenQuerySchema = z.object({
  query: z.object({ token: z.string().optional() }),
})

export function hasValidBasicAuthCredentials(req: Request) {
  const credentials = basicAuth(req)
  if (!credentials) return false
  if (credentials.name !== 'staging') return false

  const password = Settings.basicHttpAuth.password
  if (password && tsscmp(credentials.pass, password)) return true

  // Support an old password so we can change the password without downtime.
  if (Settings.basicHttpAuth.oldPassword) {
    const oldPassword = Settings.basicHttpAuth.oldPassword
    if (oldPassword && tsscmp(credentials.pass, oldPassword)) return true
  }

  return false
}

export function setupSSL(app: Express) {
  const httpsOnly = Settings.httpsOnly
  if (!httpsOnly) {
    return
  }
  app.enable('trust proxy')
  app.use(function (req: Request, res: Response, next: NextFunction) {
    if (req.protocol === 'https') {
      next()
      return
    }
    if (req.method === 'GET' || req.method === 'HEAD') {
      res.redirect('https://' + req.headers.host + req.url)
    } else {
      res
        .status(HTTPStatus.FORBIDDEN)
        .send('Please use HTTPS when submitting data to this server.')
    }
  })
}

export function setupBasicHttpAuthForSwaggerDocs(app: Express) {
  app.use('/docs', function (req: Request, res: Response, next: NextFunction) {
    if (hasValidBasicAuthCredentials(req)) {
      return next()
    }

    res.header('WWW-Authenticate', 'Basic realm="Application"')
    res.status(HTTPStatus.UNAUTHORIZED).end()
  })
}

export function configureJWTAuth(mode: JWTAuthMode = 'jwt'): RequestHandler {
  return function handleJWTAuth(
    req: Request,
    res: Response,
    next: NextFunction
  ) {
    if (hasValidBasicAuthCredentials(req)) {
      return next()
    }

    let token
    // Rollout-temporary: reading req.query.token directly on main; log-only
    // while REQ_VALIDATION_MODE=log rolls this new call site out.
    const { query } = parseReq(req, tokenQuerySchema, { logOnly: true })
    if ((mode === 'either' || mode === 'token') && query.token) {
      token = query.token
    } else if (
      (mode === 'either' || mode === 'jwt') &&
      req.headers.authorization &&
      req.headers.authorization.split(' ')[0] === 'Bearer'
    ) {
      token = req.headers.authorization.split(' ')[1]
    }

    if (!token) {
      const err: HttpError = new Error('jwt missing')
      err.statusCode = HTTPStatus.UNAUTHORIZED
      err.headers = { 'WWW-Authenticate': 'Bearer' }
      return next(err)
    }

    let decoded: DecodedJWT
    try {
      decoded = decodeJWT(token)
    } catch (error) {
      if (
        error instanceof jwt.JsonWebTokenError ||
        error instanceof jwt.TokenExpiredError
      ) {
        const err: HttpError = new Error(error.message)
        err.statusCode = HTTPStatus.UNAUTHORIZED
        err.headers = {
          'WWW-Authenticate': 'Bearer error="invalid_token"',
        }
        return next(err)
      }
      throw error
    }

    const { params } = parseReq(req, schemas.projectId, {
      fallbackSchema: schemas.projectIdFallbackSchema,
    })
    // FIXME: narrow params instead of asserting; the inferred type allows a missing project_id
    if (decoded.project_id.toString() !== params!.project_id!.toString()) {
      const err: HttpError = new Error('Wrong project_id')
      err.statusCode = HTTPStatus.FORBIDDEN
      return next(err)
    }

    Object.assign(req, { jwt: decoded })
    next()
  }
}

/**
 * Verify and decode the given JSON Web Token
 */
function decodeJWT(token: string): DecodedJWT {
  const key = Settings.jwtAuth.key
  const algorithm = Settings.jwtAuth.algorithm
  try {
    // FIXME: parse the decoded JWT payload with zod instead of asserting its shape
    return jwt.verify(token, key, { algorithms: [algorithm] }) as DecodedJWT
  } catch (err) {
    // Support an old key so we can change the key without downtime.
    if (Settings.jwtAuth.oldKey) {
      const oldKey = Settings.jwtAuth.oldKey
      // FIXME: parse the decoded JWT payload with zod instead of asserting its shape
      return jwt.verify(token, oldKey, {
        algorithms: [algorithm],
      }) as DecodedJWT
    } else {
      throw err
    }
  }
}

export function handleBasicAuth(
  req: Request,
  res: Response,
  next: NextFunction
) {
  if (hasValidBasicAuthCredentials(req)) {
    return next()
  }
  const error: HttpError = new Error()
  error.statusCode = HTTPStatus.UNAUTHORIZED
  error.headers = { 'WWW-Authenticate': 'Basic realm="Application"' }
  return next(error)
}

export function getAuthHandlers() {
  if (!Settings.jwtAuth?.key || !Settings.basicHttpAuth?.password) {
    throw new Error('missing authentication env vars')
  }

  return {
    jwt: configureJWTAuth('jwt'),
    token: configureJWTAuth('token'),
    either: configureJWTAuth('either'),
    basic: handleBasicAuth,
  }
}
