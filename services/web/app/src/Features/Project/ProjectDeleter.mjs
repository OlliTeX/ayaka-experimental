import _ from 'lodash'
import {
  db,
  ObjectId,
  READ_PREFERENCE_SECONDARY,
} from '../../infrastructure/mongodb.mjs'
import Modules from '../../infrastructure/Modules.mjs'
import mongoose from '../../infrastructure/Mongoose.mjs'
import { callbackify } from 'node:util'
import { Project } from '../../models/Project.mjs'
import { DeletedProject } from '../../models/DeletedProject.mjs'
import { ProjectAuditLogEntry } from '../../models/ProjectAuditLogEntry.mjs'
import Errors from '../Errors/Errors.js'
import logger from '@overleaf/logger'
import Settings from '@overleaf/settings'
import DocumentUpdaterHandler from '../DocumentUpdater/DocumentUpdaterHandler.mjs'
import TagsHandler from '../Tags/TagsHandler.mjs'
import ProjectDetailsHandler from './ProjectDetailsHandler.mjs'
import CollaboratorsHandler from '../Collaborators/CollaboratorsHandler.mjs'
import CollaboratorsGetter from '../Collaborators/CollaboratorsGetter.mjs'
import DocstoreManager from '../Docstore/DocstoreManager.mjs'
import EditorRealTimeController from '../Editor/EditorRealTimeController.mjs'
import HistoryManager from '../History/HistoryManager.mjs'
import ChatApiHandler from '../Chat/ChatApiHandler.mjs'
import { promiseMapWithLimit } from '@overleaf/promise-utils'
import { DeletedProjectReasons } from './DeletedProjectReasons.mjs'

const PROJECT_EXPIRATION_BATCH_SIZE = 10000

export default {
  markAsDeletedByExternalSource: callbackify(markAsDeletedByExternalSource),
  unmarkAsDeletedByExternalSource: callbackify(unmarkAsDeletedByExternalSource),
  deleteUsersProjects: callbackify(deleteUsersProjects),
  expireDeletedProjectsAfterDuration: callbackify(
    expireDeletedProjectsAfterDuration
  ),
  restoreProject: callbackify(restoreProject),
  archiveProject: callbackify(archiveProject),
  unarchiveProject: callbackify(unarchiveProject),
  trashProject: callbackify(trashProject),
  untrashProject: callbackify(untrashProject),
  trashProjectForWorkspace: callbackify(trashProjectForWorkspace),
  untrashProjectForWorkspace: callbackify(untrashProjectForWorkspace),
  deleteProject: callbackify(deleteProject),
  undeleteProject: callbackify(undeleteProject),
  expireDeletedProject: callbackify(expireDeletedProject),
  promises: {
    archiveProject,
    unarchiveProject,
    trashProject,
    untrashProject,
    trashProjectForWorkspace,
    untrashProjectForWorkspace,
    deleteProject,
    undeleteProject,
    expireDeletedProject,
    markAsDeletedByExternalSource,
    unmarkAsDeletedByExternalSource,
    deleteUsersProjects,
    expireDeletedProjectsAfterDuration,
    expireVerifyDeletedProjects,
    expireDeletedProjects,
    restoreProject,
  },
}

async function markAsDeletedByExternalSource(projectId) {
  logger.debug(
    { projectId },
    'marking project as deleted by external data source'
  )
  await Project.updateOne(
    { _id: projectId },
    { deletedByExternalDataSource: true }
  ).exec()
  EditorRealTimeController.emitToRoom(
    projectId,
    'projectRenamedOrDeletedByExternalSource'
  )
}

async function unmarkAsDeletedByExternalSource(projectId) {
  await Project.updateOne(
    { _id: projectId },
    { deletedByExternalDataSource: false }
  ).exec()
}

async function deleteUsersProjects(userId, options = {}) {
  const projects = await Project.find({ owner_ref: userId }).exec()
  logger.info(
    { userId, projectCount: projects.length },
    'found user projects to delete'
  )
  await promiseMapWithLimit(5, projects, project =>
    deleteProject(project._id, {
      deletedReason: DeletedProjectReasons.ACCOUNT_DELETION,
      ...options,
    })
  )
  logger.info({ userId }, 'deleted all user projects')
  await CollaboratorsHandler.promises.removeUserFromAllProjects(userId)
}

async function expireDeletedProjectsAfterDuration() {
  const deletedProjects = await DeletedProject.find(
    {
      'deleterData.deletedAt': {
        $lt: new Date(Date.now() - Settings.projectHardDeletionDelay),
      },
      'deleterData.verify_delete': { $ne: true },
      project: { $type: 'object' },
    },
    { 'deleterData.deletedProjectId': 1 }
  )
    .limit(PROJECT_EXPIRATION_BATCH_SIZE)
    .read(READ_PREFERENCE_SECONDARY)
  const projectIds = _.shuffle(
    deletedProjects.map(
      deletedProject => deletedProject.deleterData.deletedProjectId
    )
  )
  logger.info(
    {
      projectCount: projectIds.length,
      retentionPeriodInDays:
        Settings.projectHardDeletionDelay / (1000 * 60 * 60 * 24),
    },
    'expiring batch of deleted projects'
  )
  try {
    let processedCount = 0
    for (const projectId of projectIds) {
      await expireDeletedProject(projectId)
      processedCount++
      if (Settings.shuttingDown) {
        logger.warn(
          { projectCount: projectIds.length, processedCount },
          'graceful shutdown in progress, stopping batch of deleted projects early'
        )
        return
      }
    }
    logger.info(
      { projectCount: projectIds.length },
      'batch of deleted projects expired successfully'
    )
  } catch (error) {
    logger.warn(
      { error },
      'something went wrong expiring batch of deleted projects'
    )
    throw error
  }
}

async function restoreProject(projectId) {
  await Project.updateOne(
    { _id: projectId },
    { $unset: { archived: true } }
  ).exec()
}

async function archiveProject(projectId, userId) {
  await Project.updateOne(
    { _id: projectId },
    {
      $addToSet: { archived: new ObjectId(userId) },
      $pull: { trashed: new ObjectId(userId) },
    }
  )
}

async function unarchiveProject(projectId, userId) {
  await Project.updateOne(
    { _id: projectId },
    { $pull: { archived: new ObjectId(userId) } }
  )
}

async function trashProject(projectId, userId) {
  await Project.updateOne(
    { _id: projectId },
    {
      $addToSet: { trashed: new ObjectId(userId) },
      $pull: { archived: new ObjectId(userId) },
    }
  )
}

async function untrashProject(projectId, userId) {
  await Project.updateOne(
    { _id: projectId },
    { $pull: { trashed: new ObjectId(userId) } }
  )
}

/**
 * Trashes the project for everyone in the workspace it belongs to. Projects
 * outside a workspace are left alone: there is no one to trash them for.
 *
 * @param {string | ObjectId} projectId
 * @return {Promise<boolean>} whether the project was trashed
 */
async function trashProjectForWorkspace(projectId) {
  const result = await Project.updateOne(
    { _id: projectId, workspace_ref: { $exists: true } },
    { $set: { workspaceTrashed: new Date() } }
  )
  return result.matchedCount > 0
}

/**
 * @param {string | ObjectId} projectId
 * @return {Promise<boolean>} whether the project was untrashed
 */
async function untrashProjectForWorkspace(projectId) {
  const result = await Project.updateOne(
    { _id: projectId, workspace_ref: { $exists: true } },
    { $unset: { workspaceTrashed: 1 } }
  )
  return result.matchedCount > 0
}

async function deleteProject(projectId, options = {}) {
  try {
    const project = await Project.findOne({ _id: projectId }).exec()
    if (!project) {
      throw new Errors.NotFoundError('project not found')
    }

    try {
      // flushProjectToMongoAndDelete performs flush to mongo and history.
      await DocumentUpdaterHandler.promises.flushProjectToMongoAndDelete(
        projectId
      )
    } catch (_err) {
      // Try harder at flushing the project.
      // Step 1: Flush to mongo, do not delete yet
      await DocumentUpdaterHandler.promises.flushProjectToMongo(projectId)
      try {
        // Step 2: Attempt to flush the history, this will likely fail.
        await HistoryManager.promises.flushProject(projectId)
      } catch {
        // We found a project with a broken history.
        // Step 3: Resync the history
        await HistoryManager.promises.resyncProject(projectId, {
          force: true,
        })
      }
      // Step 4: Try again, this time delete the docs
      await DocumentUpdaterHandler.promises.flushProjectToMongoAndDelete(
        projectId
      )
    }

    try {
      // OPTIMIZATION: flush docs out of mongo
      await DocstoreManager.promises.archiveProject(projectId)
    } catch (err) {
      // It is OK to fail here, the docs will get hard-deleted eventually after
      //  the grace-period for soft-deleted projects has passed.
      logger.warn(
        { projectId, err },
        'failed archiving doc via docstore as part of project soft-deletion'
      )
    }

    const memberIds = await CollaboratorsGetter.promises.getMemberIds(projectId)

    // fire these jobs in the background
    for (const memberId of memberIds) {
      TagsHandler.promises
        .removeProjectFromAllTags(memberId, projectId)
        .catch(err => {
          logger.err(
            { err, memberId, projectId },
            'failed to remove project from tags'
          )
        })
    }

    const deleterData = {
      deletedAt: new Date(),
      deleterId:
        options.deleterUser != null ? options.deleterUser._id : undefined,
      deleterIpAddress: options.ipAddress,
      deletedReason: options.deletedReason,
      deletedProjectId: project._id,
      deletedProjectOwnerId: project.owner_ref,
      deletedProjectCollaboratorIds: project.collaberator_refs,
      deletedProjectReadOnlyIds: project.readOnly_refs,
      deletedProjectReviewerIds: project.reviewer_refs,
      deletedProjectReadWriteTokenAccessIds:
        project.tokenAccessReadAndWrite_refs,
      deletedProjectOverleafId: project.overleaf
        ? project.overleaf.id
        : undefined,
      deletedProjectOverleafHistoryId:
        project.overleaf && project.overleaf.history
          ? project.overleaf.history.id
          : undefined,
      deletedProjectReadOnlyTokenAccessIds: project.tokenAccessReadOnly_refs,
      deletedProjectReadWriteToken: project.tokens.readAndWrite,
      deletedProjectReadOnlyToken: project.tokens.readOnly,
      deletedProjectLastUpdatedAt: project.lastUpdated,
      // Only set when deleting on behalf of a managed subscription teardown:
      // the record is kept until expiresAt so the deletion can be verified.
      ...(options.verify_delete && {
        verify_delete: options.verify_delete,
        subscriptionId: options.subscriptionId,
        expiresAt: new Date(Date.now() + Settings.projectHardDeletionDelay),
      }),
    }

    Object.keys(deleterData).forEach(key =>
      deleterData[key] === undefined ? delete deleterData[key] : ''
    )

    await DeletedProject.updateOne(
      { 'deleterData.deletedProjectId': projectId },
      { project, deleterData },
      { upsert: true }
    )

    const managed = deleterData.verify_delete && deleterData.subscriptionId
    if (managed) {
      const session = await mongoose.startSession()
      try {
        await session.withTransaction(async () => {
          const result = await Project.deleteOne(
            { _id: projectId },
            { session }
          ).exec()
          if (result.deletedCount === 0) return
          await Modules.promises.hooks.fire(
            'addGroupAuditLogEntry',
            {
              groupId: deleterData.subscriptionId,
              operation: 'managed-project-soft-deleted',
              timestamp: new Date(),
              info: {
                entityId: project._id,
                ...(options.deletionBatchId && {
                  deletionBatchId: options.deletionBatchId,
                }),
              },
            },
            session
          )
        })
      } finally {
        await session.endSession()
      }
    } else {
      await Project.deleteOne({ _id: projectId }).exec()
    }

    await Modules.promises.hooks.fire('projectDeleted', project._id.toString())

    logger.info(
      { projectId, userId: project.owner_ref },
      'successfully deleted project'
    )
  } catch (err) {
    logger.warn({ err }, 'problem deleting project')
    throw err
  }
}

async function undeleteProject(projectId, options = {}) {
  projectId = new ObjectId(projectId)
  const deletedProject = await DeletedProject.findOne({
    'deleterData.deletedProjectId': projectId,
  }).exec()

  if (!deletedProject) {
    throw new Errors.NotFoundError('project_not_found')
  }

  if (!deletedProject.project) {
    throw new Errors.NotFoundError('project_too_old_to_restore')
  }

  const restored = new Project(deletedProject.project)

  if (options.userId) {
    restored.owner_ref = options.userId
  }

  // if we're undeleting, we want the document to show up
  restored.name = await ProjectDetailsHandler.promises.generateUniqueName(
    deletedProject.deleterData.deletedProjectOwnerId,
    restored.name + ' (Restored)'
  )
  restored.archived = undefined

  if (restored.deletedDocs && restored.deletedDocs.length > 0) {
    await promiseMapWithLimit(10, restored.deletedDocs, async deletedDoc => {
      // back fill context of deleted docs
      const { _id: docId, name, deletedAt } = deletedDoc
      await DocstoreManager.promises.deleteDoc(
        projectId,
        docId,
        name,
        deletedAt
      )
    })
    restored.deletedDocs = []
  }

  // we can't use Mongoose to re-insert the project, as it won't
  // create a new document with an _id already specified. We need to
  // insert it directly into the collection

  await db.projects.insertOne(restored)
  await DeletedProject.deleteOne({ _id: deletedProject._id }).exec()
}

async function expireDeletedProject(projectId) {
  try {
    logger.info({ projectId }, 'expiring deleted project')
    const activeProject = await Project.findById(projectId).exec()
    if (activeProject) {
      // That project is active. The deleted project record might be there
      // because of an incomplete delete or undelete operation. Clean it up and
      // return.
      logger.info(
        { projectId },
        'deleted project record found but project is active'
      )
      await DeletedProject.deleteOne({
        'deleterData.deletedProjectId': projectId,
      })
      return false
    }

    const deletedProject = await DeletedProject.findOne({
      'deleterData.deletedProjectId': projectId,
    }).exec()
    if (!deletedProject) {
      throw new Errors.NotFoundError(
        `No deleted project found for project id ${projectId}`
      )
    }
    if (!deletedProject.project) {
      logger.warn(
        { projectId },
        `Attempted to expire already-expired deletedProject`
      )
      return false
    }
    const managed =
      deletedProject.deleterData?.verify_delete &&
      deletedProject.deleterData.subscriptionId
    const userId = deletedProject.deleterData?.deletedProjectOwnerId?.toString()
    const historyId =
      deletedProject.project.overleaf &&
      deletedProject.project.overleaf.history &&
      deletedProject.project.overleaf.history.id

    logger.info({ projectId, userId }, 'destroying expired project data')

    // Capture members before destruction so we can notify them.
    let memberIds = []
    try {
      const p = deletedProject.project
      memberIds = [
        p.owner_ref,
        ...(p.collaberator_refs || []),
        ...(p.readOnly_refs || []),
        ...(p.tokenAccessReadAndWrite_refs || []),
        ...(p.tokenAccessReadOnly_refs || []),
      ].filter(Boolean)
    } catch {
      memberIds = []
    }

    await Promise.all([
      DocstoreManager.promises.destroyProject(deletedProject.project._id),
      HistoryManager.promises.deleteProject(
        deletedProject.project._id,
        historyId
      ),
      ChatApiHandler.promises.destroyProject(deletedProject.project._id),
      ProjectAuditLogEntry.deleteMany({ projectId }),
      // Best-effort, like the sibling projectDeleted fire below.
      Modules.promises.hooks
        .fire('projectExpired', deletedProject.project._id)
        .catch(err =>
          logger.warn({ err, projectId }, 'failed to fire projectExpired hook')
        ),
      // Also notify members that the project is permanently gone.
      Modules.promises.hooks
        .fire('projectDeleted', {
          projectId: String(deletedProject.project._id),
          memberIds: memberIds.map(String),
        })
        .catch(err =>
          logger.warn({ err, projectId }, 'failed to fire projectDeleted hook')
        ),
    ])

    logger.info(
      { projectId, userId },
      'redacting PII from the deleted project record'
    )
    if (managed) {
      const session = await mongoose.startSession()
      try {
        return await session.withTransaction(async () => {
          const timestamp = new Date()
          const result = await DeletedProject.updateOne(
            {
              _id: deletedProject._id,
              'deleterData.expiredAt': null,
              project: { $type: 'object' },
            },
            {
              $set: {
                'deleterData.deleterIpAddress': null,
                'deleterData.expiredAt': timestamp,
                project: null,
              },
            },
            { session }
          ).exec()
          if (result.matchedCount === 0) return false
          await Modules.promises.hooks.fire(
            'addGroupAuditLogEntry',
            {
              groupId: deletedProject.deleterData.subscriptionId,
              operation: 'managed-project-hard-deleted',
              timestamp,
              info: { entityId: projectId },
            },
            session
          )
          return true
        })
      } finally {
        await session.endSession()
      }
    } else {
      await DeletedProject.updateOne(
        {
          _id: deletedProject._id,
        },
        {
          $set: {
            'deleterData.deleterIpAddress': null,
            'deleterData.expiredAt': new Date(),
            project: null,
          },
        }
      ).exec()
    }
    logger.info({ projectId, userId }, 'expired deleted project successfully')
    return true
  } catch (error) {
    logger.warn({ projectId, error }, 'error expiring deleted project')
    throw error
  }
}
async function expireDeletedProjects(now = new Date()) {
  logger.info({}, 'starting deleted projects expiration process')

  // First expire projects after normal duration (without verify_delete flag)
  await expireDeletedProjectsAfterDuration()

  // Then expire and verify projects marked for managed subscription deletion
  const { hadErrors } = await expireVerifyDeletedProjects(now)

  logger.info({}, 'completed deleted projects expiration process')
  return { hadErrors }
}

async function expireVerifyDeletedProjects(now = new Date()) {
  const deletedProjects = await DeletedProject.find(
    {
      'deleterData.verify_delete': true,
      'deleterData.expiresAt': { $lte: now },
      'deleterData.expiredAt': null,
      project: { $type: 'object' },
    },
    {
      'deleterData.deletedProjectId': 1,
      'deleterData.subscriptionId': 1,
      project: 1,
    }
  )
    .sort({ 'deleterData.subscriptionId': 1 })
    .read(READ_PREFERENCE_SECONDARY)

  if (deletedProjects.length === 0) {
    logger.info({}, 'no verified deleted projects found for hard deletion')
    return { hadErrors: false }
  }

  logger.info(
    { projectCount: deletedProjects.length },
    'processing verified deleted projects for hard deletion'
  )

  let hadErrors = false
  let currentSubscriptionId = null
  let projectsForCurrentSub = []

  // Process sorted results, creating batch when subscriptionId changes
  for (const deletedProject of deletedProjects) {
    const subscriptionId = deletedProject.deleterData?.subscriptionId
    if (!subscriptionId) {
      logger.warn(
        { projectId: deletedProject.deleterData.deletedProjectId },
        'verified deleted project missing subscriptionId, skipping'
      )
      hadErrors = true
      continue
    }

    // Flush previous batch when subscriptionId changes
    if (
      currentSubscriptionId !== null &&
      subscriptionId.toString() !== currentSubscriptionId.toString()
    ) {
      const result = await _expireVerifyProjectBatch(
        currentSubscriptionId,
        projectsForCurrentSub
      )
      if (result.hadErrors) hadErrors = true
      projectsForCurrentSub = []
    }

    currentSubscriptionId = subscriptionId
    projectsForCurrentSub.push(deletedProject)
  }

  // Process final batch
  if (currentSubscriptionId !== null && projectsForCurrentSub.length > 0) {
    const result = await _expireVerifyProjectBatch(
      currentSubscriptionId,
      projectsForCurrentSub
    )
    if (result.hadErrors) hadErrors = true
  }

  return { hadErrors }
}

async function _expireVerifyProjectBatch(subscriptionId, projectsForSub) {
  const initialCount = projectsForSub.length
  let deletedCount = 0
  let failureCount = 0

  logger.info(
    { subscriptionId, initialCount },
    'expiring and verifying deleted projects for subscription'
  )

  for (const deletedProject of projectsForSub) {
    const projectId = deletedProject.deleterData.deletedProjectId
    try {
      const completed = await expireDeletedProject(projectId)
      if (completed) deletedCount++
    } catch (err) {
      logger.warn(
        { projectId, subscriptionId, err },
        'failed to expire project during managed deletion'
      )
      failureCount++
    }
  }

  const remaining = initialCount - deletedCount
  logger.info(
    {
      subscriptionId,
      initialCount,
      deleted: deletedCount,
      remaining,
      failures: failureCount,
    },
    'completed expiration and verification batch for subscription'
  )

  return { hadErrors: failureCount > 0 }
}

