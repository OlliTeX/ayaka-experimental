import mongoose from '../infrastructure/Mongoose.mjs'
import { ProjectSchema } from './Project.mjs'

const { Schema } = mongoose
const { ObjectId } = Schema

export const DeleterDataSchema = new Schema({
  deleterId: { type: ObjectId, ref: 'User' },
  deleterIpAddress: { type: String },
  // when the project was soft deleted
  deletedAt: { type: Date },
  deletedProjectId: { type: ObjectId },
  deletedProjectOwnerId: { type: ObjectId, ref: 'User' },
  deletedProjectCollaboratorIds: [{ type: ObjectId, ref: 'User' }],
  deletedProjectReadOnlyIds: [{ type: ObjectId, ref: 'User' }],
  deletedProjectReviewerIds: [{ type: ObjectId, ref: 'User' }],
  deletedProjectReadWriteTokenAccessIds: [{ type: ObjectId, ref: 'User' }],
  deletedProjectReadOnlyTokenAccessIds: [{ type: ObjectId, ref: 'User' }],
  deletedProjectReadWriteToken: { type: String },
  deletedProjectReadOnlyToken: { type: String },
  deletedProjectLastUpdatedAt: { type: Date },
  deletedProjectOverleafId: { type: Number },
  deletedProjectOverleafHistoryId: { type: Schema.Types.Mixed },
  deletedReason: { type: String },
  // these fields are only used for managed subscription lifecycle deletions
  // used by expire_deleted_projects to determine which projects require logging and verification
  verify_delete: { type: Boolean, default: false },
  // the original managed subscriptionId used for group audit logging
  subscriptionId: { type: ObjectId },
  // when the project is set to expire (hard deletion)
  expiresAt: { type: Date },
  // when the project actually expired (hard deleted)
  expiredAt: { type: Date },
})

const DeletedProjectSchema = new Schema(
  {
    deleterData: DeleterDataSchema,
    project: ProjectSchema,
  },
  { collection: 'deletedProjects', minimize: false }
)

// Partial index covering only unprocessed managed-deletion records.
// Records drop out automatically once expiredAt is set.
DeletedProjectSchema.index(
  { 'deleterData.verify_delete': 1, 'deleterData.expiresAt': 1 },
  { partialFilterExpression: { 'deleterData.expiredAt': null } }
)

export const DeletedProject = mongoose.model(
  'DeletedProject',
  DeletedProjectSchema
)
