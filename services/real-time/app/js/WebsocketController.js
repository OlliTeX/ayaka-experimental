import OError from '@overleaf/o-error'
import logger from '@overleaf/logger'
import metrics from '@overleaf/metrics'
import WebApiManager from './WebApiManager.js'
import AuthorizationManager from './AuthorizationManager.js'
import DocumentUpdaterManager from './DocumentUpdaterManager.js'
import HistoryV1Manager from './HistoryV1Manager.js'
import ConnectedUsersManager from './ConnectedUsersManager.js'
import WebsocketLoadBalancer from './WebsocketLoadBalancer.js'
import RoomManager from './RoomManager.js'
import Errors from './Errors.js'
import {
  EditOperationBuilder,
  EDITOR_ORIGIN_KIND,
  editorChangeIdentity,
  Origin,
  namesAnotherTrackedChangeAuthor,
} from '@overleaf/editor-core'
import { HISTORY_FILE_TREE_STAGE } from '@overleaf/editor-core'

const {
  CodedError,
  NotAuthorizedError,
  NotJoinedError,
  ClientRequestedMissingOpsError,
} = Errors

const JOIN_DOC_CATCH_UP_LENGTH_BUCKETS = [
  0, 5, 10, 25, 50, 100, 150, 200, 250, 500, 1000,
]
const JOIN_DOC_CATCH_UP_AGE = [
  0,
  1,
  2,
  5,
  10,
  20,
  30,
  60,
  120,
  240,
  600,
  60 * 60,
  24 * 60 * 60,
].map(x => x * 1000)
const DELETE_OR_UNDO_UPDATES_BUCKETS = [0, 1, 10, 100, 1000]

let WebsocketController

export default WebsocketController = {
  // If the protocol version changes when the client reconnects,
  // it will force a full refresh of the page. Useful for non-backwards
  // compatible protocol changes. Use only in extreme need.
  PROTOCOL_VERSION: 2,

  joinProject(client, user, projectId, callback) {
    if (client.disconnected) {
      metrics.inc('editor.join-project.disconnected', 1, {
        status: 'immediately',
      })
      return callback()
    }

    const userId = user._id
    logger.info(
      {
        userId,
        projectId,
        clientId: client.id,
        remoteIp: client.remoteIp,
        userAgent: client.userAgent,
      },
      'user joining project'
    )
    metrics.inc('editor.join-project', 1, { status: client.transport })
    WebApiManager.joinProject(
      projectId,
      user,
      function (error, project, privilegeLevel, userMetadata, projectHistory) {
        if (error) {
          return callback(error)
        }
        if (client.disconnected) {
          logger.info(
            { userId, projectId, clientId: client.id },
            'client disconnected before joining project'
          )
          metrics.inc('editor.join-project.disconnected', 1, {
            status: 'after-web-api-call',
          })
          return callback()
        }

        if (!privilegeLevel) {
          return callback(new NotAuthorizedError())
        }

        client.ol_context = {}
        client.ol_context.privilege_level = privilegeLevel
        client.ol_context.user_id = userId
        // The author history records: an ObjectId, or null for a connection that joined anonymously. The raw change schema takes those two and the literal 'anonymous-user' is neither.
        client.ol_context.history_author =
          userId === 'anonymous-user' ? null : userId
        client.ol_context.project_id = projectId
        client.ol_context.owner_id = project.owner && project.owner._id
        client.ol_context.first_name = user.first_name
        client.ol_context.last_name = user.last_name
        client.ol_context.email = user.email
        client.ol_context.connected_time = new Date()
        client.ol_context.signup_date = user.signUpDate
        client.ol_context.login_count = user.loginCount
        client.ol_context.is_restricted_user = !!userMetadata.isRestrictedUser
        client.ol_context.is_token_member = !!userMetadata.isTokenMember
        client.ol_context.is_invited_member = !!userMetadata.isInvitedMember
        client.ol_context.is_link_sharing_member =
          !!userMetadata.isLinkSharingMember
        // Never emitted to the client. Fixed for the connection, since
        // HistoryOTMigration.advanceOTMigrationStage refuses while clients
        // are connected.
        client.ol_context.history_id = projectHistory?.historyId
        client.ol_context.ot_migration_stage =
          projectHistory?.otMigrationStage ?? 0

        RoomManager.joinProject(client, projectId, function (err) {
          if (err) {
            return callback(err)
          }
          logger.debug(
            {
              userId,
              projectId,
              clientId: client.id,
              privilegeLevel,
              userMetadata,
            },
            'user joined project'
          )
          if (userMetadata.notifyNextcloudOnJoin) {
            // The worker can now observe this connection in the presence store.
            WebApiManager.promises.notifyNextcloud(projectId, 'editor-joined').catch(
              err => {
                logger.warn(
                  { err, projectId },
                  'could not notify Nextcloud sync of editor join'
                )
              }
            )
          }
          callback(
            null,
            project,
            privilegeLevel,
            WebsocketController.PROTOCOL_VERSION
          )
        })

        // No need to block for setting the user as connected in the cursor tracking
        ConnectedUsersManager.updateUserPosition(
          projectId,
          client.publicId,
          user,
          null,
          function (err) {
            if (err) {
              logger.warn(
                { err, projectId, userId, clientId: client.id },
                'background cursor update failed'
              )
            }
          }
        )
      }
    )
  },

  // We want to flush a project if there are no more (local) connected clients
  // but we need to wait for the triggering client to disconnect. How long we wait
  // is determined by FLUSH_IF_EMPTY_DELAY.
  FLUSH_IF_EMPTY_DELAY: 500, // ms
  leaveProject(io, client, callback) {
    const {
      project_id: projectId,
      user_id: userId,
      privilege_level: privilegeLevel,
      ot_migration_stage: otMigrationStage,
      share_js_delete_or_undo_updates: deleteOrUndoUpdates = 0,
    } = client.ol_context
    if (!projectId) {
      return callback()
    } // client did not join project

    metrics.inc('editor.leave-project', 1, { status: client.transport })
    if (otMigrationStage === 0 && privilegeLevel === 'review') {
      metrics.histogram(
        'editor.leave-project.delete-or-undo-updates',
        deleteOrUndoUpdates,
        DELETE_OR_UNDO_UPDATES_BUCKETS
      )
    }
    logger.info(
      { projectId, userId, clientId: client.id },
      'client leaving project'
    )
    WebsocketLoadBalancer.emitToRoom(
      projectId,
      'clientTracking.clientDisconnected',
      client.publicId
    )

    // We can do this in the background
    ConnectedUsersManager.markUserAsDisconnected(
      projectId,
      client.publicId,
      function (err) {
        if (err) {
          logger.error(
            { err, projectId, userId, clientId: client.id },
            'error marking client as disconnected'
          )
        }
      }
    )

    RoomManager.leaveProjectAndDocs(client)
    setTimeout(function () {
      const remainingClients = io.sockets.clients(projectId)
      if (remainingClients.length === 0) {
        // Flush project in the background
        DocumentUpdaterManager.flushProjectToMongoAndDelete(
          projectId,
          function (err) {
            if (err) {
              logger.error(
                { err, projectId, userId, clientId: client.id },
                'error flushing to doc updater after leaving project'
              )
            }
          }
        )
      }
      callback()
    }, WebsocketController.FLUSH_IF_EMPTY_DELAY)
  },

  waitForCompile(
    client,
    buildId,
    compileGroup,
    compileBackendClass,
    clsiServerId,
    stateVersion,
    callback
  ) {
    const { project_id: projectId, user_id: userId } = client.ol_context
    if (!projectId) {
      return callback(new NotJoinedError())
    }
    // nothing would end the wait of a client that left
    if (client.disconnected) return callback()
    // one wait per client: a new wait ends the one before
    client.waitForCompileController?.abort()
    const waitForCompileController = new AbortController()
    client.waitForCompileController = waitForCompileController
    WebApiManager.waitForCompile(
      projectId,
      userId,
      client.remoteIp,
      buildId,
      compileGroup,
      compileBackendClass,
      clsiServerId,
      stateVersion,
      waitForCompileController.signal,
      callback
    )
  },

  joinDoc(client, docId, fromVersion, options, callback) {
    if (client.disconnected) {
      metrics.inc('editor.join-doc.disconnected', 1, { status: 'immediately' })
      return callback()
    }

    metrics.inc('editor.join-doc', 1, { status: client.transport })
    const {
      project_id: projectId,
      user_id: userId,
      is_restricted_user: isRestrictedUser,
    } = client.ol_context
    if (!projectId) {
      return callback(new NotJoinedError())
    }
    logger.debug(
      { userId, projectId, docId, fromVersion, clientId: client.id },
      'client joining doc'
    )

    const emitJoinDocCatchUpMetrics = (
      status,
      { firstVersionInRedis, version, ttlInS }
    ) => {
      if (fromVersion === -1) return // full joinDoc call
      if (typeof options.age !== 'number') return // old frontend
      if (!ttlInS) return // old document-updater pod

      const isStale = options.age > ttlInS * 1000
      const method = isStale ? 'stale' : 'recent'
      metrics.histogram(
        'join-doc-catch-up-length',
        version - fromVersion,
        JOIN_DOC_CATCH_UP_LENGTH_BUCKETS,
        { status, method, path: client.transport }
      )
      if (firstVersionInRedis) {
        metrics.histogram(
          'join-doc-catch-up-length-extra-needed',
          firstVersionInRedis - fromVersion,
          JOIN_DOC_CATCH_UP_LENGTH_BUCKETS,
          { status, method, path: client.transport }
        )
      }
      metrics.histogram(
        'join-doc-catch-up-age',
        options.age,
        JOIN_DOC_CATCH_UP_AGE,
        { status, path: client.transport }
      )
    }

    AuthorizationManager.assertClientCanViewProject(client, function (error) {
      if (error) {
        return callback(error)
      }
      if (client.disconnected) {
        metrics.inc('editor.join-doc.disconnected', 1, {
          status: 'after-client-auth-check',
        })
        // the client will not read the response anyways
        return callback()
      }

      DocumentUpdaterManager.getDocument(
        projectId,
        docId,
        fromVersion,
        function (error, result) {
          if (error) {
            if (error instanceof ClientRequestedMissingOpsError) {
              emitJoinDocCatchUpMetrics('missing', error.info)
            }
            return callback(error)
          }
          const { lines, version, ranges, ops, ttlInS, type } = result
          emitJoinDocCatchUpMetrics('success', { version, ttlInS })
          if (client.disconnected) {
            metrics.inc('editor.join-doc.disconnected', 1, {
              status: 'after-doc-updater-call',
            })
            // the client will not read the response anyways
            return callback()
          }

          if (isRestrictedUser && ranges && ranges.comments) {
            ranges.comments = []
          }

          // Encode any binary bits of data so it can go via WebSockets
          // See http://ecmanaut.blogspot.co.uk/2006/07/encoding-decoding-utf8-in-javascript.html
          const encodeForWebsockets = text => unescape(encodeURIComponent(text))
          metrics.inc('client_supports_history_v1_ot', 1, {
            status: options.supportsHistoryOT ? 'success' : 'failure',
          })
          let escapedLines
          if (type === 'history-ot') {
            if (!options.supportsHistoryOT) {
              // TODO(24596): ask the user to reload the editor page (via out-of-sync modal when there are pending ops).
              return callback(
                new CodedError('client does not support history-ot')
              )
            }
            escapedLines = lines
          } else {
            escapedLines = []
            for (let line of lines) {
              try {
                line = encodeForWebsockets(line)
              } catch (err) {
                OError.tag(err, 'error encoding line uri component', {
                  line,
                })
                return callback(err)
              }
              escapedLines.push(line)
            }
            if (options.encodeRanges) {
              try {
                for (const comment of (ranges && ranges.comments) || []) {
                  if (comment.op.c) {
                    comment.op.c = encodeForWebsockets(comment.op.c)
                  }
                }
                for (const change of (ranges && ranges.changes) || []) {
                  if (change.op.i) {
                    change.op.i = encodeForWebsockets(change.op.i)
                  }
                  if (change.op.d) {
                    change.op.d = encodeForWebsockets(change.op.d)
                  }
                }
              } catch (err) {
                OError.tag(err, 'error encoding range uri component', {
                  ranges,
                })
                return callback(err)
              }
            }
          }

          AuthorizationManager.addAccessToDoc(client, docId, () => {})
          logger.debug(
            {
              userId,
              projectId,
              docId,
              fromVersion,
              clientId: client.id,
            },
            'client joined doc'
          )
          // The trailing options bag carries capability flags for the client.
          // canSkipLeaveDoc tells the client it may skip the leaveDoc RPC,
          // because this real-time's leaveDoc is a no-op (doc rooms have been
          // retired; see leaveDoc below). Older clients ignore the extra
          // argument and keep calling leaveDoc, which is harmless.
          callback(null, escapedLines, version, ops, ranges, type, {
            canSkipLeaveDoc: true,
          })
        }
      )
    })
  },

  leaveDoc(client, docId, callback) {
    // No-op: real-time no longer tracks per-doc room membership (applied ops
    // are broadcast to the project room and filtered by doc id client-side).
    // The RPC is kept so older/in-flight clients still receive an ack; the
    // frontend no longer emits leaveDoc. Doc access is intentionally not
    // removed here (the connection is per-project and already authorised).
    metrics.inc('editor.leave-doc', 1, { status: client.transport })
    callback()
  },
  updateClientPosition(client, cursorData, callback) {
    if (client.disconnected) {
      // do not create a ghost entry in redis
      return callback()
    }

    metrics.inc('editor.update-client-position', 0.1, {
      status: client.transport,
    })
    const {
      project_id: projectId,
      first_name: firstName,
      last_name: lastName,
      email,
      user_id: userId,
      ot_migration_stage: otMigrationStage,
    } = client.ol_context
    logger.debug(
      { userId, projectId, clientId: client.id, cursorData },
      'updating client position'
    )

    // From HISTORY_FILE_TREE_STAGE there is no per-doc join, so project access
    // covers every doc. Below it, the doc must be one this client joined.
    const assertClientCanViewPosition =
      otMigrationStage >= HISTORY_FILE_TREE_STAGE
        ? cb => AuthorizationManager.assertClientCanViewProject(client, cb)
        : cb =>
            AuthorizationManager.assertClientCanViewProjectAndDoc(
              client,
              cursorData.doc_id,
              cb
            )

    assertClientCanViewPosition(function (error) {
      if (error) {
        logger.debug(
          { err: error, clientId: client.id, projectId, userId },
          "silently ignoring unauthorized updateClientPosition. Client likely hasn't called joinProject yet."
        )
        return callback()
      }
      cursorData.id = client.publicId
      if (userId) {
        cursorData.user_id = userId
      }
      if (email) {
        cursorData.email = email
      }
      // Don't store anonymous users in redis to avoid influx
      if (!userId || userId === 'anonymous-user') {
        cursorData.name = ''
        // consistent async behaviour
        setTimeout(callback)
      } else {
        cursorData.name =
          firstName && lastName
            ? `${firstName} ${lastName}`
            : firstName || lastName || ''
        ConnectedUsersManager.updateUserPosition(
          projectId,
          client.publicId,
          {
            first_name: firstName,
            last_name: lastName,
            email,
            _id: userId,
          },
          {
            row: cursorData.row,
            column: cursorData.column,
            doc_id: cursorData.doc_id,
          },
          callback
        )
      }
      WebsocketLoadBalancer.emitToRoom(
        projectId,
        'clientTracking.clientUpdated',
        cursorData
      )
    })
  },

  broadcastMetadataUpdated(client, callback) {
    AuthorizationManager.assertClientCanViewProject(client, function (error) {
      if (error) {
        return callback(error)
      }
      const { project_id: projectId } = client.ol_context
      WebsocketLoadBalancer.emitToRoom(
        projectId,
        'metadata:updated',
        client.publicId
      )
      callback()
    })
  },

  CLIENT_REFRESH_DELAY: 1000,
  getConnectedUsers(client, callback) {
    if (client.disconnected) {
      // they are not interested anymore, skip the redis lookups
      return callback()
    }

    metrics.inc('editor.get-connected-users', { status: client.transport })
    const {
      project_id: projectId,
      user_id: userId,
      is_restricted_user: isRestrictedUser,
    } = client.ol_context
    if (isRestrictedUser) {
      return callback(null, [])
    }
    if (!projectId) {
      return callback(new NotJoinedError())
    }
    logger.debug(
      { userId, projectId, clientId: client.id },
      'getting connected users'
    )
    AuthorizationManager.assertClientCanViewProject(client, function (error) {
      if (error) {
        return callback(error)
      }
      WebsocketLoadBalancer.emitToRoom(projectId, 'clientTracking.refresh')
      setTimeout(
        () =>
          ConnectedUsersManager.getConnectedUsers(
            projectId,
            function (error, users) {
              if (error) {
                return callback(error)
              }
              logger.debug(
                { userId, projectId, clientId: client.id },
                'got connected users'
              )
              callback(null, users)
            }
          ),
        WebsocketController.CLIENT_REFRESH_DELAY
      )
    })
  },

  applyOtUpdate(client, docId, update, callback) {
    // client may have disconnected, but we can submit their update to doc-updater anyways.
    const {
      user_id: userId,
      project_id: projectId,
      ot_migration_stage: otMigrationStage,
    } = client.ol_context
    if (!projectId) {
      return callback(new NotJoinedError())
    }
    if (otMigrationStage >= HISTORY_FILE_TREE_STAGE) {
      // history-v1 is the writer from this stage, so refuse here rather than
      // let this path bypass applyHistoryOt.
      return callback(
        new CodedError(
          'project uses history-ot, use applyHistoryOt',
          'HistoryOTMigrated'
        )
      )
    }

    WebsocketController._assertClientCanApplyUpdate(
      client,
      docId,
      update,
      function (error) {
        if (error) {
          setTimeout(
            () =>
              // Disconnect, but give the client the chance to receive the error
              client.disconnect(),
            100
          )
          return callback(error)
        }
        if (update.doc && update.doc !== docId) {
          return callback(
            new Errors.CodedError(
              'update.doc must be identical to docId parameter in applyOtUpdate(docId, update)'
            )
          )
        }
        update.doc = docId
        if (!update.meta) {
          update.meta = {}
        }
        update.meta.source = client.publicId
        update.meta.user_id = userId
        update.meta.tsRT = performance.now()
        metrics.inc('editor.doc-update', 0.3, { status: client.transport })
        const deleteOrUndo =
          WebsocketController._isShareJsDeleteOrUndoUpdate(update)
        if (deleteOrUndo) {
          client.ol_context.share_js_delete_or_undo_updates =
            (client.ol_context.share_js_delete_or_undo_updates ?? 0) + 1
        }
        metrics.inc('editor.doc-update.by-privilege-level', 1, {
          privilegeLevel: client.ol_context.privilege_level,
          deleteOrUndo: String(deleteOrUndo),
        })

        logger.debug(
          {
            userId,
            docId,
            projectId,
            clientId: client.id,
            version: update.v,
          },
          'sending update to doc updater'
        )

        DocumentUpdaterManager.queueChange(
          projectId,
          docId,
          update,
          function (error) {
            if ((error && error.message) === 'update is too large') {
              metrics.inc('update_too_large')
              const { updateSize } = error.info
              logger.warn(
                { userId, projectId, docId, updateSize },
                'update is too large'
              )

              // mark the update as received -- the client should not send it again!
              callback()

              // trigger an out-of-sync error
              const message = {
                project_id: projectId,
                doc_id: docId,
                error: 'update is too large',
              }
              setTimeout(function () {
                if (client.disconnected) {
                  // skip the message broadcast, the client has moved on
                  return metrics.inc('editor.doc-update.disconnected', 1, {
                    status: 'at-otUpdateError',
                  })
                }
                client.emit('otUpdateError', message.error, message)
                client.disconnect()
              }, 100)
              return
            }

            if (error) {
              OError.tag(error, 'document was not available for update', {
                version: update.v,
              })
              client.disconnect()
            }
            callback(error)
          }
        )
      }
    )
  },

  /**
   * Submit a project-level history-OT change for a fully migrated project.
   *
   * The client supplies the operations and a timestamp it keeps stable across
   * resends; the author and the editor instance are stamped here, from the
   * session and the handshake, so a client cannot claim either.
   */
  applyHistoryOt(client, change, baseVersion, callback) {
    const {
      user_id: userId,
      project_id: projectId,
      history_id: historyId,
      ot_migration_stage: otMigrationStage,
    } = client.ol_context
    if (!projectId) {
      // Coded, unlike other rpcs' NotJoinedError: this is a race with
      // joinProject after a reconnect, which the frontend must tell apart from
      // a permanent refusal.
      return callback(
        new CodedError('no project_id found on client', 'NotJoined')
      )
    }
    if (otMigrationStage < HISTORY_FILE_TREE_STAGE) {
      return callback(
        new CodedError(
          'project does not use project-level history-ot',
          'HistoryOTNotMigrated'
        )
      )
    }
    if (!historyId) {
      return callback(
        new CodedError('project has no history id', 'ProjectNotFound')
      )
    }
    if (!client.historyClientId) {
      // Without it history cannot tell a resend from a new change.
      return callback(
        new CodedError(
          'missing/bad ?historyClientId=... query flag on handshake',
          'MissingHistoryClientId'
        )
      )
    }

    WebsocketController._assertClientCanApplyHistoryOtChange(
      client,
      change,
      function (error) {
        if (error) {
          return callback(
            new CodedError(
              'change not allowed',
              'ChangeNotAllowed',
              { privilegeLevel: client.ol_context.privilege_level },
              error
            )
          )
        }

        change.v2Authors = [client.ol_context.history_author]
        // Always the editor kind: a client says what it changed, not where
        // the change came from.
        change.origin = new Origin(
          EDITOR_ORIGIN_KIND,
          client.historyClientId
        ).toRaw()

        metrics.inc('editor.history-ot-update', 0.3, {
          status: client.transport,
        })

        HistoryV1Manager.applyChange(
          historyId,
          projectId,
          baseVersion,
          change
        ).then(
          async result => {
            logger.debug(
              {
                userId,
                projectId,
                clientId: client.id,
                baseVersion,
                status: result.status,
              },
              'applied history-ot change'
            )
            // `dedupe` means an earlier attempt wrote the change and its
            // response was lost, so report it too. `no-op` wrote nothing.
            if (result.status === 'applied' || result.status === 'dedupe') {
              // Report the actions in the change history wrote, which leaves
              // out any that the rebase dropped. If history-v1 does not return
              // that change, fall back to the change the client sent.
              await WebsocketController._notifyCommentLifecycleActions(
                projectId,
                userId,
                result.change ?? change
              )
            }
            callback(null, {
              status: result.status,
              latestVersion: result.latestVersion,
            })
          },
          error => {
            // By name rather than instanceof: the class identity is not stable
            // across module instances, and the name is set from the constructor
            // by OError, so it survives.
            if (error.name === 'UpdateTooLargeError') {
              metrics.inc('update_too_large')
              const { updateSize } = error.info
              logger.warn(
                { userId, projectId, updateSize },
                'history-ot change is too large'
              )

              // A coded error is what stops the resend: this change will never
              // be accepted, however many times it is offered. The client has
              // already applied it locally, so it has to rebuild from a fresh
              // snapshot -- but that is its own business, and the rpc response
              // is enough to tell it so. Reporting success for a change that was
              // never written would leave it believing the change had landed.
              return callback(
                new CodedError('update is too large', 'UpdateTooLarge')
              )
            }

            OError.tag(error, 'failed to apply history-ot change', {
              baseVersion,
            })
            callback(error)
          }
        )
      }
    )
  },

  /**
   * Which privilege level a project-level change needs: the strictest that any
   * of its operations needs. Operations name files by pathname, so there is no
   * per-doc grant to check.
   */
  _assertClientCanApplyHistoryOtChange(client, change, callback) {
    if (client.ol_context?.is_restricted_user) {
      return callback(new NotAuthorizedError())
    }
    if (
      namesAnotherTrackedChangeAuthor(
        change.operations,
        client.ol_context.history_author
      )
    ) {
      return callback(new NotAuthorizedError())
    }
    let needsReview = false
    for (const operation of change.operations) {
      if (!WebsocketController._isHistoryOTEditOperation(operation)) {
        // Adding, moving, removing a file or setting its metadata.
        return AuthorizationManager.assertClientCanEditProject(client, callback)
      }
      if (WebsocketController._isHistoryOTAddCommentOperation(operation)) {
        continue
      }
      if (WebsocketController._isHistoryOTTrackedChangesOperation(operation)) {
        needsReview = true
        continue
      }
      return AuthorizationManager.assertClientCanEditProject(client, callback)
    }

    // TODO(history-ot reviewers): back to review access for tracked changes
    // and view access for comments once reviewing works where the file tree
    // is in history. Until then every change there needs edit access.
    if (needsReview) {
      return AuthorizationManager.assertClientCanEditProject(client, callback)
    }
    // Comment-only, or a change with no operation that needs more.
    return AuthorizationManager.assertClientCanEditProject(client, callback)
  },

  _isHistoryOTEditOperation(operation) {
    return (
      typeof operation === 'object' &&
      'pathname' in operation &&
      !('file' in operation) &&
      !('newPathname' in operation) &&
      !('metadata' in operation)
    )
  },

  _isHistoryOTUpdate(update) {
    for (const op of update.op) {
      if (!EditOperationBuilder.isValid(op)) {
        return false
      }
    }

    return true
  },

  _assertClientCanApplyUpdate(client, docId, update, callback) {
    if (client.ol_context?.is_restricted_user) {
      return callback(new NotAuthorizedError())
    }
    if (WebsocketController._isHistoryOTUpdate(update)) {
      return WebsocketController._assertClientCanApplyHistoryUpdate(
        client,
        docId,
        update,
        callback
      )
    } else {
      return WebsocketController._assertClientCanApplyShareJsUpdate(
        client,
        docId,
        update,
        callback
      )
    }
  },

  _assertClientCanApplyShareJsUpdate(client, docId, update, callback) {
    if (WebsocketController._isShareJsCommentUpdate(update)) {
      return AuthorizationManager.assertClientCanViewProjectAndDoc(
        client,
        docId,
        callback
      )
    } else if (WebsocketController._isShareJsTrackedChangesUpdate(update)) {
      return AuthorizationManager.assertClientCanReviewProjectAndDoc(
        client,
        docId,
        callback
      )
    } else {
      return AuthorizationManager.assertClientCanEditProjectAndDoc(
        client,
        docId,
        callback
      )
    }
  },

  _isShareJsCommentUpdate(update) {
    for (const op of update.op) {
      if (!op.c) {
        return false
      }
    }
    return true
  },

  _isShareJsDeleteOrUndoUpdate(update) {
    for (const op of update.op) {
      if (op.d != null || (op.i != null && op.u)) {
        return true
      }
    }
    return false
  },

  _isShareJsTrackedChangesUpdate(update) {
    return Boolean(update.meta?.tc)
  },

  _assertClientCanApplyHistoryUpdate(client, docId, update, callback) {
    if (
      namesAnotherTrackedChangeAuthor(
        update.op,
        client.ol_context.history_author
      )
    ) {
      return callback(new NotAuthorizedError())
    }
    if (WebsocketController._isHistoryOTCommentUpdate(update)) {
      return AuthorizationManager.assertClientCanViewProjectAndDoc(
        client,
        docId,
        callback
      )
    } else if (WebsocketController._isHistoryOTTrackedChangesUpdate(update)) {
      return AuthorizationManager.assertClientCanReviewProjectAndDoc(
        client,
        docId,
        callback
      )
    } else {
      return AuthorizationManager.assertClientCanEditProjectAndDoc(
        client,
        docId,
        callback
      )
    }
  },

  _isHistoryOTCommentUpdate(update) {
    for (const op of update.op) {
      if (!WebsocketController._isHistoryOTAddCommentOperation(op)) {
        return false
      }
    }
    return true
  },

  // EditOperationBuilder resolves `textOperation` before the comment shapes, so an op carrying it is applied as a text edit whatever else it holds and must never be granted the comment-only level.
  _isHistoryOTAddCommentOperation(op) {
    return (
      typeof op === 'object' &&
      !('textOperation' in op) &&
      'commentId' in op &&
      'ranges' in op
    )
  },

  // An add-comment also carries `resolved`; `ranges` is what separates the two.
  _isHistoryOTSetCommentStateOperation(op) {
    return (
      typeof op === 'object' &&
      'commentId' in op &&
      'resolved' in op &&
      !('ranges' in op)
    )
  },

  _isHistoryOTDeleteCommentOperation(op) {
    return typeof op === 'object' && 'deleteComment' in op
  },

  /**
   * Find the resolve, reopen and delete actions among a change's operations.
   */
  _commentLifecycleActions(change) {
    const actions = []
    for (const op of change.operations) {
      if (WebsocketController._isHistoryOTSetCommentStateOperation(op)) {
        actions.push({
          threadId: op.commentId,
          action: op.resolved ? 'resolve' : 'reopen',
        })
      } else if (WebsocketController._isHistoryOTDeleteCommentOperation(op)) {
        actions.push({ threadId: op.deleteComment, action: 'delete' })
      } else if (
        WebsocketController._isHistoryOTAddCommentOperation(op) &&
        op.resolved
      ) {
        // Restore and undo re-add a comment with its state. An unresolved
        // re-add looks like a new comment, so only a resolved one counts.
        actions.push({ threadId: op.commentId, action: 'resolve' })
      }
    }
    return actions
  },

  // Awaited before answering, so one client's reports reach web in change
  // order. Failures are only logged, as the change is already in the document.
  _notifyCommentLifecycleActions(projectId, userId, change) {
    const actions = WebsocketController._commentLifecycleActions(change)
    // Reported again for a resend, after which another change may have landed:
    // chat applies each action once per change, so it does not undo that one.
    const identity = editorChangeIdentity(change)
    const changeId =
      identity &&
      `${identity.historyClientId}:${identity.author}:${identity.timestamp}`
    if (actions.length === 0) {
      return
    }
    // No user to record the action against. Web's HTTP routes refuse these outright.
    if (!userId || userId === 'anonymous-user') {
      logger.warn(
        { projectId, actions },
        'not notifying web of comment lifecycle actions: anonymous client'
      )
      return
    }
    return WebApiManager.promises
      .notifyCommentLifecycleActions(projectId, userId, actions, changeId)
      .catch(err => {
        logger.warn(
          { err, projectId, actions },
          'failed to notify web of comment lifecycle actions'
        )
      })
  },

  _isHistoryOTTrackedChangesUpdate(update) {
    return update.op.every(op =>
      WebsocketController._isHistoryOTTrackedChangesOperation(op)
    )
  },

  _isHistoryOTTrackedChangesOperation(op) {
    if (!('textOperation' in op)) {
      return false
    }
    for (const scanOp of op.textOperation) {
      // Plain retains
      if (typeof scanOp === 'number' && scanOp > 0) {
        continue
      }
      // Plain insertions and deletions
      if (typeof scanOp !== 'object') {
        return false
      }
      // Tracked insertions
      if ('i' in scanOp && 'tracking' in scanOp) {
        continue
      }
      // Tracked ranges (we don't accept clearing tracking)
      if ('r' in scanOp && scanOp.tracking?.type !== 'none') {
        continue
      }

      return false
    }

    return true
  },
}
