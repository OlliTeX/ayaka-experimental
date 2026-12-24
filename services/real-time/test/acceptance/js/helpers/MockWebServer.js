 
// TODO: This file was created by bulk-decaffeinate.
// Fix any style issues and re-enable lint.
/*
 * decaffeinate suggestions:
 * DS102: Remove unnecessary code created because of implicit returns
 * DS207: Consider shorter variations of null checks
 * Full docs: https://github.com/decaffeinate/decaffeinate/blob/master/docs/suggestions.md
 */
import sinon from 'sinon'
import express from 'express'
import { z, zz, parseReq } from '@overleaf/validation-tools'

let MockWebServer

// Mirrors the request shape of web's real POST /project/:project_id/join route (see WebApiManager.joinProject).
const joinProjectRequestSchema = z.object({
  params: z.strictObject({
    project_id: zz.objectId(),
  }),
  body: z.strictObject({
    // 'anonymous-user' is a valid sentinel, not always a real user id
    userId: zz.objectId().or(z.literal('anonymous-user')),
    anonymousAccessToken: z.string().optional(),
  }),
})

// Mirrors the request shape of web's internal wait-for-compile route (see WebApiManager.waitForCompile).
const waitForCompileRequestSchema = z.object({
  params: z.strictObject({
    project_id: zz.objectId(),
    build_id: zz.buildId(),
  }),
  body: z.strictObject({
    userId: zz.objectId().or(z.literal('anonymous-user')),
    remoteIp: z.string(),
    compileGroup: zz.compileGroup(),
    compileBackendClass: zz.compileBackendClass().nullish(),
    clsiServerId: zz.clsiServerId().nullish(),
    stateVersion: z.number().int().nonnegative().optional(),
  }),
})

export default MockWebServer = {
  projects: {},
  privileges: {},
  userMetadata: {},
  projectHistory: {},

  createMockProject(projectId, privileges, project, metadataByUser, history) {
    MockWebServer.privileges[projectId] = privileges
    MockWebServer.userMetadata[projectId] = metadataByUser
    // Kept beside `project`, as web returns it: the history id is not
    // forwarded to the browser.
    MockWebServer.projectHistory[projectId] = history
    return (MockWebServer.projects[projectId] = project)
  },

  inviteUserToProject(projectId, user, privileges) {
    MockWebServer.privileges[projectId][user._id] = privileges
    MockWebServer.userMetadata[projectId][user._id] = user
  },

  joinProject(projectId, userId, anonymousAccessToken, callback) {
    if (callback == null) {
      callback = function () {}
    }
    const project = MockWebServer.projects[projectId]
    const privilegeLevel =
      MockWebServer.privileges[projectId]?.[userId] ||
      MockWebServer.privileges[projectId]?.[anonymousAccessToken]
    const userMetadata = MockWebServer.userMetadata[projectId]?.[userId]
    return callback(null, project, privilegeLevel, userMetadata)
  },

  waitForCompileRequest(req, res) {
    const { params, body } = parseReq(req, waitForCompileRequestSchema)
    MockWebServer.waitForCompileRequests.push({ params, body })
    if (params.build_id === MockWebServer.runningBuildId) {
      // as web answers once its wait on clsi timed out
      return setTimeout(() => res.json({ status: 'pending' }), 50)
    }
    res.json({ status: 'success', buildId: params.build_id, outputFiles: [] })
  },

  waitForCompileRequests: [],

  runningBuildId: '1a18ef60069-0000000000000000',

  joinProjectRequest(req, res, next) {
    const { params, body } = parseReq(req, joinProjectRequestSchema)
    const { project_id: projectId } = params
    const { anonymousAccessToken, userId } = body
    if (projectId === '404404404404404404404404') {
      // not-found
      return res.status(404).send()
    }
    if (projectId === '403403403403403403403403') {
      // forbidden
      return res.status(403).send()
    }
    if (projectId === '429429429429429429429429') {
      // rate-limited
      return res.status(429).send()
    } else {
      return MockWebServer.joinProject(
        projectId,
        userId,
        anonymousAccessToken,
        (error, project, privilegeLevel, userMetadata) => {
          if (error != null) {
            return next(error)
          }
          if (!project) {
            return res.sendStatus(404)
          }
          const history = MockWebServer.projectHistory[projectId]
          return res.json({
            project,
            privilegeLevel,
            isRestrictedUser: !!userMetadata?.isRestrictedUser,
            isTokenMember: !!userMetadata?.isTokenMember,
            isInvitedMember: !!userMetadata?.isInvitedMember,
            historyId: history?.historyId,
            otMigrationStage: history?.otMigrationStage ?? 0,
          })
        }
      )
    }
  },

  running: false,
  run(callback) {
    if (callback == null) {
      callback = function () {}
    }
    if (MockWebServer.running) {
      return callback()
    }
    const app = express()
    app.use(express.json())
    app.post('/project/:project_id/join', MockWebServer.joinProjectRequest)
    app.post(
      '/internal/project/:project_id/build/:build_id/wait-for-compile',
      MockWebServer.waitForCompileRequest
    )
    return app
      .listen(3000, error => {
        MockWebServer.running = true
        return callback(error)
      })
      .on('error', error => {
        console.error('error starting MockWebServer:', error.message)
        return process.exit(1)
      })
  },
}

sinon.spy(MockWebServer, 'joinProject')
