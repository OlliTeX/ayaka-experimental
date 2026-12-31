import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest'
import sinon from 'sinon'
import mongodb from 'mongodb-legacy'

const modulePath =
  '../../../../app/src/Features/Subscription/SubscriptionUpdater'

const { ObjectId } = mongodb

describe('SubscriptionUpdater', function () {
  beforeEach(async function (ctx) {
    ctx.recurlyPlan = { planCode: 'recurly-plan' }
    ctx.recurlySubscription = {
      uuid: '1238uoijdasjhd',
      plan: {
        plan_code: ctx.recurlyPlan.planCode,
      },
    }

    ctx.adminUser = { _id: (ctx.adminuser_id = '5208dd34438843e2db000007') }
    ctx.otherUserId = '5208dd34438842e2db000005'
    ctx.allUserIds = ['13213', 'dsadas', 'djsaiud89']
    ctx.subscription = {
      _id: '111111111111111111111111',
      admin_id: ctx.adminUser._id,
      manager_ids: [ctx.adminUser._id],
      member_ids: [],
      save: sinon.stub().resolves(),
      planCode: 'student_or_something',
      recurlySubscription_id: 'abc123def456fab789',
    }
    ctx.user_id = ctx.adminuser_id

    ctx.groupSubscription = {
      _id: '222222222222222222222222',
      admin_id: ctx.adminUser._id,
      manager_ids: [ctx.adminUser._id],
      member_ids: ctx.allUserIds,
      save: sinon.stub().resolves(),
      groupPlan: true,
      planCode: 'group_subscription',
      recurlySubscription_id: '456fab789abc123def',
    }
    ctx.betterGroupSubscription = {
      _id: '999999999999999999999999',
      admin_id: ctx.adminUser._id,
      manager_ids: [ctx.adminUser._id],
      member_ids: [ctx.otherUserId],
      save: sinon.stub().resolves(),
      groupPlan: true,
      planCode: 'better_group_subscription',
      recurlySubscription_id: '123def456fab789abc',
    }

    const subscription = ctx.subscription
    ctx.SubscriptionModel = class {
      constructor(opts) {
        // Always return our mock subscription when creating a new one
        subscription.admin_id = opts.admin_id
        subscription.manager_ids = [opts.admin_id]
        return subscription
      }

      save() {
        return Promise.resolve(subscription)
      }
    }
    ctx.SubscriptionModel.deleteOne = sinon
      .stub()
      .returns({ exec: sinon.stub().resolves() })
    ctx.SubscriptionModel.updateOne = sinon
      .stub()
      .returns({ exec: sinon.stub().resolves() })
    ctx.SubscriptionModel.findOne = sinon.stub().resolves()
    ctx.SubscriptionModel.findById = sinon.stub().resolves()
    ctx.SubscriptionModel.updateMany = sinon
      .stub()
      .returns({ exec: sinon.stub().resolves() })
    ctx.SubscriptionModel.findOneAndUpdate = sinon.stub().returns({
      exec: sinon.stub().resolves(ctx.subscription),
    })

    ctx.SSOConfigModel = class {}
    ctx.SSOConfigModel.findOne = sinon.stub().returns({
      lean: sinon.stub().returns({
        exec: sinon.stub().resolves({ enabled: true }),
      }),
    })

    ctx.GroupPolicyModel = class {}
    ctx.GroupPolicyModel.updateOne = sinon
      .stub()
      .returns({ exec: sinon.stub().resolves() })
    ctx.newGroupPolicyId = new ObjectId()
    ctx.GroupPolicyModel.create = sinon
      .stub()
      .resolves({ _id: ctx.newGroupPolicyId })

    ctx.SubscriptionLocator = {
      promises: {
        getUsersSubscription: sinon.stub(),
        getGroupSubscriptionMemberOf: sinon.stub(),
        getMemberSubscriptions: sinon.stub().resolves([]),
        getManagedGroupSubscriptions: sinon.stub().resolves([]),
        getSubscription: sinon.stub(),
      },
    }

    ctx.SubscriptionLocator.promises.getSubscription
      .withArgs(ctx.subscription._id)
      .resolves(ctx.subscription)

    ctx.Settings = {
      apis: {
        v1: {
          url: 'http://v1.example.com',
          user: 'v1-user',
          pass: 'v1-pass',
          timeout: 1000,
        },
      },
      defaultPlanCode: 'personal',
      defaultFeatures: { default: 'features' },
      enableManagedGroupSubscriptionLapsing: true,
      plans: [
        ctx.recurlyPlan,
        { planCode: ctx.subscription.planCode, features: {} },
        {
          planCode: ctx.groupSubscription.planCode,
          features: {
            collaborators: 10,
            compileTimeout: 60,
            dropbox: true,
          },
        },
        {
          planCode: ctx.betterGroupSubscription.planCode,
          features: {
            collaborators: -1,
            compileTimeout: 240,
            dropbox: true,
          },
        },
      ],
      mongo: {
        options: {
          appname: 'web',
          maxPoolSize: 100,
          serverSelectionTimeoutMS: 60000,
          socketTimeoutMS: 60000,
          monitorCommands: true,
          family: 4,
        },
        url: 'mongodb://mongo/test-overleaf',
        hasSecondaries: false,
      },
    }

    ctx.UserFeaturesUpdater = {
      promises: {
        updateFeatures: sinon.stub().resolves(),
      },
    }

    ctx.ReferalFeatures = {
      promises: {
        getBonusFeatures: sinon.stub().resolves(),
      },
    }

    ctx.FeaturesUpdater = {
      promises: {
        scheduleRefreshFeatures: sinon.stub().resolves(),
        scheduleRefreshFeaturesForSubscription: sinon.stub().resolves(),
        refreshFeatures: sinon.stub().resolves({}),
      },
    }

    ctx.DeletedSubscription = {
      findOneAndUpdate: sinon.stub().returns({ exec: sinon.stub().resolves() }),
    }

    ctx.AnalyticsManager = {
      recordEventForUserInBackground: sinon.stub().resolves(),
      setUserPropertyForUserInBackground: sinon.stub(),
      registerAccountMapping: sinon.stub(),
    }

    ctx.Features = {
      hasFeature: sinon.stub().returns(false),
    }

    ctx.UserAuditLogHandler = {
      promises: {
        addEntry: sinon.stub().resolves(),
      },
    }

    ctx.SubscriptionLifecycleManager = {
      toLapsed: sinon.stub().resolves(),
    }

    ctx.UserUpdater = {
      promises: {
        updateUser: sinon.stub().resolves(),
      },
    }

    ctx.UserGetter = {
      promises: {
        getUsers: sinon
          .stub()
          .callsFake(async userIds => userIds.map(_id => ({ _id }))),
      },
    }

    vi.doMock('../../../../app/src/models/Subscription', () => ({
      Subscription: ctx.SubscriptionModel,
    }))

    vi.doMock('../../../../app/src/models/SSOConfig', () => ({
      SSOConfig: ctx.SSOConfigModel,
    }))

    vi.doMock('../../../../app/src/models/GroupPolicy', () => ({
      GroupPolicy: ctx.GroupPolicyModel,
    }))

    vi.doMock(
      '../../../../app/src/Features/Subscription/UserFeaturesUpdater',
      () => ({
        default: ctx.UserFeaturesUpdater,
      })
    )

    vi.doMock(
      '../../../../app/src/Features/Subscription/SubscriptionLocator',
      () => ({
        default: ctx.SubscriptionLocator,
      })
    )

    vi.doMock('@overleaf/settings', () => ({
      default: ctx.Settings,
    }))

    vi.doMock('../../../../app/src/infrastructure/mongodb', () => ({
      db: {},
      ObjectId,
    }))

    vi.doMock(
      '../../../../app/src/Features/Subscription/FeaturesUpdater',
      () => ({
        default: ctx.FeaturesUpdater,
      })
    )

    vi.doMock('../../../../app/src/models/DeletedSubscription', () => ({
      DeletedSubscription: ctx.DeletedSubscription,
    }))

    vi.doMock(
      '../../../../app/src/Features/Analytics/AnalyticsManager',
      () => ({
        default: ctx.AnalyticsManager,
      })
    )

    vi.doMock(
      '../../../../app/src/Features/Analytics/AccountMappingHelper',
      () => ({
        default: (ctx.AccountMappingHelper = {
          generateSubscriptionToRecurlyMapping: sinon.stub(),
        }),
      })
    )

    vi.doMock('../../../../app/src/infrastructure/Features', () => ({
      default: ctx.Features,
    }))

    vi.doMock('../../../../app/src/Features/User/UserAuditLogHandler', () => ({
      default: ctx.UserAuditLogHandler,
    }))

    vi.doMock('../../../../app/src/Features/User/UserUpdater', () => ({
      default: ctx.UserUpdater,
    }))

    vi.doMock('../../../../app/src/Features/User/UserGetter', () => ({
      default: ctx.UserGetter,
    }))

    vi.doMock(
      '../../../../app/src/Features/Subscription/SubscriptionLifecycleManager.mts',
      () => ({
        default: ctx.SubscriptionLifecycleManager,
      })
    )

    vi.doMock('../../../../app/src/infrastructure/Modules', () => ({
      default: (ctx.Modules = {
        promises: {
          hooks: {
            fire: sinon.stub().resolves(),
          },
        },
      }),
    }))

    ctx.SubscriptionUpdater = (await import(modulePath)).default
  })

  describe('updateAdmin', function () {
    it('should update the subscription admin', async function (ctx) {
      ctx.subscription.groupPlan = true
      await ctx.SubscriptionUpdater.promises.updateAdmin(
        ctx.subscription,
        ctx.otherUserId
      )
      const query = {
        _id: new ObjectId(ctx.subscription._id),
        customAccount: true,
      }
      const update = {
        $set: { admin_id: new ObjectId(ctx.otherUserId) },
        $addToSet: { manager_ids: new ObjectId(ctx.otherUserId) },
      }
      ctx.SubscriptionModel.updateOne.should.have.been.calledOnce
      ctx.SubscriptionModel.updateOne.should.have.been.calledWith(query, update)
    })

    it("should fire setUserProperties for both old and new admin's group_role on group subscriptions", async function (ctx) {
      ctx.subscription.groupPlan = true
      ctx.SubscriptionLocator.promises.getManagedGroupSubscriptions
        .withArgs(ctx.otherUserId)
        .resolves([{ admin_id: { _id: ctx.otherUserId } }])
      ctx.SubscriptionLocator.promises.getManagedGroupSubscriptions
        .withArgs(ctx.adminUser._id)
        .resolves([{ admin_id: { _id: ctx.otherUserId } }])

      await ctx.SubscriptionUpdater.promises.updateAdmin(
        ctx.subscription,
        ctx.otherUserId
      )

      expect(ctx.Modules.promises.hooks.fire).to.have.been.calledWith(
        'setUserProperties',
        ctx.adminUser._id,
        { group_role: 'manager' }
      )
      expect(ctx.Modules.promises.hooks.fire).to.have.been.calledWith(
        'setUserProperties',
        ctx.otherUserId,
        { group_role: 'admin' }
      )
    })

    it('should not fire setUserProperties for group_role on non-group subscriptions', async function (ctx) {
      await ctx.SubscriptionUpdater.promises.updateAdmin(
        ctx.subscription,
        ctx.otherUserId
      )
      expect(ctx.Modules.promises.hooks.fire).to.not.have.been.calledWith(
        'setUserProperties',
        sinon.match.any,
        sinon.match.has('group_role')
      )
    })

    it('should remove the manager for non-group subscriptions', async function (ctx) {
      await ctx.SubscriptionUpdater.promises.updateAdmin(
        ctx.subscription,
        ctx.otherUserId
      )
      const query = {
        _id: new ObjectId(ctx.subscription._id),
        customAccount: true,
      }
      const update = {
        $set: {
          admin_id: new ObjectId(ctx.otherUserId),
          manager_ids: [new ObjectId(ctx.otherUserId)],
        },
      }
      ctx.SubscriptionModel.updateOne.should.have.been.calledOnce
      ctx.SubscriptionModel.updateOne.should.have.been.calledWith(query, update)
    })
  })

  describe('transferSubscriptionOwnership', function () {
    it('should transfer the subscription ownership for group subscriptions', async function (ctx) {
      ctx.subscription.groupPlan = true
      ctx.subscription.paymentProvider = {
        id: 'stripe-123',
        name: 'stripe-us',
      }
      await ctx.SubscriptionUpdater.promises.transferSubscriptionOwnership(
        ctx.subscription,
        ctx.otherUserId,
        false
      )
      const query = {
        _id: new ObjectId(ctx.subscription._id),
      }
      const update = {
        $set: {
          admin_id: new ObjectId(ctx.otherUserId),
          previousPaymentProvider: ctx.subscription.paymentProvider,
        },
        $addToSet: { manager_ids: new ObjectId(ctx.otherUserId) },
      }
      ctx.SubscriptionModel.updateOne.should.have.been.calledOnce
      ctx.SubscriptionModel.updateOne.should.have.been.calledWith(query, update)
    })

    it('should transfer the subscription ownership for non-group subscriptions', async function (ctx) {
      ctx.subscription.paymentProvider = {
        id: 'stripe-123',
        name: 'stripe-us',
      }
      await ctx.SubscriptionUpdater.promises.transferSubscriptionOwnership(
        ctx.subscription,
        ctx.otherUserId,
        false
      )
      const query = {
        _id: new ObjectId(ctx.subscription._id),
      }
      const update = {
        $set: {
          admin_id: new ObjectId(ctx.otherUserId),
          manager_ids: [new ObjectId(ctx.otherUserId)],
          previousPaymentProvider: ctx.subscription.paymentProvider,
        },
      }
      ctx.SubscriptionModel.updateOne.should.have.been.calledOnce
      ctx.SubscriptionModel.updateOne.should.have.been.calledWith(query, update)
    })

    it("should fire setUserProperties for both old and new admin's group_role on group subscriptions", async function (ctx) {
      ctx.subscription.groupPlan = true
      ctx.SubscriptionLocator.promises.getManagedGroupSubscriptions
        .withArgs(ctx.otherUserId)
        .resolves([{ admin_id: { _id: ctx.otherUserId } }])
      ctx.SubscriptionLocator.promises.getManagedGroupSubscriptions
        .withArgs(ctx.adminUser._id)
        .resolves([{ admin_id: { _id: ctx.otherUserId } }])

      await ctx.SubscriptionUpdater.promises.transferSubscriptionOwnership(
        ctx.subscription,
        ctx.otherUserId,
        false
      )

      expect(ctx.Modules.promises.hooks.fire).to.have.been.calledWith(
        'setUserProperties',
        ctx.adminUser._id,
        { group_role: 'manager' }
      )
      expect(ctx.Modules.promises.hooks.fire).to.have.been.calledWith(
        'setUserProperties',
        ctx.otherUserId,
        { group_role: 'admin' }
      )
    })

    it('should not fire setUserProperties for group_role on non-group subscriptions', async function (ctx) {
      await ctx.SubscriptionUpdater.promises.transferSubscriptionOwnership(
        ctx.subscription,
        ctx.otherUserId,
        false
      )
      expect(ctx.Modules.promises.hooks.fire).to.not.have.been.calledWith(
        'setUserProperties',
        sinon.match.any,
        sinon.match.has('group_role')
      )
    })

    it('should clear previousPaymentProvider when clearPreviousPaymentProvider is true', async function (ctx) {
      ctx.subscription.paymentProvider = {
        id: 'stripe-123',
        name: 'stripe-us',
      }
      await ctx.SubscriptionUpdater.promises.transferSubscriptionOwnership(
        ctx.subscription,
        ctx.otherUserId,
        true
      )
      const query = {
        _id: new ObjectId(ctx.subscription._id),
      }
      const update = {
        $set: {
          admin_id: new ObjectId(ctx.otherUserId),
          manager_ids: [new ObjectId(ctx.otherUserId)],
        },
        $unset: { previousPaymentProvider: 1 },
      }
      ctx.SubscriptionModel.updateOne.should.have.been.calledOnce
      ctx.SubscriptionModel.updateOne.should.have.been.calledWith(query, update)
    })
  })

  describe('syncSubscription', function () {
    beforeEach(function (ctx) {
      ctx.SubscriptionLocator.promises.getUsersSubscription.resolves(
        ctx.subscription
      )
    })

    it('should update the subscription if the user already is admin of one', async function (ctx) {
      await ctx.SubscriptionUpdater.promises.syncSubscription(
        ctx.recurlySubscription,
        ctx.adminUser._id
      )
      ctx.SubscriptionLocator.promises.getUsersSubscription
        .calledWith(ctx.adminUser._id)
        .should.equal(true)
    })

    it('should not call updateFeatures with group subscription if recurly subscription is not expired', async function (ctx) {
      await ctx.SubscriptionUpdater.promises.syncSubscription(
        ctx.recurlySubscription,
        ctx.adminUser._id
      )
      ctx.SubscriptionLocator.promises.getUsersSubscription
        .calledWith(ctx.adminUser._id)
        .should.equal(true)
      ctx.UserFeaturesUpdater.promises.updateFeatures.called.should.equal(false)
    })
  })

  describe('updateSubscriptionFromRecurly', function () {
    afterEach(function (ctx) {
      ctx.subscription.member_ids = []
      delete ctx.subscription.paymentProvider
    })

    it('should update the subscription with token etc when not expired', async function (ctx) {
      await ctx.SubscriptionUpdater.promises.updateSubscriptionFromRecurly(
        ctx.recurlySubscription,
        ctx.subscription,
        {}
      )
      ctx.subscription.recurlySubscription_id.should.equal(
        ctx.recurlySubscription.uuid
      )
      ctx.subscription.planCode.should.equal(
        ctx.recurlySubscription.plan.plan_code
      )
      ctx.subscription.save.called.should.equal(true)
      expect(
        ctx.FeaturesUpdater.promises.scheduleRefreshFeaturesForSubscription
      ).to.have.been.calledWith(ctx.subscription)
    })

    it('should send a recurly account mapping event', async function (ctx) {
      const createdAt = new Date().toISOString()
      ctx.AccountMappingHelper.generateSubscriptionToRecurlyMapping.returns({
        source: 'recurly',
        sourceEntity: 'subscription',
        sourceEntityId: ctx.recurlySubscription.uuid,
        target: 'v2',
        targetEntity: 'subscription',
        targetEntityId: ctx.subscription._id,
        createdAt,
      })
      await ctx.SubscriptionUpdater.promises.updateSubscriptionFromRecurly(
        ctx.recurlySubscription,
        ctx.subscription,
        {}
      )
      expect(
        ctx.AccountMappingHelper.generateSubscriptionToRecurlyMapping
      ).to.have.been.calledWith(
        ctx.subscription._id,
        ctx.recurlySubscription.uuid
      )
      expect(
        ctx.AnalyticsManager.registerAccountMapping
      ).to.have.been.calledWith({
        source: 'recurly',
        sourceEntity: 'subscription',
        sourceEntityId: ctx.recurlySubscription.uuid,
        target: 'v2',
        targetEntity: 'subscription',
        targetEntityId: ctx.subscription._id,
        createdAt,
      })
    })

    it('should not update subscription when paymentProvider service contains stripe', async function (ctx) {
      ctx.subscription.paymentProvider = {
        service: 'stripe-uk',
      }
      await ctx.SubscriptionUpdater.promises.updateSubscriptionFromRecurly(
        ctx.recurlySubscription,
        ctx.subscription,
        {}
      )
      ctx.subscription.save.called.should.equal(false)
      expect(
        ctx.FeaturesUpdater.promises.scheduleRefreshFeaturesForSubscription
      ).to.not.have.been.called
    })

    it('should remove the subscription when expired', async function (ctx) {
      ctx.recurlySubscription.state = 'expired'
      await ctx.SubscriptionUpdater.promises.updateSubscriptionFromRecurly(
        ctx.recurlySubscription,
        ctx.subscription,
        {}
      )
      ctx.SubscriptionModel.deleteOne.should.have.been.calledWith({
        _id: ctx.subscription._id,
      })
    })

    it('should suspend the subscription via the lifecycle manager when expired if it has Managed Users enabled', async function (ctx) {
      ctx.Features.hasFeature.withArgs('saas').returns(true)
      ctx.subscription.managedUsersEnabled = true

      ctx.recurlySubscription.state = 'expired'
      await ctx.SubscriptionUpdater.promises.updateSubscriptionFromRecurly(
        ctx.recurlySubscription,
        ctx.subscription,
        {}
      )
      ctx.SubscriptionLifecycleManager.toLapsed.should.have.been.calledWith(
        ctx.subscription,
        { save: true }
      )
      ctx.SubscriptionModel.deleteOne.should.not.have.been.called
    })

    it('should not remove the subscription when expired if it has Group SSO enabled', async function (ctx) {
      ctx.Features.hasFeature.withArgs('saas').returns(true)
      ctx.subscription.ssoConfig = new ObjectId('abc123abc123abc123abc123')

      ctx.recurlySubscription.state = 'expired'
      await ctx.SubscriptionUpdater.promises.updateSubscriptionFromRecurly(
        ctx.recurlySubscription,
        ctx.subscription,
        {}
      )
      ctx.SubscriptionModel.deleteOne.should.not.have.been.called
    })

    it('should update all the users features', async function (ctx) {
      ctx.subscription.member_ids = ctx.allUserIds
      await ctx.SubscriptionUpdater.promises.updateSubscriptionFromRecurly(
        ctx.recurlySubscription,
        ctx.subscription,
        {}
      )
      expect(
        ctx.FeaturesUpdater.promises.scheduleRefreshFeaturesForSubscription
      ).to.have.been.calledWith(ctx.subscription)
    })

    it('should set group to true and save how many members can be added to group', async function (ctx) {
      ctx.recurlyPlan.groupPlan = true
      ctx.recurlyPlan.membersLimit = 5
      await ctx.SubscriptionUpdater.promises.updateSubscriptionFromRecurly(
        ctx.recurlySubscription,
        ctx.subscription,
        {}
      )
      ctx.subscription.membersLimit.should.equal(5)
      ctx.subscription.groupPlan.should.equal(true)
      ctx.subscription.member_ids.should.deep.equal([ctx.subscription.admin_id])
    })

    it('should delete and replace subscription when downgrading from group to individual plan', async function (ctx) {
      ctx.recurlyPlan.groupPlan = false
      await ctx.SubscriptionUpdater.promises.updateSubscriptionFromRecurly(
        ctx.recurlySubscription,
        ctx.groupSubscription,
        {}
      )
    })

    it('should not set group to true or set groupPlan', async function (ctx) {
      await ctx.SubscriptionUpdater.promises.updateSubscriptionFromRecurly(
        ctx.recurlySubscription,
        ctx.subscription,
        {}
      )
      assert.notEqual(ctx.subscription.membersLimit, 5)
      assert.notEqual(ctx.subscription.groupPlan, true)
    })

    describe('workspace deletion', function () {
      beforeEach(function (ctx) {
        ctx.Settings.features = { professional: { compileTimeout: 60 } }
        ctx.Settings.plans.push({
          planCode: 'group_professional',
          groupPlan: true,
          features: { compileTimeout: 60 },
        })
        ctx.subscription.groupPlan = true
        ctx.subscription.planCode = 'group_professional'
        ctx.recurlyPlan.groupPlan = true
      })

      it('deletes the workspace when downgrading from a professional group plan', async function (ctx) {
        await ctx.SubscriptionUpdater.promises.updateSubscriptionFromRecurly(
          ctx.recurlySubscription,
          ctx.subscription,
          {}
        )
        expect(ctx.Modules.promises.hooks.fire).to.have.been.calledWith(
          'deleteWorkspaces',
          ctx.subscription._id
        )
      })

      it('does not delete when staying on a professional group plan', async function (ctx) {
        ctx.recurlySubscription.plan.plan_code = 'group_professional'
        await ctx.SubscriptionUpdater.promises.updateSubscriptionFromRecurly(
          ctx.recurlySubscription,
          ctx.subscription,
          {}
        )
        expect(ctx.Modules.promises.hooks.fire).to.not.have.been.calledWith(
          'deleteWorkspaces'
        )
      })

      it('does not delete when not previously on a professional group plan', async function (ctx) {
        ctx.subscription.planCode = 'group_subscription'
        await ctx.SubscriptionUpdater.promises.updateSubscriptionFromRecurly(
          ctx.recurlySubscription,
          ctx.subscription,
          {}
        )
        expect(ctx.Modules.promises.hooks.fire).to.not.have.been.calledWith(
          'deleteWorkspaces'
        )
      })
    })

    describe('when the plan allows adding more seats', function () {
      beforeEach(function (ctx) {
        ctx.membersLimitAddOn = 'add_on1'
        ctx.recurlyPlan.groupPlan = true
        ctx.recurlyPlan.membersLimit = 5
        ctx.recurlyPlan.membersLimitAddOn = ctx.membersLimitAddOn
      })

      function expectMembersLimit(limit) {
        it('should set the membersLimit accordingly', async function (ctx) {
          await ctx.SubscriptionUpdater.promises.updateSubscriptionFromRecurly(
            ctx.recurlySubscription,
            ctx.subscription,
            {}
          )
          expect(ctx.subscription.membersLimit).to.equal(limit)
        })
      }

      describe('when the recurlySubscription does not have add ons', function () {
        beforeEach(function (ctx) {
          delete ctx.recurlySubscription.subscription_add_ons
        })
        expectMembersLimit(5)
      })

      describe('when the recurlySubscription has non-matching add ons', function () {
        beforeEach(function (ctx) {
          ctx.recurlySubscription.subscription_add_ons = [
            { add_on_code: 'add_on_99', quantity: 3 },
          ]
        })
        expectMembersLimit(5)
      })

      describe('when the recurlySubscription has a matching add on', function () {
        beforeEach(function (ctx) {
          ctx.recurlySubscription.subscription_add_ons = [
            { add_on_code: ctx.membersLimitAddOn, quantity: 10 },
          ]
        })
        expectMembersLimit(15)
      })

      // NOTE: This is unexpected, but we are going to support it anyways.
      describe('when the recurlySubscription has multiple matching add ons', function () {
        beforeEach(function (ctx) {
          ctx.recurlySubscription.subscription_add_ons = [
            { add_on_code: ctx.membersLimitAddOn, quantity: 10 },
            { add_on_code: ctx.membersLimitAddOn, quantity: 3 },
          ]
        })
        expectMembersLimit(18)
      })
    })
  })

  describe('handleExpiredSubscription', function () {
    it("should set the admin's previous_plan_type in customer.io to the expired plan when the subscription is deleted", async function (ctx) {
      await ctx.SubscriptionUpdater.promises.handleExpiredSubscription(
        ctx.subscription,
        {}
      )
      expect(ctx.Modules.promises.hooks.fire).to.have.been.calledWith(
        'setUserProperties',
        ctx.subscription.admin_id,
        { previous_plan_type: 'student' }
      )
    })

    it('should not set previous_plan_type when the subscription is not deleted (managed users)', async function (ctx) {
      ctx.Features.hasFeature.withArgs('saas').returns(true)
      ctx.subscription.managedUsersEnabled = true
      await ctx.SubscriptionUpdater.promises.handleExpiredSubscription(
        ctx.subscription,
        {}
      )
      expect(ctx.Modules.promises.hooks.fire).to.not.have.been.calledWith(
        'setUserProperties',
        ctx.subscription.admin_id,
        { previous_plan_type: 'student' }
      )
    })

    it('should not transition managed users subscriptions to lapsed when disabled', async function (ctx) {
      ctx.Settings.enableManagedGroupSubscriptionLapsing = false
      ctx.Features.hasFeature.withArgs('saas').returns(true)
      ctx.subscription.managedUsersEnabled = true
      await ctx.SubscriptionUpdater.promises.handleExpiredSubscription(
        ctx.subscription,
        {}
      )
      expect(ctx.SubscriptionLifecycleManager.toLapsed).to.not.have.been.called
    })

    it('should not set previous_plan_type when the subscription is not deleted (group SSO)', async function (ctx) {
      ctx.Features.hasFeature.withArgs('saas').returns(true)
      ctx.subscription.ssoConfig = new ObjectId('abc123abc123abc123abc123')
      await ctx.SubscriptionUpdater.promises.handleExpiredSubscription(
        ctx.subscription,
        {}
      )
      expect(ctx.Modules.promises.hooks.fire).to.not.have.been.calledWith(
        'setUserProperties',
        ctx.subscription.admin_id,
        { previous_plan_type: 'student' }
      )
    })
  })

  describe('updateGroupName', function () {
    it('sets the name and writes an audit log entry in the same transaction', async function (ctx) {
      await ctx.SubscriptionUpdater.promises.updateGroupName(
        ctx.groupSubscription._id,
        'Physics Department',
        { initiatorId: ctx.adminUser._id, ipAddress: '127.0.0.1' }
      )
      sinon.assert.calledWith(
        ctx.SubscriptionModel.updateOne,
        { _id: ctx.groupSubscription._id },
        { $set: { teamName: 'Physics Department' } }
      )
      const { session } = ctx.SubscriptionModel.updateOne.lastCall.args[2]
      expect(session).to.exist
      sinon.assert.calledWith(
        ctx.Modules.promises.hooks.fire,
        'addGroupAuditLogEntry',
        {
          initiatorId: ctx.adminUser._id,
          ipAddress: '127.0.0.1',
          groupId: ctx.groupSubscription._id,
          operation: 'group-name-updated',
          info: { name: 'Physics Department' },
        },
        session
      )
    })

    it('unsets the name when it is empty', async function (ctx) {
      await ctx.SubscriptionUpdater.promises.updateGroupName(
        ctx.groupSubscription._id,
        '',
        { initiatorId: ctx.adminUser._id, ipAddress: '127.0.0.1' }
      )
      sinon.assert.calledWith(
        ctx.SubscriptionModel.updateOne,
        { _id: ctx.groupSubscription._id },
        { $unset: { teamName: 1 } }
      )
    })
  })

  describe('addUserToGroup', function () {
    it('should add the user ids to the group as a set', async function (ctx) {
      ctx.SubscriptionModel.findOne = sinon
        .stub()
        .resolves(ctx.groupSubscription)

      await ctx.SubscriptionUpdater.promises.addUserToGroup(
        ctx.groupSubscription._id,
        ctx.otherUserId
      )
      const searchOps = { _id: ctx.groupSubscription._id }
      const insertOperation = {
        $addToSet: { member_ids: ctx.otherUserId },
      }
      ctx.SubscriptionModel.updateOne
        .calledWith(searchOps, insertOperation)
        .should.equal(true)
      expect(ctx.SubscriptionModel.updateOne.lastCall.args[2].session).to.exist
      sinon.assert.calledWith(
        ctx.AnalyticsManager.recordEventForUserInBackground,
        ctx.otherUserId,
        'group-subscription-joined',
        {
          groupId: ctx.groupSubscription._id,
          subscriptionId: ctx.groupSubscription.recurlySubscription_id,
        }
      )
    })

    it('should update the users features', async function (ctx) {
      await ctx.SubscriptionUpdater.promises.addUserToGroup(
        ctx.subscription._id,
        ctx.otherUserId
      )
      ctx.FeaturesUpdater.promises.refreshFeatures
        .calledWith(ctx.otherUserId)
        .should.equal(true)
    })

    it('should set the group plan code user property to the best plan with 1 group subscription', async function (ctx) {
      ctx.SubscriptionLocator.promises.getMemberSubscriptions
        .withArgs(ctx.otherUserId)
        .resolves([ctx.groupSubscription])
      await ctx.SubscriptionUpdater.promises.addUserToGroup(
        ctx.groupSubscription._id,
        ctx.otherUserId
      )
      sinon.assert.calledWith(
        ctx.AnalyticsManager.setUserPropertyForUserInBackground,
        ctx.otherUserId,
        'group-subscription-plan-code',
        'group_subscription'
      )
    })

    it('should set the group plan code user property to the best plan with 2 group subscriptions', async function (ctx) {
      ctx.SubscriptionLocator.promises.getMemberSubscriptions
        .withArgs(ctx.otherUserId)
        .resolves([ctx.groupSubscription, ctx.betterGroupSubscription])
      await ctx.SubscriptionUpdater.promises.addUserToGroup(
        ctx.betterGroupSubscription._id,
        ctx.otherUserId
      )
      sinon.assert.calledWith(
        ctx.AnalyticsManager.setUserPropertyForUserInBackground,
        ctx.otherUserId,
        'group-subscription-plan-code',
        'better_group_subscription'
      )
    })

    it('should set the group plan code user property to the best plan with 2 group subscriptions in reverse order', async function (ctx) {
      ctx.SubscriptionLocator.promises.getMemberSubscriptions
        .withArgs(ctx.otherUserId)
        .resolves([ctx.betterGroupSubscription, ctx.groupSubscription])
      await ctx.SubscriptionUpdater.promises.addUserToGroup(
        ctx.betterGroupSubscription._id,
        ctx.otherUserId
      )
      sinon.assert.calledWith(
        ctx.AnalyticsManager.setUserPropertyForUserInBackground,
        ctx.otherUserId,
        'group-subscription-plan-code',
        'better_group_subscription'
      )
    })

    it('should add an entry to the user audit log when joining a group', async function (ctx) {
      await ctx.SubscriptionUpdater.promises.addUserToGroup(
        ctx.subscription._id,
        ctx.otherUserId
      )
      sinon.assert.calledWith(
        ctx.UserAuditLogHandler.promises.addEntry,
        ctx.otherUserId,
        'join-group-subscription',
        undefined,
        undefined,
        {
          subscriptionId: ctx.subscription._id,
        }
      )
    })

    it('should add an entry to the group audit log when joining a group', async function (ctx) {
      await ctx.SubscriptionUpdater.promises.addUserToGroup(
        ctx.subscription._id,
        ctx.otherUserId,
        { ipAddress: '0:0:0:0', initiatorId: 'user123' }
      )

      expect(ctx.Modules.promises.hooks.fire).to.have.been.calledWith(
        'addGroupAuditLogEntry',
        {
          groupId: ctx.subscription._id,
          initiatorId: 'user123',
          ipAddress: '0:0:0:0',
          operation: 'join-group',
        }
      )
    })
  })

  describe('removeUserFromGroup', function () {
    beforeEach(function (ctx) {
      ctx.fakeSubscriptions = [
        {
          _id: 'fake-id-1',
        },
        {
          _id: 'fake-id-2',
        },
      ]
      ctx.SubscriptionModel.findOne.resolves(ctx.groupSubscription)
      ctx.SubscriptionModel.findById = sinon
        .stub()
        .resolves(ctx.groupSubscription)
      ctx.SubscriptionLocator.promises.getMemberSubscriptions.resolves(
        ctx.fakeSubscriptions
      )
    })

    it('should pull the users id from the group', async function (ctx) {
      await ctx.SubscriptionUpdater.promises.removeUserFromGroup(
        ctx.subscription._id,
        ctx.otherUserId
      )
      const removeOperation = { $pull: { member_ids: ctx.otherUserId } }
      ctx.SubscriptionModel.updateOne
        .calledWith({ _id: ctx.subscription._id }, removeOperation)
        .should.equal(true)
    })

    it('should remove user enrollment if the group is managed', async function (ctx) {
      ctx.SubscriptionModel.findById.resolves({
        ...ctx.groupSubscription,
        managedUsersEnabled: true,
      })
      await ctx.SubscriptionUpdater.promises.removeUserFromGroup(
        ctx.groupSubscription._id,
        ctx.otherUserId
      )
      ctx.UserUpdater.promises.updateUser
        .calledWith(
          { _id: ctx.otherUserId },
          {
            $unset: {
              'enrollment.managedBy': 1,
              'enrollment.enrolledAt': 1,
            },
          }
        )
        .should.equal(true)
    })

    it('should send a group-subscription-left event', async function (ctx) {
      await ctx.SubscriptionUpdater.promises.removeUserFromGroup(
        ctx.groupSubscription._id,
        ctx.otherUserId
      )
      sinon.assert.calledWith(
        ctx.AnalyticsManager.recordEventForUserInBackground,
        ctx.otherUserId,
        'group-subscription-left',
        {
          groupId: ctx.groupSubscription._id,
          subscriptionId: ctx.groupSubscription.recurlySubscription_id,
        }
      )
    })

    it('should set the group plan code user property when removing user from group', async function (ctx) {
      await ctx.SubscriptionUpdater.promises.removeUserFromGroup(
        ctx.subscription._id,
        ctx.otherUserId
      )
      sinon.assert.calledWith(
        ctx.AnalyticsManager.setUserPropertyForUserInBackground,
        ctx.otherUserId,
        'group-subscription-plan-code',
        null
      )
    })

    it('should update the users features', async function (ctx) {
      await ctx.SubscriptionUpdater.promises.removeUserFromGroup(
        ctx.subscription._id,
        ctx.otherUserId
      )
      ctx.FeaturesUpdater.promises.refreshFeatures
        .calledWith(ctx.otherUserId)
        .should.equal(true)
    })

    it('should add an audit log when a user leaves a group', async function (ctx) {
      await ctx.SubscriptionUpdater.promises.removeUserFromGroup(
        ctx.subscription._id,
        ctx.otherUserId
      )
      sinon.assert.calledWith(
        ctx.UserAuditLogHandler.promises.addEntry,
        ctx.otherUserId,
        'leave-group-subscription',
        undefined,
        undefined,
        {
          subscriptionId: ctx.subscription._id,
        }
      )
    })

    it('should let the workspace transfer the projects on behalf of the initiator', async function (ctx) {
      await ctx.SubscriptionUpdater.promises.removeUserFromGroup(
        ctx.subscription._id,
        ctx.otherUserId,
        { initiatorId: 'admin-user', ipAddress: '1.2.3.4' }
      )
      sinon.assert.calledWith(
        ctx.Modules.promises.hooks.fire,
        'handleWorkspaceMemberRemoved',
        ctx.subscription._id,
        ctx.otherUserId,
        { auditInfo: { initiatorId: 'admin-user', ipAddress: '1.2.3.4' } }
      )
    })
  })

  describe('removeUserFromAllGroups', function () {
    beforeEach(function (ctx) {
      ctx.SubscriptionLocator.promises.getMemberSubscriptions.resolves([
        {
          _id: 'fake-id-1',
        },
        {
          _id: 'fake-id-2',
        },
      ])
    })

    it('should let each workspace transfer the projects the user owns', async function (ctx) {
      await ctx.SubscriptionUpdater.promises.removeUserFromAllGroups(
        ctx.otherUserId
      )
      for (const subscriptionId of ['fake-id-1', 'fake-id-2']) {
        sinon.assert.calledWith(
          ctx.Modules.promises.hooks.fire,
          'handleWorkspaceMemberRemoved',
          subscriptionId,
          ctx.otherUserId,
          { skipProjectTransfer: false }
        )
      }
    })

    it('should tell the workspaces to skip the project transfer when asked to', async function (ctx) {
      await ctx.SubscriptionUpdater.promises.removeUserFromAllGroups(
        ctx.otherUserId,
        { skipWorkspaceProjectTransfer: true }
      )
      for (const subscriptionId of ['fake-id-1', 'fake-id-2']) {
        sinon.assert.calledWith(
          ctx.Modules.promises.hooks.fire,
          'handleWorkspaceMemberRemoved',
          subscriptionId,
          ctx.otherUserId,
          { skipProjectTransfer: true }
        )
      }
    })

    it('should set the group plan code user property when removing user from all groups', async function (ctx) {
      await ctx.SubscriptionUpdater.promises.removeUserFromAllGroups(
        ctx.otherUserId
      )
      sinon.assert.calledWith(
        ctx.AnalyticsManager.setUserPropertyForUserInBackground,
        ctx.otherUserId,
        'group-subscription-plan-code',
        null
      )
    })

    it('should pull the users id from all groups', async function (ctx) {
      await ctx.SubscriptionUpdater.promises.removeUserFromAllGroups(
        ctx.otherUserId
      )
      const filter = { _id: ['fake-id-1', 'fake-id-2'] }
      const removeOperation = { $pull: { member_ids: ctx.otherUserId } }
      sinon.assert.calledWith(
        ctx.SubscriptionModel.updateMany,
        filter,
        removeOperation
      )
    })

    it('should send a group-subscription-left event for each group', async function (ctx) {
      ctx.fakeSub1 = {
        _id: 'fake-id-1',
        groupPlan: true,
        recurlySubscription_id: 'fake-sub-1',
      }
      ctx.fakeSub2 = {
        _id: 'fake-id-2',
        groupPlan: true,
        recurlySubscription_id: 'fake-sub-2',
      }
      ctx.SubscriptionModel.findOne
        .withArgs(
          { _id: 'fake-id-1' },
          { recurlySubscription_id: 1, groupPlan: 1 }
        )
        .resolves(ctx.fakeSub1)
        .withArgs(
          { _id: 'fake-id-2' },
          { recurlySubscription_id: 1, groupPlan: 1 }
        )
        .resolves(ctx.fakeSub2)

      await ctx.SubscriptionUpdater.promises.removeUserFromAllGroups(
        ctx.otherUserId
      )
      sinon.assert.calledWith(
        ctx.AnalyticsManager.recordEventForUserInBackground,
        ctx.otherUserId,
        'group-subscription-left',
        {
          groupId: 'fake-id-1',
          subscriptionId: 'fake-sub-1',
        }
      )
      sinon.assert.calledWith(
        ctx.AnalyticsManager.recordEventForUserInBackground,
        ctx.otherUserId,
        'group-subscription-left',
        {
          groupId: 'fake-id-2',
          subscriptionId: 'fake-sub-2',
        }
      )
    })

    it('should add an audit log entry for each group the user leaves', async function (ctx) {
      await ctx.SubscriptionUpdater.promises.removeUserFromAllGroups(
        ctx.otherUserId
      )
      sinon.assert.calledWith(
        ctx.UserAuditLogHandler.promises.addEntry,
        ctx.otherUserId,
        'leave-group-subscription',
        undefined,
        undefined,
        {
          subscriptionId: 'fake-id-1',
        }
      )
      sinon.assert.calledWith(
        ctx.UserAuditLogHandler.promises.addEntry,
        ctx.otherUserId,
        'leave-group-subscription',
        undefined,
        undefined,
        {
          subscriptionId: 'fake-id-2',
        }
      )
    })
  })

  describe('deleteSubscription', function () {
    beforeEach(function (ctx) {
      ctx.subscription = {
        _id: new ObjectId().toString(),
        mock: 'subscription',
        admin_id: new ObjectId(),
        member_ids: [new ObjectId(), new ObjectId(), new ObjectId()],
        groupPlan: true,
        groupPolicy: new ObjectId(),
      }
    })

    it('only schedules existing users, including surviving members', async function (ctx) {
      const memberId = ctx.subscription.member_ids[1]
      ctx.UserGetter.promises.getUsers.resolves([{ _id: memberId }])

      await ctx.SubscriptionUpdater.promises.deleteSubscription(
        ctx.subscription,
        {}
      )

      sinon.assert.calledOnceWithExactly(
        ctx.UserGetter.promises.getUsers,
        [ctx.subscription.admin_id, ...ctx.subscription.member_ids],
        { _id: 1 }
      )
      sinon.assert.calledOnceWithExactly(
        ctx.FeaturesUpdater.promises.scheduleRefreshFeatures,
        memberId,
        'subscription-updater'
      )
      sinon.assert.callOrder(
        ctx.UserGetter.promises.getUsers,
        ctx.SubscriptionModel.deleteOne,
        ctx.FeaturesUpdater.promises.scheduleRefreshFeatures
      )
    })

    it('deduplicates user IDs with the same ObjectId value', async function (ctx) {
      const memberIds = [...ctx.subscription.member_ids]
      ctx.subscription.member_ids.push(
        new ObjectId(ctx.subscription.admin_id.toString())
      )

      await ctx.SubscriptionUpdater.promises.deleteSubscription(
        ctx.subscription,
        {}
      )

      sinon.assert.calledOnceWithExactly(
        ctx.UserGetter.promises.getUsers,
        [ctx.subscription.admin_id, ...memberIds],
        { _id: 1 }
      )
    })

    it('schedules no refreshes when all subscription users are deleted', async function (ctx) {
      ctx.UserGetter.promises.getUsers.resolves([])

      await ctx.SubscriptionUpdater.promises.deleteSubscription(
        ctx.subscription,
        {}
      )

      sinon.assert.notCalled(
        ctx.FeaturesUpdater.promises.scheduleRefreshFeatures
      )
      sinon.assert.calledOnce(ctx.SubscriptionModel.deleteOne)
    })

    it('does not remove the subscription if the user lookup fails', async function (ctx) {
      ctx.UserGetter.promises.getUsers.rejects(new Error('user lookup failed'))

      await expect(
        ctx.SubscriptionUpdater.promises.deleteSubscription(
          ctx.subscription,
          {}
        )
      ).to.be.rejectedWith('user lookup failed')

      sinon.assert.notCalled(ctx.SubscriptionModel.deleteOne)
    })

    describe('common behaviour', function () {
      beforeEach(async function (ctx) {
        await ctx.SubscriptionUpdater.promises.deleteSubscription(
          ctx.subscription,
          {}
        )
      })

      it('should remove the subscription', function (ctx) {
        ctx.SubscriptionModel.deleteOne
          .calledWith({ _id: ctx.subscription._id })
          .should.equal(true)
      })

      it('should schedule a refresh of features for the subscription', function (ctx) {
        const schedule = ctx.FeaturesUpdater.promises.scheduleRefreshFeatures
        sinon.assert.callCount(schedule, 4)
        for (const userId of [
          ctx.subscription.admin_id,
          ...ctx.subscription.member_ids,
        ]) {
          sinon.assert.calledWith(schedule, userId, 'subscription-updater')
        }
      })

      it('should drop any shared workspace attached to the subscription before deleting the subscription', function (ctx) {
        expect(ctx.Modules.promises.hooks.fire).to.have.been.calledWith(
          'deleteWorkspaces',
          ctx.subscription._id,
          { auditInfo: { initiatorId: undefined, ipAddress: undefined } }
        )
        expect(
          ctx.Modules.promises.hooks.fire.calledBefore(
            ctx.SubscriptionModel.deleteOne
          )
        ).to.be.true
      })
    })

    describe('when the subscription already has a group policy', function () {
      beforeEach(async function (ctx) {
        await ctx.SubscriptionUpdater.promises.deleteSubscription(
          ctx.subscription,
          {}
        )
      })

      it('should flip userCannotUseSharedWorkspace on the existing policy', function (ctx) {
        expect(ctx.GroupPolicyModel.updateOne).to.have.been.calledWith(
          { _id: ctx.subscription.groupPolicy },
          { $set: { userCannotUseSharedWorkspace: true } }
        )
      })

      it('should not create a new group policy', function (ctx) {
        expect(ctx.GroupPolicyModel.create).to.not.have.been.called
      })
    })

    describe('when a group subscription has no group policy yet', function () {
      beforeEach(async function (ctx) {
        delete ctx.subscription.groupPolicy
        await ctx.SubscriptionUpdater.promises.deleteSubscription(
          ctx.subscription,
          {}
        )
      })

      it('should create a group policy with the shared workspace disabled', function (ctx) {
        expect(ctx.GroupPolicyModel.create).to.have.been.calledWith({
          userCannotUseSharedWorkspace: true,
        })
      })

      it('should attach the new group policy to the subscription snapshot so restore preserves it', function (ctx) {
        expect(ctx.subscription.groupPolicy).to.equal(ctx.newGroupPolicyId)
        expect(
          ctx.DeletedSubscription.findOneAndUpdate
        ).to.have.been.calledWith(
          { 'subscription._id': ctx.subscription._id },
          sinon.match({
            subscription: sinon.match({ groupPolicy: ctx.newGroupPolicyId }),
          })
        )
      })
    })

    describe('when a non-group subscription has no group policy', function () {
      beforeEach(async function (ctx) {
        delete ctx.subscription.groupPolicy
        ctx.subscription.groupPlan = false
        await ctx.SubscriptionUpdater.promises.deleteSubscription(
          ctx.subscription,
          {}
        )
      })

      it('should not create a group policy', function (ctx) {
        expect(ctx.GroupPolicyModel.create).to.not.have.been.called
      })

      it('should not update any group policy', function (ctx) {
        expect(ctx.GroupPolicyModel.updateOne).to.not.have.been.called
      })
    })
  })
})
