import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import sinon from 'sinon'
import tk from 'timekeeper'
import moment from 'moment'
import Errors from '../../../../app/src/Features/Errors/Errors.js'
import mongoose from 'mongoose'
import { DeletedUser } from '../../../../app/src/models/DeletedUser.mjs'
import { User } from '../../../../app/src/models/User.mjs'

const ObjectId = mongoose.Types.ObjectId

vi.mock('../../../../app/src/Features/Errors/Errors.js', () =>
  vi.importActual('../../../../app/src/Features/Errors/Errors.js')
)

const modulePath = '../../../../app/src/Features/User/UserDeleter.mjs'

function stubExecResult(stub, args, resolvedValue) {
  const execStub = sinon.stub().resolves(resolvedValue)
  stub.withArgs(...args).returns({ exec: execStub })
  return execStub
}

describe('UserDeleter', function () {
  beforeEach(async function (ctx) {
    ctx.userId = new ObjectId()
    ctx.ipAddress = '1.2.3.4'

    ctx.settings = {
      shuttingDown: false,
      userHardDeletionDelay: 1000 * 60 * 60 * 24 * 90, // 90 days
      overleaf: {}, // needed for Features.hasFeature('saas') to return true
    }
    vi.doMock('@overleaf/settings', () => ({ default: ctx.settings }))
    vi.doMock('../../../../app/src/infrastructure/Mongoose.mjs', () => ({
      default: mongoose,
    }))

    tk.freeze(Date.now())

    ctx.user = new User({
      _id: ctx.userId,
      email: 'bob@bob.com',
      lastLoggedIn: Date.now() + 1000,
      signUpDate: Date.now() + 2000,
      loginCount: 10,
      overleaf: {
        id: 1234,
      },
      refered_users: ['wombat', 'potato'],
      refered_user_count: 2,
      referal_id: ['giraffe'],
    })

    ctx.ProjectDeleter = {
      promises: {
        deleteUsersProjects: sinon.stub().resolves(),
      },
    }

    ctx.SubscriptionHandler = {
      promises: {
        cancelSubscription: sinon.stub().resolves(),
      },
    }

    ctx.SubscriptionUpdater = {
      promises: {
        removeUserFromAllGroups: sinon.stub().resolves(),
      },
    }

    ctx.SubscriptionLocator = {
      promises: {
        getUsersSubscription: sinon.stub().resolves(),
        getUniqueManagedSubscriptionMemberOf: sinon.stub().resolves(),
      },
    }

    ctx.UserMembershipsHandler = {
      promises: {
        removeUserFromAllEntities: sinon.stub().resolves(),
      },
    }

    ctx.UserSessionsManager = {
      promises: {
        removeSessionsFromRedis: sinon.stub().resolves(),
      },
    }

    ctx.InstitutionsApi = {
      promises: {
        deleteAffiliations: sinon.stub().resolves(),
      },
    }

    ctx.UserAuditLogEntry = {
      deleteMany: sinon.stub().returns({ exec: sinon.stub().resolves() }),
    }

    ctx.Modules = {
      promises: { hooks: { fire: sinon.stub().resolves() } },
    }

    ctx.OnboardingDataCollectionManager = {
      deleteOnboardingDataCollection: sinon.stub().resolves(),
    }

    ctx.EmailHandler = {
      promises: {
        sendEmail: sinon.stub().resolves(),
      },
    }

    ctx.UserAuditLogHandler = {
      promises: {
        addEntry: sinon.stub().resolves(),
      },
    }

    vi.doMock('../../../../app/src/models/User', () => ({
      User,
    }))

    vi.doMock('../../../../app/src/models/DeletedUser', () => ({
      DeletedUser,
    }))

    vi.doMock('../../../../app/src/Features/User/UserSessionsManager', () => ({
      default: ctx.UserSessionsManager,
    }))

    vi.doMock(
      '../../../../app/src/Features/Subscription/SubscriptionHandler',
      () => ({
        default: ctx.SubscriptionHandler,
      })
    )

    vi.doMock(
      '../../../../app/src/Features/Subscription/SubscriptionUpdater',
      () => ({
        default: ctx.SubscriptionUpdater,
      })
    )

    vi.doMock(
      '../../../../app/src/Features/Subscription/SubscriptionLocator',
      () => ({
        default: ctx.SubscriptionLocator,
      })
    )

    vi.doMock(
      '../../../../app/src/Features/UserMembership/UserMembershipsHandler',
      () => ({
        default: ctx.UserMembershipsHandler,
      })
    )

    vi.doMock('../../../../app/src/Features/Project/ProjectDeleter', () => ({
      default: ctx.ProjectDeleter,
    }))

    vi.doMock(
      '../../../../app/src/Features/Institutions/InstitutionsAPI',
      () => ({
        default: ctx.InstitutionsApi,
      })
    )

    vi.doMock('../../../../app/src/models/UserAuditLogEntry', () => ({
      UserAuditLogEntry: ctx.UserAuditLogEntry,
    }))

    vi.doMock('../../../../app/src/Features/User/UserAuditLogHandler', () => ({
      default: ctx.UserAuditLogHandler,
    }))

    vi.doMock('../../../../app/src/infrastructure/Modules', () => ({
      default: ctx.Modules,
    }))

    vi.doMock(
      '../../../../app/src/Features/OnboardingDataCollection/OnboardingDataCollectionManager',
      () => ({
        default: ctx.OnboardingDataCollectionManager,
      })
    )

    vi.doMock('../../../../app/src/Features/Email/EmailHandler', () => ({
      default: ctx.EmailHandler,
    }))

    ctx.UserDeleter = (await import(modulePath)).default
  })

  afterEach(function (ctx) {
    tk.reset()
  })

  describe('deleteUser', function () {
    beforeEach(function (ctx) {
      ctx.findByIdStub = sinon.stub(User, 'findById')
      ctx.findByIdExecStub = stubExecResult(
        ctx.findByIdStub,
        [ctx.userId],
        ctx.user
      )
    })

    describe('managed user soft deletion', function () {
      beforeEach(function (ctx) {
        ctx.subscriptionId = new ObjectId()
        ctx.session = {
          withTransaction: sinon.stub().callsFake(callback => callback()),
          endSession: sinon.stub().resolves(),
        }
        ctx.startSession = sinon
          .stub(mongoose, 'startSession')
          .resolves(ctx.session)
        sinon.stub(DeletedUser, 'updateOne').resolves()
        ctx.deleteExec = sinon.stub().resolves({ deletedCount: 1 })
        ctx.deleteOne = sinon
          .stub(User, 'deleteOne')
          .returns({ exec: ctx.deleteExec })
        ctx.options = {
          verify_delete: true,
          subscriptionId: ctx.subscriptionId,
          deletionBatchId: 'attempt-123',
          skipEmail: true,
          skipSubscriptionCancellation: true,
        }
      })

      it('adds soft deletion audit log in the same transaction as user deletion', async function (ctx) {
        await ctx.UserDeleter.promises.deleteUser(ctx.userId, ctx.options)
        sinon.assert.calledWithExactly(
          ctx.deleteOne,
          { _id: ctx.userId },
          { session: ctx.session }
        )
        sinon.assert.calledWithExactly(
          ctx.Modules.promises.hooks.fire,
          'addGroupAuditLogEntry',
          {
            groupId: ctx.subscriptionId,
            operation: 'managed-user-soft-deleted',
            timestamp: sinon.match.instanceOf(Date),
            info: { entityId: ctx.userId, deletionBatchId: 'attempt-123' },
          },
          ctx.session
        )
        sinon.assert.calledOnce(ctx.session.endSession)
        sinon.assert.calledWith(
          ctx.ProjectDeleter.promises.deleteUsersProjects,
          ctx.userId,
          sinon.match({ deletionBatchId: 'attempt-123' })
        )
      })

      it('throws when adding the soft deletion audit log fails and closes the database session', async function (ctx) {
        ctx.Modules.promises.hooks.fire
          .withArgs('addGroupAuditLogEntry')
          .rejects(new Error('audit unavailable'))
        await expect(
          ctx.UserDeleter.promises.deleteUser(ctx.userId, ctx.options)
        ).to.be.rejectedWith('audit unavailable')
        sinon.assert.calledOnce(ctx.session.endSession)
      })

      it('does not add a soft deletion audit log when no user was deleted', async function (ctx) {
        ctx.deleteExec.resolves({ deletedCount: 0 })
        await ctx.UserDeleter.promises.deleteUser(ctx.userId, ctx.options)
        sinon.assert.neverCalledWith(
          ctx.Modules.promises.hooks.fire,
          'addGroupAuditLogEntry'
        )
      })

      it('does not add a soft deletion audit log when user deletion fails', async function (ctx) {
        ctx.deleteExec.rejects(new Error('deletion failed'))
        await expect(
          ctx.UserDeleter.promises.deleteUser(ctx.userId, ctx.options)
        ).to.be.rejectedWith('deletion failed')
        sinon.assert.neverCalledWith(
          ctx.Modules.promises.hooks.fire,
          'addGroupAuditLogEntry'
        )
        sinon.assert.calledOnce(ctx.session.endSession)
      })

      it('does not transfer the workspace projects, so they are deleted with the user', async function (ctx) {
        await ctx.UserDeleter.promises.deleteUser(ctx.userId, ctx.options)
        sinon.assert.neverCalledWith(
          ctx.Modules.promises.hooks.fire,
          'transferWorkspaceProjectsOfDeletedUser'
        )
      })
    })

    describe('when the user can be deleted', function () {
      beforeEach(function (ctx) {
        ctx.deletedUser = {
          user: ctx.user,
          deleterData: {
            deletedAt: new Date(),
            deletedUserId: ctx.userId,
            deleterIpAddress: ctx.ipAddress,
            deleterId: undefined,
            deletedUserLastLoggedIn: ctx.user.lastLoggedIn,
            deletedUserSignUpDate: ctx.user.signUpDate,
            deletedUserLoginCount: ctx.user.loginCount,
            deletedUserReferralId: ctx.user.referal_id,
            deletedUserReferredUsers: ctx.user.refered_users,
            deletedUserReferredUserCount: ctx.user.refered_user_count,
            deletedUserOverleafId: ctx.user.overleaf.id,
          },
        }
      })

      describe('when only the ip address is passed', function () {
        beforeEach(function (ctx) {
          ctx.deletedUserUpdateOneStub = sinon.stub(DeletedUser, 'updateOne')
          ctx.deletedUserUpdateOneStub
            .withArgs(
              { 'deleterData.deletedUserId': ctx.userId },
              ctx.deletedUser,
              { upsert: true }
            )
            .resolves()
        })

        describe('when unsubscribing in Mailchimp succeeds', function () {
          beforeEach(function (ctx) {
            ctx.userDeleteOneStub = sinon.stub(User, 'deleteOne')
            ctx.userDeleteOneExecStub = stubExecResult(
              ctx.userDeleteOneStub,
              [{ _id: ctx.userId }],
              undefined
            )
          })

          it('should find and the user in mongo by its id', async function (ctx) {
            await ctx.UserDeleter.promises.deleteUser(ctx.userId, {
              ipAddress: ctx.ipAddress,
            })
            expect(ctx.findByIdStub).to.have.been.called
            expect(ctx.findByIdExecStub).to.have.been.called
            expect(ctx.userDeleteOneStub).to.have.been.called
            expect(ctx.userDeleteOneExecStub).to.have.been.called
          })

          it('should delete all the projects of a user', async function (ctx) {
            await ctx.UserDeleter.promises.deleteUser(ctx.userId, {
              ipAddress: ctx.ipAddress,
            })
            expect(
              ctx.ProjectDeleter.promises.deleteUsersProjects
            ).to.have.been.calledWith(ctx.userId)
          })

          it("should cancel the user's subscription", async function (ctx) {
            await ctx.UserDeleter.promises.deleteUser(ctx.userId, {
              ipAddress: ctx.ipAddress,
            })
            expect(
              ctx.SubscriptionHandler.promises.cancelSubscription
            ).to.have.been.calledWith(ctx.user)
          })

          it('should not cancel the subscription with skipSubscriptionCancellation === true', async function (ctx) {
            await ctx.UserDeleter.promises.deleteUser(ctx.userId, {
              ipAddress: ctx.ipAddress,
              skipSubscriptionCancellation: true,
            })
            expect(ctx.SubscriptionHandler.promises.cancelSubscription).not.to
              .have.been.called
          })

          it('should still clean the user up with skipSubscriptionCancellation === true', async function (ctx) {
            await ctx.UserDeleter.promises.deleteUser(ctx.userId, {
              ipAddress: ctx.ipAddress,
              skipSubscriptionCancellation: true,
            })
            expect(
              ctx.InstitutionsApi.promises.deleteAffiliations
            ).to.have.been.calledWith(ctx.userId)
            expect(
              ctx.SubscriptionUpdater.promises.removeUserFromAllGroups
            ).to.have.been.calledWith(ctx.userId)
          })

          it('should delete user affiliations', async function (ctx) {
            await ctx.UserDeleter.promises.deleteUser(ctx.userId, {
              ipAddress: ctx.ipAddress,
            })
            expect(
              ctx.InstitutionsApi.promises.deleteAffiliations
            ).to.have.been.calledWith(ctx.userId)
          })

          it('should cleanup collabratec access tokens', async function (ctx) {
            await ctx.UserDeleter.promises.deleteUser(ctx.userId, {
              ipAddress: ctx.ipAddress,
            })
            expect(ctx.Modules.promises.hooks.fire).to.have.been.calledWith(
              'cleanupPersonalAccessTokens',
              ctx.userId,
              ['collabratec', 'git_bridge']
            )
          })

          it('should fire the deleteUser hook for modules', async function (ctx) {
            await ctx.UserDeleter.promises.deleteUser(ctx.userId, {
              ipAddress: ctx.ipAddress,
            })
            expect(ctx.Modules.promises.hooks.fire).to.have.been.calledWith(
              'deleteUser',
              ctx.userId.toString()
            )
          })

          it('should stop the user sessions', async function (ctx) {
            await ctx.UserDeleter.promises.deleteUser(ctx.userId, {
              ipAddress: ctx.ipAddress,
            })
            expect(
              ctx.UserSessionsManager.promises.removeSessionsFromRedis
            ).to.have.been.calledWith(ctx.user)
          })

          it('should remove user from group subscriptions', async function (ctx) {
            await ctx.UserDeleter.promises.deleteUser(ctx.userId, {
              ipAddress: ctx.ipAddress,
            })
            expect(
              ctx.SubscriptionUpdater.promises.removeUserFromAllGroups
            ).to.have.been.calledWith(ctx.userId, {
              skipWorkspaceProjectTransfer: true,
            })
          })

          it('should transfer the workspace projects to the group admins', async function (ctx) {
            await ctx.UserDeleter.promises.deleteUser(ctx.userId, {
              ipAddress: ctx.ipAddress,
            })
            expect(ctx.Modules.promises.hooks.fire).to.have.been.calledWith(
              'transferWorkspaceProjectsOfDeletedUser',
              ctx.userId,
              { initiatorId: ctx.userId, ipAddress: ctx.ipAddress }
            )
          })

          it('should transfer the workspace projects after removing the user from groups and memberships', async function (ctx) {
            await ctx.UserDeleter.promises.deleteUser(ctx.userId, {
              ipAddress: ctx.ipAddress,
            })
            const transferCall = ctx.Modules.promises.hooks.fire.withArgs(
              'transferWorkspaceProjectsOfDeletedUser'
            )
            expect(
              ctx.SubscriptionUpdater.promises.removeUserFromAllGroups
            ).to.have.been.calledBefore(transferCall)
            expect(
              ctx.UserMembershipsHandler.promises.removeUserFromAllEntities
            ).to.have.been.calledBefore(transferCall)
          })

          it('should transfer the workspace projects before deleting the user projects', async function (ctx) {
            await ctx.UserDeleter.promises.deleteUser(ctx.userId, {
              ipAddress: ctx.ipAddress,
            })
            expect(
              ctx.Modules.promises.hooks.fire.withArgs(
                'transferWorkspaceProjectsOfDeletedUser'
              )
            ).to.have.been.calledBefore(
              ctx.ProjectDeleter.promises.deleteUsersProjects
            )
          })

          it('should remove user memberships', async function (ctx) {
            await ctx.UserDeleter.promises.deleteUser(ctx.userId, {
              ipAddress: ctx.ipAddress,
            })
            expect(
              ctx.UserMembershipsHandler.promises.removeUserFromAllEntities
            ).to.have.been.calledWith(ctx.userId)
          })

          it('rejects if the user is a subscription admin', async function (ctx) {
            ctx.SubscriptionLocator.promises.getUsersSubscription.rejects({
              _id: 'some-subscription',
            })
            await expect(ctx.UserDeleter.promises.deleteUser(ctx.userId, {})).to
              .be.rejected
          })

          it('should create a deletedUser', async function (ctx) {
            await ctx.UserDeleter.promises.deleteUser(ctx.userId, {
              ipAddress: ctx.ipAddress,
            })
            expect(ctx.deletedUserUpdateOneStub).to.have.been.called
          })

          describe('email notifications', function () {
            it('should email the user', async function (ctx) {
              await ctx.UserDeleter.promises.deleteUser(ctx.userId, {
                ipAddress: ctx.ipAddress,
              })
              const emailOptions = {
                to: 'bob@bob.com',
                action: 'account deleted',
                actionDescribed: 'your Overleaf account was deleted',
              }
              expect(
                ctx.EmailHandler.promises.sendEmail
              ).to.have.been.calledWith('securityAlert', emailOptions)
            })

            it('should not email the user with skipEmail === true', async function (ctx) {
              await ctx.UserDeleter.promises.deleteUser(ctx.userId, {
                ipAddress: ctx.ipAddress,
                skipEmail: true,
              })
              expect(ctx.EmailHandler.promises.sendEmail).not.to.have.been
                .called
            })

            it('should fail when the email service fails', async function (ctx) {
              ctx.EmailHandler.promises.sendEmail = sinon
                .stub()
                .rejects(new Error('email failed'))
              await expect(
                ctx.UserDeleter.promises.deleteUser(ctx.userId, {
                  ipAddress: ctx.ipAddress,
                })
              ).to.be.rejectedWith('email failed')
            })

            describe('with "force: true" option', function () {
              it('should succeed when the email service fails', async function (ctx) {
                ctx.EmailHandler.promises.sendEmail = sinon
                  .stub()
                  .rejects(new Error('email failed'))
                await expect(
                  ctx.UserDeleter.promises.deleteUser(ctx.userId, {
                    ipAddress: ctx.ipAddress,
                    force: true,
                  })
                ).to.be.fulfilled
              })
            })
          })

          it('adds an account deletion audit log with the user as the person deleting the account', async function (ctx) {
            await ctx.UserDeleter.promises.deleteUser(ctx.userId, {
              ipAddress: ctx.ipAddress,
            })
            expect(
              ctx.UserAuditLogHandler.promises.addEntry
            ).to.have.been.calledWith(
              ctx.userId,
              'delete-account',
              ctx.userId,
              ctx.ipAddress,
              {}
            )
          })
        })

        describe('when called as a callback', function () {
          beforeEach(function (ctx) {
            ctx.userDeleteOneStub = sinon.stub(User, 'deleteOne')
            ctx.userDeleteOneExecStub = stubExecResult(
              ctx.userDeleteOneStub,
              [{ _id: ctx.userId }],
              undefined
            )
          })

          it('should delete the user', async function (ctx) {
            await ctx.UserDeleter.promises.deleteUser(ctx.userId, {
              ipAddress: ctx.ipAddress,
            })
            expect(ctx.userDeleteOneStub).to.have.been.called
            expect(ctx.userDeleteOneExecStub).to.have.been.called
            expect(ctx.deletedUserUpdateOneStub).to.have.been.called
          })
        })
      })

      describe('when a user and IP address are specified', function () {
        beforeEach(function (ctx) {
          ctx.ipAddress = '1.2.3.4'
          ctx.deleterId = new ObjectId()

          ctx.deletedUser.deleterData.deleterIpAddress = ctx.ipAddress
          ctx.deletedUser.deleterData.deleterId = ctx.deleterId

          ctx.deletedUserUpdateOneStub = sinon.stub(DeletedUser, 'updateOne')
          ctx.deletedUserUpdateOneStub
            .withArgs(
              { 'deleterData.deletedUserId': ctx.userId },
              ctx.deletedUser,
              { upsert: true }
            )
            .resolves()
          ctx.userDeleteOneStub = sinon.stub(User, 'deleteOne')
          ctx.userDeleteOneExecStub = stubExecResult(
            ctx.userDeleteOneStub,
            [{ _id: ctx.userId }],
            undefined
          )
        })

        it('should add the deleted user id and ip address to the deletedUser', async function (ctx) {
          await ctx.UserDeleter.promises.deleteUser(ctx.userId, {
            deleterUser: { _id: ctx.deleterId },
            ipAddress: ctx.ipAddress,
          })
          expect(ctx.deletedUserUpdateOneStub).to.have.been.called
        })

        it('adds an account deletion audit log with the specified person and IP address', async function (ctx) {
          await ctx.UserDeleter.promises.deleteUser(ctx.userId, {
            deleterUser: { _id: ctx.deleterId },
            ipAddress: ctx.ipAddress,
          })
          expect(
            ctx.UserAuditLogHandler.promises.addEntry
          ).to.have.been.calledWith(
            ctx.userId,
            'delete-account',
            ctx.deleterId,
            ctx.ipAddress,
            {}
          )
        })

        it('transfers the workspace projects on behalf of the specified person', async function (ctx) {
          await ctx.UserDeleter.promises.deleteUser(ctx.userId, {
            deleterUser: { _id: ctx.deleterId },
            ipAddress: ctx.ipAddress,
          })
          expect(ctx.Modules.promises.hooks.fire).to.have.been.calledWith(
            'transferWorkspaceProjectsOfDeletedUser',
            ctx.userId,
            { initiatorId: ctx.deleterId, ipAddress: ctx.ipAddress }
          )
        })

        describe('when called as a callback', function () {
          it('should delete the user', async function (ctx) {
            await ctx.UserDeleter.promises.deleteUser(ctx.userId, {
              deleterUser: { _id: ctx.deleterId },
              ipAddress: ctx.ipAddress,
            })

            expect(ctx.userDeleteOneStub).to.have.been.called
            expect(ctx.userDeleteOneExecStub).to.have.been.called
            expect(ctx.deletedUserUpdateOneStub).to.have.been.called
          })
        })
      })

      describe('when the user is part of a managed subscription', function () {
        beforeEach(function (ctx) {
          ctx.managedSubscriptionId = new ObjectId()
          ctx.SubscriptionLocator.promises.getUniqueManagedSubscriptionMemberOf.resolves(
            {
              _id: ctx.managedSubscriptionId,
            }
          )

          ctx.deletedUserUpdateOneStub = sinon.stub(DeletedUser, 'updateOne')
          ctx.deletedUserUpdateOneStub
            .withArgs(
              { 'deleterData.deletedUserId': ctx.userId },
              ctx.deletedUser,
              { upsert: true }
            )
            .resolves()
          ctx.userDeleteOneStub = sinon.stub(User, 'deleteOne')
          ctx.userDeleteOneExecStub = stubExecResult(
            ctx.userDeleteOneStub,
            [{ _id: ctx.userId }],
            undefined
          )
        })

        it('adds an account deletion audit log for a managed subscription user', async function (ctx) {
          await ctx.UserDeleter.promises.deleteUser(ctx.userId, {
            ipAddress: ctx.ipAddress,
          })
          expect(
            ctx.UserAuditLogHandler.promises.addEntry
          ).to.have.been.calledWith(
            ctx.userId,
            'delete-account',
            ctx.userId,
            ctx.ipAddress,
            {}
          )
        })
      })

      describe('when checking managed subscription fails', function () {
        beforeEach(function (ctx) {
          ctx.SubscriptionLocator.promises.getUniqueManagedSubscriptionMemberOf.rejects(
            new Error('subscription lookup failed')
          )

          ctx.deletedUserUpdateOneStub = sinon.stub(DeletedUser, 'updateOne')
          ctx.deletedUserUpdateOneStub
            .withArgs(
              { 'deleterData.deletedUserId': ctx.userId },
              ctx.deletedUser,
              { upsert: true }
            )
            .resolves()
          ctx.userDeleteOneStub = sinon.stub(User, 'deleteOne')
          ctx.userDeleteOneExecStub = stubExecResult(
            ctx.userDeleteOneStub,
            [{ _id: ctx.userId }],
            undefined
          )
        })

        it('still adds an account deletion audit log when the managed subscription lookup fails', async function (ctx) {
          await ctx.UserDeleter.promises.deleteUser(ctx.userId, {
            ipAddress: ctx.ipAddress,
          })
          expect(
            ctx.UserAuditLogHandler.promises.addEntry
          ).to.have.been.calledWith(
            ctx.userId,
            'delete-account',
            ctx.userId,
            ctx.ipAddress,
            {}
          )
        })
      })
    })

    describe('when the user cannot be deleted because they are a subscription admin', function () {
      beforeEach(function (ctx) {
        ctx.SubscriptionLocator.promises.getUsersSubscription.resolves({
          _id: 'some-subscription',
        })
      })

      it('fails with a SubscriptionAdminDeletionError', async function (ctx) {
        await expect(
          ctx.UserDeleter.promises.deleteUser(ctx.userId)
        ).to.be.rejectedWith(Errors.SubscriptionAdminDeletionError)
      })

      it('should not create a deletedUser', async function (ctx) {
        ctx.deletedUserUpdateOneStub = sinon
          .stub(DeletedUser, 'updateOne')
          .resolves()
        await expect(ctx.UserDeleter.promises.deleteUser(ctx.userId)).to.be
          .rejected
        expect(ctx.deletedUserUpdateOneStub).not.to.have.been.called
      })

      it('should not remove the user from mongo', async function (ctx) {
        ctx.userDeleteOneStub = sinon.stub(User, 'deleteOne').returns({
          exec: sinon.stub().resolves(),
        })
        await expect(ctx.UserDeleter.promises.deleteUser(ctx.userId)).to.be
          .rejected
        expect(ctx.userDeleteOneStub).not.to.have.been.called
      })
    })
  })

  describe('ensureCanDeleteUser', function () {
    it('should not return error when user can be deleted', async function (ctx) {
      ctx.SubscriptionLocator.promises.getUsersSubscription.resolves(null)
      let error
      try {
        await ctx.UserDeleter.promises.ensureCanDeleteUser(ctx.user)
      } catch (e) {
        error = e
      } finally {
        expect(error).not.to.exist
      }
    })

    it('should return custom error when user is group admin', async function (ctx) {
      ctx.SubscriptionLocator.promises.getUsersSubscription.resolves({
        _id: '123abc',
      })
      let error
      try {
        await ctx.UserDeleter.promises.ensureCanDeleteUser(ctx.user)
      } catch (e) {
        error = e
      } finally {
        expect(error).to.be.instanceof(Errors.SubscriptionAdminDeletionError)
      }
    })

    it('propagates errors', async function (ctx) {
      ctx.SubscriptionLocator.promises.getUsersSubscription.rejects(
        new Error('Some error')
      )
      let error
      try {
        await ctx.UserDeleter.promises.ensureCanDeleteUser(ctx.user)
      } catch (e) {
        error = e
      } finally {
        expect(error).to.be.instanceof(Error)
      }
    })

    it('should not return error when the admin owns the subscription being deleted', async function (ctx) {
      const subscriptionId = new ObjectId()
      ctx.SubscriptionLocator.promises.getUsersSubscription.resolves({
        _id: subscriptionId,
      })
      let error
      try {
        await ctx.UserDeleter.promises.ensureCanDeleteUser(ctx.user, {
          subscriptionId,
        })
      } catch (e) {
        error = e
      } finally {
        expect(error).not.to.exist
      }
    })

    it('should return custom error when the admin owns a different subscription', async function (ctx) {
      ctx.SubscriptionLocator.promises.getUsersSubscription.resolves({
        _id: new ObjectId(),
      })
      let error
      try {
        await ctx.UserDeleter.promises.ensureCanDeleteUser(ctx.user, {
          subscriptionId: new ObjectId(),
        })
      } catch (e) {
        error = e
      } finally {
        expect(error).to.be.instanceof(Errors.SubscriptionAdminDeletionError)
      }
    })
  })

  describe('expireDeletedUsersAfterDuration', function () {
    const userId1 = new ObjectId()
    const userId2 = new ObjectId()

    beforeEach(function (ctx) {
      ctx.deletedUsers = [
        {
          user: { _id: userId1 },
          deleterData: { deletedUserId: userId1 },
          save: sinon.stub().resolves(),
        },
        {
          user: { _id: userId2 },
          deleterData: { deletedUserId: userId2 },
          save: sinon.stub().resolves(),
        },
      ]

      ctx.deletedUserFindStub = sinon.stub(DeletedUser, 'find')
      ctx.deletedUserFindExecStub = stubExecResult(
        ctx.deletedUserFindStub,
        [
          {
            'deleterData.deletedAt': {
              $lt: new Date(moment().subtract(90, 'days')),
            },
            'deleterData.verify_delete': { $ne: true },
            user: {
              $type: 'object',
            },
          },
        ],
        ctx.deletedUsers
      )
      ctx.deletedUserFindOneStub = sinon.stub(DeletedUser, 'findOne')
      ctx.deletedUserFindOneExecStubs = []
      for (const deletedUser of ctx.deletedUsers) {
        ctx.deletedUserFindOneExecStubs.push(
          stubExecResult(
            ctx.deletedUserFindOneStub,
            [
              {
                'deleterData.deletedUserId':
                  deletedUser.deleterData.deletedUserId,
              },
            ],
            deletedUser
          )
        )
      }
    })

    it('clears data from all deleted users but not marked for verification', async function (ctx) {
      await ctx.UserDeleter.promises.expireDeletedUsersAfterDuration()
      expect(ctx.deletedUserFindStub).to.have.been.called
      expect(ctx.deletedUserFindExecStub).to.have.been.called
      for (const [index, deletedUser] of ctx.deletedUsers.entries()) {
        expect(ctx.deletedUserFindOneExecStubs[index]).to.have.been.called
        expect(deletedUser.user).to.be.undefined
        expect(deletedUser.save.called).to.be.true
      }
    })

    it('removes user audit logs during hard deletion', async function (ctx) {
      await ctx.UserDeleter.promises.expireDeletedUsersAfterDuration()
      for (const deletedUser of ctx.deletedUsers) {
        expect(ctx.UserAuditLogEntry.deleteMany).to.have.been.calledWith({
          userId: deletedUser.deleterData.deletedUserId,
        })
      }
    })
  })

  describe('expireDeletedUsersAfterDuration when graceful shutdown is in progress', function () {
    const userId1 = new ObjectId()
    const userId2 = new ObjectId()

    beforeEach(async function (ctx) {
      ctx.settings.shuttingDown = true

      ctx.deletedUsers = [
        {
          user: { _id: userId1 },
          deleterData: { deletedUserId: userId1 },
          save: sinon.stub().resolves(),
        },
        {
          user: { _id: userId2 },
          deleterData: { deletedUserId: userId2 },
          save: sinon.stub().resolves(),
        },
      ]

      ctx.deletedUserFindStub = sinon.stub(DeletedUser, 'find')
      ctx.deletedUserFindExecStub = stubExecResult(
        ctx.deletedUserFindStub,
        [
          {
            'deleterData.deletedAt': {
              $lt: new Date(moment().subtract(90, 'days')),
            },
            'deleterData.verify_delete': { $ne: true },
            user: {
              $type: 'object',
            },
          },
        ],
        ctx.deletedUsers
      )

      // Only set up findOne for the first user since shutdown stops after it
      ctx.deletedUserFindOneStub = sinon.stub(DeletedUser, 'findOne')
      ctx.deletedUserFindOneExecStub = stubExecResult(
        ctx.deletedUserFindOneStub,
        [
          {
            'deleterData.deletedUserId': userId1,
          },
        ],
        ctx.deletedUsers[0]
      )

      await ctx.UserDeleter.promises.expireDeletedUsersAfterDuration()
    })

    it('should stop processing after the first user deletion', function (ctx) {
      expect(ctx.deletedUserFindStub).to.have.been.called
      expect(ctx.deletedUserFindExecStub).to.have.been.called
      expect(ctx.deletedUserFindOneStub).to.have.been.called
      expect(ctx.deletedUserFindOneExecStub).to.have.been.called
      expect(ctx.deletedUsers[0].save).to.have.been.called
      expect(ctx.deletedUsers[1].save).not.to.have.been.called
    })

    it('should log a warning about the early termination due to graceful shutdown', function (ctx) {
      expect(ctx.logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          userCount: ctx.deletedUsers.length,
          processedCount: 1,
        }),
        'graceful shutdown in progress, stopping batch of deleted users early'
      )
    })
  })

  describe('expireDeletedUser', function () {
    beforeEach(function (ctx) {
      ctx.deletedUser = new DeletedUser({
        user: ctx.user,
        deleterData: {
          deleterIpAddress: '1.1.1.1',
          deletedUserId: ctx.userId,
        },
      })

      ctx.deletedUserSaveStub = sinon.stub(ctx.deletedUser, 'save').resolves()
      ctx.deletedUserFindOneStub = sinon.stub(DeletedUser, 'findOne')
      ctx.deletedUserFindOneExecStub = stubExecResult(
        ctx.deletedUserFindOneStub,
        [{ 'deleterData.deletedUserId': ctx.userId }],
        ctx.deletedUser
      )
    })

    it('should find the user by user ID', async function (ctx) {
      await ctx.UserDeleter.promises.expireDeletedUser(ctx.userId)
      expect(ctx.deletedUserFindOneStub).to.have.been.called
      expect(ctx.deletedUserFindOneExecStub).to.have.been.called
    })

    it('should remove the user data from mongo', async function (ctx) {
      await ctx.UserDeleter.promises.expireDeletedUser(ctx.userId)
      expect(ctx.deletedUser.user).not.to.exist
    })

    it('should remove the IP address from mongo', async function (ctx) {
      await ctx.UserDeleter.promises.expireDeletedUser(ctx.userId)
      expect(ctx.deletedUser.deleterData.ipAddress).not.to.exist
    })

    it('should not delete other deleterData fields', async function (ctx) {
      await ctx.UserDeleter.promises.expireDeletedUser(ctx.userId)
      expect(ctx.deletedUser.deleterData.deletedUserId).to.equal(ctx.userId)
    })

    it('should save the record to mongo', async function (ctx) {
      await ctx.UserDeleter.promises.expireDeletedUser(ctx.userId)
      expect(ctx.deletedUserSaveStub).to.have.been.called
    })

    it('should set expiredAt on the deleted user record', async function (ctx) {
      await ctx.UserDeleter.promises.expireDeletedUser(ctx.userId)
      expect(ctx.deletedUser.deleterData.expiredAt).to.be.instanceof(Date)
    })

    it('should fire the expireDeletedUser hook for modules', async function (ctx) {
      await ctx.UserDeleter.promises.expireDeletedUser(ctx.userId)
      expect(ctx.Modules.promises.hooks.fire).to.have.been.calledWith(
        'expireDeletedUser',
        ctx.userId.toString()
      )
    })

    describe('when called as a callback', function () {
      it('should expire the user', async function (ctx) {
        await new Promise(resolve => {
          ctx.UserDeleter.expireDeletedUser(ctx.userId, err => {
            expect(err).not.to.exist
            expect(ctx.deletedUserFindOneStub).to.have.been.called
            expect(ctx.deletedUserFindOneExecStub).to.have.been.called
            expect(ctx.deletedUserSaveStub).to.have.been.called
            expect(ctx.deletedUser.user).not.to.exist
            expect(ctx.deletedUser.deleterData.ipAddress).not.to.exist
            resolve()
          })
        })
      })
    })
  })

  describe('expireVerifyDeletedUsers', function () {
    beforeEach(function (ctx) {
      ctx.DeletedUserMock = sinon.mock(DeletedUser)
      ctx.session = {
        withTransaction: sinon.stub().callsFake(callback => callback()),
        endSession: sinon.stub().resolves(),
      }
      sinon.stub(mongoose, 'startSession').resolves(ctx.session)
      sinon.stub(User, 'exists').returns({ exec: sinon.stub().resolves(null) })
      ctx.expireExec = sinon.stub().resolves({ matchedCount: 1 })
      ctx.expireUpdate = sinon
        .stub(DeletedUser, 'updateOne')
        .returns({ exec: ctx.expireExec })
      ctx.subscriptionId = new ObjectId()
      ctx.userId1 = new ObjectId()
      ctx.userId2 = new ObjectId()

      ctx.verifiedDeletedUsers = [
        {
          _id: new ObjectId(),
          deleterData: {
            deletedUserId: ctx.userId1,
            subscriptionId: ctx.subscriptionId,
            verify_delete: true,
            expiresAt: moment().subtract(1, 'day').toDate(),
          },
          user: { _id: ctx.userId1, email: 'user1@example.com' },
          save: sinon.stub().resolves(),
        },
        {
          _id: new ObjectId(),
          deleterData: {
            deletedUserId: ctx.userId2,
            subscriptionId: ctx.subscriptionId,
            verify_delete: true,
            expiresAt: moment().subtract(1, 'day').toDate(),
          },
          user: { _id: ctx.userId2, email: 'user2@example.com' },
          save: sinon.stub().resolves(),
        },
      ]

      ctx.nowDate = new Date()
    })

    afterEach(function (ctx) {
      ctx.DeletedUserMock.restore()
    })

    describe('when verified deleted users exist', function () {
      beforeEach(async function (ctx) {
        ctx.DeletedUserMock.expects('find')
          .withArgs({
            'deleterData.verify_delete': true,
            'deleterData.expiresAt': { $lte: ctx.nowDate },
            'deleterData.expiredAt': null,
            user: { $type: 'object' },
          })
          .returns({
            sort: sinon.stub().returns({
              exec: sinon.stub().resolves(ctx.verifiedDeletedUsers),
            }),
          })

        for (const deletedUser of ctx.verifiedDeletedUsers) {
          ctx.DeletedUserMock.expects('findOne')
            .withArgs({
              'deleterData.deletedUserId':
                deletedUser.deleterData.deletedUserId,
            })
            .returns({ exec: sinon.stub().resolves(deletedUser) })
        }
      })

      it('should query for verify_delete users with expiredAt null', async function (ctx) {
        const result = await ctx.UserDeleter.promises.expireVerifyDeletedUsers(
          ctx.nowDate
        )
        expect(result).to.deep.equal({ hadErrors: false })
        ctx.DeletedUserMock.verify()
      })

      it('removes user audit logs outside the hard deletion transaction', async function (ctx) {
        await ctx.UserDeleter.promises.expireVerifyDeletedUsers(ctx.nowDate)
        sinon.assert.calledTwice(ctx.UserAuditLogEntry.deleteMany)
        for (const deletedUser of ctx.verifiedDeletedUsers) {
          const cleanupCall = ctx.UserAuditLogEntry.deleteMany.withArgs({
            userId: deletedUser.deleterData.deletedUserId,
          })
          sinon.assert.calledOnce(cleanupCall)
          sinon.assert.calledWithExactly(cleanupCall, {
            userId: deletedUser.deleterData.deletedUserId,
          })
        }
      })

      it('adds each user hard deletion audit log in the hard deletion transaction', async function (ctx) {
        await ctx.UserDeleter.promises.expireVerifyDeletedUsers(ctx.nowDate)
        for (const deletedUser of ctx.verifiedDeletedUsers) {
          sinon.assert.calledWithExactly(
            ctx.Modules.promises.hooks.fire,
            'addGroupAuditLogEntry',
            {
              groupId: ctx.subscriptionId,
              operation: 'managed-user-hard-deleted',
              timestamp: ctx.nowDate,
              info: { entityId: deletedUser.deleterData.deletedUserId },
            },
            ctx.session
          )
        }
      })

      it('reports errors when adding user hard deletion audit logs fails and closes each database session', async function (ctx) {
        ctx.Modules.promises.hooks.fire
          .withArgs(
            'addGroupAuditLogEntry',
            sinon.match({ operation: 'managed-user-hard-deleted' })
          )
          .rejects(new Error('audit unavailable'))
        const result = await ctx.UserDeleter.promises.expireVerifyDeletedUsers(
          ctx.nowDate
        )
        expect(result).to.deep.equal({ hadErrors: true })
        sinon.assert.calledTwice(ctx.session.endSession)
      })

      it('does not add another hard deletion audit log when another worker has already hard deleted the user', async function (ctx) {
        ctx.expireExec.resolves({ matchedCount: 0 })
        await ctx.UserDeleter.promises.expireVerifyDeletedUsers(ctx.nowDate)
        sinon.assert.neverCalledWith(
          ctx.Modules.promises.hooks.fire,
          'addGroupAuditLogEntry',
          sinon.match({ operation: 'managed-user-hard-deleted' })
        )
        sinon.assert.calledTwice(ctx.UserAuditLogEntry.deleteMany)
        sinon.assert.calledWithExactly(ctx.UserAuditLogEntry.deleteMany, {
          userId: ctx.userId1,
        })
        sinon.assert.calledWithExactly(ctx.UserAuditLogEntry.deleteMany, {
          userId: ctx.userId2,
        })
      })
    })

    describe('when no verified deleted users exist', function () {
      beforeEach(async function (ctx) {
        ctx.DeletedUserMock.expects('find')
          .withArgs({
            'deleterData.verify_delete': true,
            'deleterData.expiresAt': { $lte: ctx.nowDate },
            'deleterData.expiredAt': null,
            user: { $type: 'object' },
          })
          .returns({
            sort: sinon.stub().returns({
              exec: sinon.stub().resolves([]),
            }),
          })

        await ctx.UserDeleter.promises.expireVerifyDeletedUsers(ctx.nowDate)
      })

      it('does not add audit logs when no users are due for hard deletion', function (ctx) {
        sinon.assert.neverCalledWith(
          ctx.Modules.promises.hooks.fire,
          'addGroupAuditLogEntry'
        )
      })
    })

    describe('when expireDeletedUser fails for a user', function () {
      beforeEach(async function (ctx) {
        ctx.DeletedUserMock.expects('find')
          .withArgs(sinon.match.object)
          .returns({
            sort: sinon.stub().returns({
              exec: sinon.stub().resolves(ctx.verifiedDeletedUsers),
            }),
          })

        // First user's findOne throws during expireDeletedUser
        ctx.DeletedUserMock.expects('findOne')
          .withArgs({ 'deleterData.deletedUserId': ctx.userId1 })
          .returns({ exec: sinon.stub().rejects(new Error('db error')) })

        // Second user succeeds
        ctx.DeletedUserMock.expects('findOne')
          .withArgs({ 'deleterData.deletedUserId': ctx.userId2 })
          .returns({
            exec: sinon.stub().resolves(ctx.verifiedDeletedUsers[1]),
          })

        await ctx.UserDeleter.promises.expireVerifyDeletedUsers(ctx.nowDate)
      })

      it('removes user audit logs only for the user whose hard deletion succeeded', function (ctx) {
        sinon.assert.calledOnceWithExactly(ctx.UserAuditLogEntry.deleteMany, {
          userId: ctx.userId2,
        })
      })

      it('logs one failed and one successful user hard deletion and audits the successful user', function (ctx) {
        expect(ctx.logger.info).toHaveBeenCalledWith(
          {
            subscriptionId: ctx.subscriptionId,
            initialCount: 2,
            deleted: 1,
            remaining: 1,
            failures: 1,
          },
          'completed expiration and verification batch for subscription'
        )
        sinon.assert.calledWith(
          ctx.Modules.promises.hooks.fire,
          'addGroupAuditLogEntry',
          sinon.match({
            operation: 'managed-user-hard-deleted',
            info: { entityId: ctx.userId2 },
          })
        )
      })
    })
  })

  describe('expireDeletedUsers', function () {
    beforeEach(function (ctx) {
      ctx.DeletedUserMock = sinon.mock(DeletedUser)
    })

    afterEach(function (ctx) {
      ctx.DeletedUserMock.restore()
    })

    it('runs both expiration pipelines and returns hadErrors', async function (ctx) {
      const nowDate = new Date()

      // expireDeletedUsersAfterDuration: no users
      ctx.DeletedUserMock.expects('find')
        .once()
        .withArgs(sinon.match({ 'deleterData.verify_delete': { $ne: true } }))
        .returns({ exec: sinon.stub().resolves([]) })

      // expireVerifyDeletedUsers: no users
      ctx.DeletedUserMock.expects('find')
        .once()
        .withArgs(sinon.match({ 'deleterData.verify_delete': true }))
        .returns({
          sort: sinon.stub().returns({ exec: sinon.stub().resolves([]) }),
        })

      const result = await ctx.UserDeleter.promises.expireDeletedUsers(nowDate)
      expect(result).to.deep.equal({ hadErrors: false })
    })
  })
})
