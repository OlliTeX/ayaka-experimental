import mongoose from '../infrastructure/Mongoose.mjs'
import PrivilegeLevels from '../Features/Authorization/PrivilegeLevels.mjs'

const { Schema } = mongoose

export const MAX_WORKSPACE_NAME_LENGTH = 25

/**
 * The privilege levels a group admin can pick as a workspace default.
 */
export const WORKSPACE_PRIVILEGE_LEVELS = [
  PrivilegeLevels.READ_ONLY,
  PrivilegeLevels.REVIEW,
  PrivilegeLevels.READ_AND_WRITE,
]

export const WorkspaceSchema = new Schema(
  {
    subscription_id: {
      type: Schema.Types.ObjectId,
      required: true,
      index: true,
    },
    name: { type: String, maxlength: MAX_WORKSPACE_NAME_LENGTH },
    privilegeLevel: {
      type: String,
      enum: WORKSPACE_PRIVILEGE_LEVELS,
      default: PrivilegeLevels.READ_ONLY,
    },
    deletedAt: { type: Date },
  },
  {
    collection: 'workspaces',
    minimize: false,
  }
)

export const Workspace = mongoose.model('Workspace', WorkspaceSchema)
