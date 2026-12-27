import mongoose from '../infrastructure/Mongoose.mjs'
import _ from 'lodash'
import settings from '@overleaf/settings'
import { FolderSchema } from './Folder.mjs'
import { WORKSPACE_PRIVILEGE_LEVELS } from './Workspace.mjs'
import Errors from '../Features/Errors/Errors.js'

const ConcreteObjectId = mongoose.Types.ObjectId
const { Schema } = mongoose
const { ObjectId } = Schema

const DeletedDocSchema = new Schema({
  name: String,
  deletedAt: { type: Date },
})

const SharingLinkSchema = new Schema(
  {
    encryptedToken: String,
    tokenHmac: String,
    privileges: {
      type: Schema.Types.Union,
      of: [String, Boolean],
    },
    subscriptionId: ObjectId,
  },
  { _id: false }
)

export const ProjectSchema = new Schema(
  {
    name: { type: String, default: 'new project' },
    lastUpdated: {
      type: Date,
      default() {
        return new Date()
      },
    },
    lastUpdatedBy: { type: ObjectId, ref: 'User' },
    lastOpened: { type: Date },
    active: { type: Boolean, default: true },
    readOnly: { type: Boolean, default: false },
    owner_ref: { type: ObjectId, ref: 'User' },
    workspace_ref: { type: ObjectId, ref: 'Workspace', index: true },
    workspaceMember_refs: [{ type: ObjectId, ref: 'User' }],
    // When the project was trashed for the whole workspace. `trashed` is
    // per-user, but trashing a workspace project takes it away from every
    // member at once, so that is recorded on the project itself and stays
    // true for members who join the workspace later. Unset when not trashed.
    workspaceTrashed: { type: Date },
    // The level the workspace's group gets on this project, when raised above
    // the workspace default. Group members get the higher of the two, so a
    // default raised past it later wins. Unset to follow the default.
    workspacePrivilegeLevel: { type: String, enum: WORKSPACE_PRIVILEGE_LEVELS },
    // Managing editors of a workspace project other than its owner. A subset
    // of collaberator_refs, so they keep their editor access when the role
    // does not apply.
    manager_refs: [{ type: ObjectId, ref: 'User' }],
    // Privilege is derived from the current sharing link, not stored here.
    // See ProjectAccess.linkPrivilegeLevelForUser.
    linkSharingMember_refs: [{ type: ObjectId, ref: 'User' }],
    // Subset of linkSharingMember_refs capped at readOnly by the collaborator
    // limit. Maintained by CollaboratorsLimitHandler.
    linkSharingMemberDowngraded_refs: [{ type: ObjectId, ref: 'User' }],
    sharingLink: { type: SharingLinkSchema },
    collaberator_refs: [{ type: ObjectId, ref: 'User' }],
    reviewer_refs: [{ type: ObjectId, ref: 'User' }],
    readOnly_refs: [{ type: ObjectId, ref: 'User' }],
    pendingEditor_refs: [{ type: ObjectId, ref: 'User' }],
    pendingReviewer_refs: [{ type: ObjectId, ref: 'User' }],
    editAccessRequests: [
      {
        userId: { type: ObjectId, ref: 'User' },
        privilegeLevel: { type: String },
        requestedAt: { type: Date, default: () => new Date() },
      },
    ],
    rootDoc_id: { type: ObjectId },
    rootFolder: [FolderSchema],
    mainBibliographyDoc_id: { type: ObjectId },
    version: { type: Number }, // incremented for every change in the project structure (folders and filenames)
    publicAccesLevel: { type: String, default: 'private' },
    compiler: { type: String, default: settings.defaultLatexCompiler },
    spellCheckLanguage: { type: String, default: 'en' },
    // LanguageTool project settings (see modules/languagetool).
    // Must be declared here: with Mongoose strict mode (default), updateOne
    // silently drops paths that are not part of the schema — undeclared
    // settings would return 200 and emit socket events but never persist.
    // Unset = client defaults: enabled=true, picky=true, language='auto'.
    languageToolEnabled: { type: Boolean },
    languageToolPicky: { type: Boolean },
    languageToolLanguage: { type: String },
    deletedByExternalDataSource: { type: Boolean, default: false },
    description: { type: String, default: '' },
    archived: { type: Schema.Types.Mixed },
    trashed: [{ type: ObjectId, ref: 'User' }],
    deletedDocs: [DeletedDocSchema],
    imageName: { type: String },
    // Legacy name for optimizedCompiles; kept so existing projects and
    // pre-6.4.1 editors continue to read and write the setting.
    png2pdf: { type: Boolean },
    optimizedCompiles: { type: Boolean },
    brandVariationId: { type: String },
    track_changes: { type: Object },
    tokens: {
      readOnly: {
        type: String,
        index: {
          unique: true,
          partialFilterExpression: { 'tokens.readOnly': { $exists: true } },
        },
      },
      readAndWrite: {
        type: String,
        index: {
          unique: true,
          partialFilterExpression: { 'tokens.readAndWrite': { $exists: true } },
        },
      },
      readAndWritePrefix: {
        type: String,
        index: {
          unique: true,
          partialFilterExpression: {
            'tokens.readAndWritePrefix': { $exists: true },
          },
        },
      },
    },
    tokenAccessReadOnly_refs: [{ type: ObjectId, ref: 'User' }],
    tokenAccessReadAndWrite_refs: [{ type: ObjectId, ref: 'User' }],
    fromV1TemplateId: { type: Number },
    fromV1TemplateVersionId: { type: Number },
    overleaf: {
      id: { type: Number },
      imported_at_ver_id: { type: Number },
      token: { type: String },
      read_token: { type: String },
      history: {
        id: { type: Schema.Types.Mixed },
        display: { type: Boolean },
        upgradedAt: { type: Date },
        allowDowngrade: { type: Boolean },
        zipFileArchivedInProject: { type: Boolean },
        rangesSupportEnabled: { type: Boolean },
        otMigrationStage: { type: Number },
        lastResyncedAt: { type: Date },
      },
      isDebugCopyOf: { type: ObjectId },
    },
    collabratecUsers: [
      {
        user_id: { type: ObjectId, ref: 'User' },
        collabratec_document_id: { type: String },
        collabratec_privategroup_id: { type: String },
        added_at: {
          type: Date,
          default() {
            return new Date()
          },
        },
      },
    ],
    deferredTpdsFlushCounter: { type: Number },
    referenceFormat: { type: String },
  },
  { minimize: false }
)

ProjectSchema.statics.getProject = function (projectOrId, fields, callback) {
  if (projectOrId._id != null) {
    callback(null, projectOrId)
  } else {
    try {
       
      new ConcreteObjectId(projectOrId.toString())
    } catch (e) {
      return callback(new Errors.NotFoundError(e.message))
    }
    this.findById(projectOrId, fields, callback)
  }
}

function applyToAllFilesRecursivly(folder, fun) {
  _.forEach(folder.fileRefs, file => fun(file))
  _.forEach(folder.folders, folder => applyToAllFilesRecursivly(folder, fun))
}
ProjectSchema.statics.applyToAllFilesRecursivly = applyToAllFilesRecursivly

export const Project = mongoose.model('Project', ProjectSchema)
