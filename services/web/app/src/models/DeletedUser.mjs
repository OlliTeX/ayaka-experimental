import mongoose from '../infrastructure/Mongoose.mjs'
import { UserSchema } from './User.mjs'

const { Schema } = mongoose
const { ObjectId } = Schema

const DeleterDataSchema = new Schema({
  deleterId: { type: ObjectId, ref: 'User' },
  deleterIpAddress: { type: String },
  // when the user was soft deleted
  deletedAt: { type: Date },
  deletedUserId: { type: ObjectId },
  deletedUserLastLoggedIn: { type: Date },
  deletedUserSignUpDate: { type: Date },
  deletedUserLoginCount: { type: Number },
  deletedUserReferralId: { type: String },
  deletedUserReferredUsers: [{ type: ObjectId, ref: 'User' }],
  deletedUserReferredUserCount: { type: Number },
  deletedUserOverleafId: { type: Number },
  // these fields are only used for managed subscription lifecycle deletions
  // used by expire_deleted_projects to determine which projects require logging and verification
  verify_delete: { type: Boolean, default: false },
  // the original managed subscriptionId used for group audit logging
  subscriptionId: { type: ObjectId },
  // when the user is set to expire (hard deletion)
  expiresAt: { type: Date },
  // when the user actually expired (hard deleted)
  expiredAt: { type: Date },
  // used by process_subscription_lifecycle_emails.mts to ensure the deletion notification gets sent
  notificationSentAt: { type: Date },
})

export const DeletedUserSchema = new Schema(
  {
    deleterData: DeleterDataSchema,
    user: UserSchema,
  },
  { collection: 'deletedUsers', minimize: false }
)

// Partial index covering only unprocessed managed-deletion records.
// Records drop out automatically once expiredAt is set.
DeletedUserSchema.index(
  { 'deleterData.verify_delete': 1, 'deleterData.expiresAt': 1 },
  { partialFilterExpression: { 'deleterData.expiredAt': null } }
)

// Covers the notification pass in
// scripts/process_subscription_lifecycle_deletions.mts. Queries must include
// 'deleterData.expiredAt': null or the partial filter makes this index
// ineligible and the lookup falls back to a collection scan.
DeletedUserSchema.index(
  { 'deleterData.verify_delete': 1, 'deleterData.notificationSentAt': 1 },
  {
    name: 'deleterData_verify_delete_notificationSentAt_1_unexpired_partial',
    partialFilterExpression: { 'deleterData.expiredAt': null },
  }
)

export const DeletedUser = mongoose.model('DeletedUser', DeletedUserSchema)
