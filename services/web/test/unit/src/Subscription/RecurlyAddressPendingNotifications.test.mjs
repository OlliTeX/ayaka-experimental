import { beforeEach, describe, expect, it, vi } from 'vitest'

const MODULE_PATH =
  '../../../../app/src/Features/Subscription/RecurlyAddressPendingNotifications.mjs'
const TEMPLATE_KEY = 'notification_billing_address_pending_recurly'

describe('RecurlyAddressPendingNotifications', function () {
  beforeEach(async function (ctx) {
    ctx.notice = { create: vi.fn(), read: vi.fn() }
    vi.doMock(
      '../../../../app/src/Features/Notifications/NotificationsBuilder.mjs',
      () => ({
        default: {
          promises: {
            billingAddressPendingRecurly: vi.fn((userId, subscriptionId) => ({
              ...ctx.notice,
              key: `${TEMPLATE_KEY}-${subscriptionId}`,
            })),
          },
        },
      })
    )
    ctx.NotificationsHandler = {
      promises: {
        getUserNotifications: vi.fn().mockResolvedValue([]),
        markAsReadWithKey: vi.fn(),
      },
    }
    vi.doMock(
      '../../../../app/src/Features/Notifications/NotificationsHandler.mjs',
      () => ({ default: ctx.NotificationsHandler })
    )
    ctx.periodEnd = new Date('2026-12-01T12:00:00Z')
    ctx.subscription = {
      id: 'recurly-sub-1',
      state: 'active',
      collectionMethod: 'automatic',
      periodStart: new Date('2026-11-01T12:00:00Z'),
      periodEnd: ctx.periodEnd,
    }
    ctx.address = { country: 'US', postalCode: '', street1: '1 Main St' }
    ctx.complete = {
      country: 'US',
      street1: '1 Main St',
      city: 'Boston',
      region: 'MA',
      postalCode: '02139',
    }
    ctx.RecurlyClient = {
      promises: {
        getSubscriptionForUser: vi.fn(async () => ctx.subscription),
        getBillingAddress: vi.fn(async () => ctx.address),
        updateBillingAddress: vi.fn(async (userId, address) => address),
      },
    }
    vi.doMock(
      '../../../../app/src/Features/Subscription/RecurlyClient.mjs',
      () => ({ default: ctx.RecurlyClient })
    )
    ctx.mongoSubscription = { recurlySubscription_id: 'recurly-sub-1' }
    ctx.SubscriptionLocator = {
      promises: {
        getUsersSubscription: vi.fn(async () => ctx.mongoSubscription),
      },
    }
    vi.doMock(
      '../../../../app/src/Features/Subscription/SubscriptionLocator.mjs',
      () => ({ default: ctx.SubscriptionLocator })
    )
    vi.doMock('@overleaf/logger', () => ({
      default: { warn: vi.fn(), debug: vi.fn() },
    }))
    ctx.module = await import(MODULE_PATH)
    ctx.Notifications = ctx.module.default
  })

  describe('normalizePostalCode', function () {
    it('accepts US ZIP and ZIP+4 codes', function (ctx) {
      expect(ctx.module.normalizePostalCode('US', ' 02139 ')).toBe('02139')
      expect(ctx.module.normalizePostalCode('US', '02139-4307')).toBe(
        '02139-4307'
      )
      expect(ctx.module.normalizePostalCode('US', '021394307')).toBe(
        '02139-4307'
      )
      expect(ctx.module.normalizePostalCode('US', '0213')).toBeNull()
      expect(ctx.module.normalizePostalCode('US', 'K1A 0B1')).toBeNull()
    })

    it('accepts Canadian postal codes and formats them', function (ctx) {
      expect(ctx.module.normalizePostalCode('CA', 'k1a0b1')).toBe('K1A 0B1')
      expect(ctx.module.normalizePostalCode('CA', 'K1A 0B1')).toBe('K1A 0B1')
      expect(ctx.module.normalizePostalCode('CA', 'D1A 0B1')).toBeNull()
      expect(ctx.module.normalizePostalCode('CA', '12345')).toBeNull()
    })

    it('rejects other countries', function (ctx) {
      expect(ctx.module.normalizePostalCode('GB', 'SW1A 1AA')).toBeNull()
    })
  })

  describe('needsNotice', function () {
    it('applies to active automatic US/CA subscriptions without a postal code', function (ctx) {
      expect(ctx.module.needsNotice(ctx.subscription, ctx.address)).toBe(true)
      expect(
        ctx.module.needsNotice(ctx.subscription, {
          country: 'ca',
          postalCode: ' ',
        })
      ).toBe(true)
    })

    it('does not apply once the address is complete', function (ctx) {
      expect(ctx.module.needsNotice(ctx.subscription, ctx.complete)).toBe(false)
    })

    it('does not apply with a valid postal code but no street or city', function (ctx) {
      expect(
        ctx.module.needsNotice(ctx.subscription, {
          country: 'US',
          street1: '',
          city: null,
          postalCode: '02139',
        })
      ).toBe(false)
      expect(
        ctx.module.needsNotice(ctx.subscription, {
          country: 'CA',
          postalCode: 'k1a0b1',
        })
      ).toBe(false)
    })

    it('still applies with an invalid postal code', function (ctx) {
      expect(
        ctx.module.needsNotice(ctx.subscription, {
          ...ctx.complete,
          postalCode: '123',
        })
      ).toBe(true)
    })

    it('does not apply outside the US and Canada', function (ctx) {
      expect(
        ctx.module.needsNotice(ctx.subscription, {
          country: 'GB',
          postalCode: '',
        })
      ).toBe(false)
    })

    it('does not apply to cancelling or manually collected subscriptions', function (ctx) {
      expect(
        ctx.module.needsNotice(
          { ...ctx.subscription, state: 'canceled' },
          ctx.address
        )
      ).toBe(false)
      expect(
        ctx.module.needsNotice(
          { ...ctx.subscription, collectionMethod: 'manual' },
          ctx.address
        )
      ).toBe(false)
    })

    it('does not apply without a subscription or billing info', function (ctx) {
      expect(ctx.module.needsNotice(null, ctx.address)).toBe(false)
      expect(ctx.module.needsNotice(ctx.subscription, null)).toBe(false)
    })
  })

  describe('reconcile', function () {
    beforeEach(function (ctx) {
      ctx.NotificationsHandler.promises.getUserNotifications.mockResolvedValue([
        { key: `${TEMPLATE_KEY}-recurly-sub-1`, templateKey: TEMPLATE_KEY },
        { key: `${TEMPLATE_KEY}-recurly-sub-0`, templateKey: TEMPLATE_KEY },
        { key: 'other', templateKey: 'notification_something_else' },
      ])
    })

    it('shows the notice beyond the renewal', async function (ctx) {
      vi.useFakeTimers({
        now: new Date('2026-11-01T12:00:00Z'),
        toFake: ['Date'],
      })
      let outcome
      try {
        outcome = await ctx.Notifications.reconcile(
          'user-1',
          ctx.subscription,
          ctx.address
        )
      } finally {
        vi.useRealTimers()
      }

      expect(outcome).toBe('notified')
      // a renewal on Recurly must not expire the record the daily run reads
      expect(ctx.notice.create).toHaveBeenCalledWith(
        {},
        new Date('2027-11-01T12:00:00Z')
      )
      // only the notice for the earlier subscription is retired
      expect(
        ctx.NotificationsHandler.promises.markAsReadWithKey
      ).toHaveBeenCalledExactlyOnceWith(
        'user-1',
        `${TEMPLATE_KEY}-recurly-sub-0`,
        { throwOnRequestFailure: true }
      )
    })

    it('marks the notice read once the address is fixed', async function (ctx) {
      const outcome = await ctx.Notifications.reconcile(
        'user-1',
        ctx.subscription,
        ctx.complete
      )

      expect(outcome).toBe('cleared')
      expect(ctx.notice.create).not.toHaveBeenCalled()
      const read = ctx.NotificationsHandler.promises.markAsReadWithKey
      expect(read).toHaveBeenCalledTimes(2)
      expect(read).toHaveBeenCalledWith(
        'user-1',
        `${TEMPLATE_KEY}-recurly-sub-1`,
        { throwOnRequestFailure: true }
      )
      expect(read).toHaveBeenCalledWith(
        'user-1',
        `${TEMPLATE_KEY}-recurly-sub-0`,
        { throwOnRequestFailure: true }
      )
    })

    it('clears every notice without a subscription', async function (ctx) {
      const outcome = await ctx.Notifications.reconcile(
        'user-1',
        null,
        ctx.address
      )

      expect(outcome).toBe('cleared')
      expect(ctx.notice.create).not.toHaveBeenCalled()
      expect(
        ctx.NotificationsHandler.promises.markAsReadWithKey
      ).toHaveBeenCalledTimes(2)
    })
  })

  describe('cadenceOf', function () {
    it('tells annual from monthly by the period length', function (ctx) {
      expect(ctx.module.cadenceOf(ctx.subscription)).toBe('monthly')
      expect(
        ctx.module.cadenceOf({
          ...ctx.subscription,
          periodStart: new Date('2025-12-01T12:00:00Z'),
        })
      ).toBe('annual')
    })
  })

  describe('heal', function () {
    beforeEach(function (ctx) {
      ctx.NotificationsHandler.promises.getUserNotifications.mockResolvedValue([
        { key: `${TEMPLATE_KEY}-recurly-sub-1`, templateKey: TEMPLATE_KEY },
        { key: 'other', templateKey: 'notification_something_else' },
      ])
    })

    it('skips Recurly when the user has no notice', async function (ctx) {
      ctx.NotificationsHandler.promises.getUserNotifications.mockResolvedValue(
        []
      )

      expect(await ctx.Notifications.heal('user-1')).toBe('no-notice')
      expect(
        ctx.RecurlyClient.promises.getSubscriptionForUser
      ).not.toHaveBeenCalled()
    })

    it('keeps the notice while the address is still missing', async function (ctx) {
      expect(await ctx.Notifications.heal('user-1')).toBe('notified')
      expect(
        ctx.NotificationsHandler.promises.markAsReadWithKey
      ).not.toHaveBeenCalled()
      // fetched once, shared with reconcile
      expect(
        ctx.NotificationsHandler.promises.getUserNotifications
      ).toHaveBeenCalledExactlyOnceWith('user-1', {
        throwOnRequestFailure: true,
      })
    })

    it('fails rather than calling a notice cleared when notifications are down', async function (ctx) {
      ctx.address = ctx.complete
      ctx.NotificationsHandler.promises.getUserNotifications.mockRejectedValue(
        new Error('notifications down')
      )

      await expect(
        ctx.Notifications.reconcile('user-1', ctx.subscription, ctx.address)
      ).to.be.rejectedWith('notifications down')
      expect(await ctx.Notifications.healSafely('user-1')).toBeNull()
    })

    it('marks the notice read once the address is complete', async function (ctx) {
      ctx.address = ctx.complete

      expect(await ctx.Notifications.heal('user-1')).toBe('cleared')
      expect(
        ctx.NotificationsHandler.promises.markAsReadWithKey
      ).toHaveBeenCalledWith('user-1', `${TEMPLATE_KEY}-recurly-sub-1`, {
        throwOnRequestFailure: true,
      })
    })

    it('marks a notice for an old subscription read', async function (ctx) {
      ctx.subscription = { ...ctx.subscription, id: 'recurly-sub-2' }
      ctx.mongoSubscription = { recurlySubscription_id: 'recurly-sub-2' }

      expect(await ctx.Notifications.heal('user-1')).toBe('notified')
      expect(
        ctx.NotificationsHandler.promises.markAsReadWithKey
      ).toHaveBeenCalledExactlyOnceWith(
        'user-1',
        `${TEMPLATE_KEY}-recurly-sub-1`,
        { throwOnRequestFailure: true }
      )
    })

    it('leaves a migrated subscription to the daily reconcile', async function (ctx) {
      ctx.address = ctx.complete
      ctx.mongoSubscription = { recurlySubscription_id: undefined }

      expect(await ctx.Notifications.heal('user-1')).toBe('migrated')
      expect(
        ctx.NotificationsHandler.promises.markAsReadWithKey
      ).not.toHaveBeenCalled()
    })

    it('never throws from healSafely', async function (ctx) {
      ctx.RecurlyClient.promises.getSubscriptionForUser.mockRejectedValue(
        new Error('recurly down')
      )

      expect(await ctx.Notifications.healSafely('user-1')).toBeNull()
    })
  })

  describe('getPendingAddress', function () {
    it('returns the current address for prefilling', async function (ctx) {
      ctx.address = { country: 'us', postalCode: '', city: 'Boston' }

      expect(await ctx.Notifications.getPendingAddress('user-1')).toEqual({
        country: 'US',
        street1: '',
        street2: '',
        city: 'Boston',
        region: '',
      })
    })

    it('returns null when nothing is pending', async function (ctx) {
      ctx.address = ctx.complete

      expect(await ctx.Notifications.getPendingAddress('user-1')).toBeNull()
    })

    it('returns null once the subscription has migrated', async function (ctx) {
      ctx.mongoSubscription = null

      expect(await ctx.Notifications.getPendingAddress('user-1')).toBeNull()
    })
  })

  describe('updatePendingAddress', function () {
    it('saves the address without a payment method and clears the notice', async function (ctx) {
      ctx.address = {
        country: 'CA',
        postalCode: '',
        phone: '555-0100',
        city: 'Ottawa',
      }

      await ctx.Notifications.updatePendingAddress('user-1', {
        postalCode: 'k1a0b1',
        street1: ' 80 Wellington St ',
        city: 'Ottawa',
        region: 'ON',
      })

      expect(
        ctx.RecurlyClient.promises.updateBillingAddress
      ).toHaveBeenCalledWith('user-1', {
        phone: '555-0100',
        street1: '80 Wellington St',
        street2: undefined,
        city: 'Ottawa',
        region: 'ON',
        country: 'CA',
        postalCode: 'K1A 0B1',
      })
      expect(ctx.notice.create).not.toHaveBeenCalled()
    })

    it('keeps the country already on file', async function (ctx) {
      ctx.address = { country: 'us', postalCode: '', city: 'Boston' }

      await ctx.Notifications.updatePendingAddress('user-1', {
        ...ctx.complete,
        country: 'CA',
      })

      expect(
        ctx.RecurlyClient.promises.updateBillingAddress
      ).toHaveBeenCalledWith(
        'user-1',
        expect.objectContaining({ country: 'US', region: 'MA' })
      )
    })

    it('rejects an invalid postal code before calling Recurly', async function (ctx) {
      const error = await ctx.Notifications.updatePendingAddress('user-1', {
        ...ctx.complete,
        postalCode: 'ABC',
      }).catch(err => err)
      expect(error).toBeInstanceOf(Error)
      expect(error.name).toBe('InvalidPostalCodeError')
      expect(
        ctx.RecurlyClient.promises.updateBillingAddress
      ).not.toHaveBeenCalled()
    })

    it('rejects a region that is not in the country', async function (ctx) {
      const error = await ctx.Notifications.updatePendingAddress('user-1', {
        ...ctx.complete,
        region: 'ON',
      }).catch(err => err)
      expect(error.name).toBe('InvalidRegionError')
      expect(
        ctx.RecurlyClient.promises.updateBillingAddress
      ).not.toHaveBeenCalled()
    })

    it('refuses when the address is not pending', async function (ctx) {
      ctx.address = ctx.complete

      const error = await ctx.Notifications.updatePendingAddress('user-1', {
        ...ctx.complete,
        postalCode: '10001',
      }).catch(err => err)
      expect(error).toBeInstanceOf(Error)
      expect(error.name).toBe('AddressNotPendingError')
      expect(
        ctx.RecurlyClient.promises.updateBillingAddress
      ).not.toHaveBeenCalled()
    })

    it('refuses once the subscription has migrated', async function (ctx) {
      ctx.mongoSubscription = { recurlySubscription_id: undefined }

      const error = await ctx.Notifications.updatePendingAddress(
        'user-1',
        ctx.complete
      ).catch(err => err)
      expect(error.name).toBe('AddressNotPendingError')
      expect(
        ctx.RecurlyClient.promises.updateBillingAddress
      ).not.toHaveBeenCalled()
    })

    it('still succeeds if clearing the notice fails', async function (ctx) {
      ctx.NotificationsHandler.promises.getUserNotifications.mockRejectedValue(
        new Error('notifications down')
      )

      await ctx.Notifications.updatePendingAddress('user-1', ctx.complete)

      expect(ctx.RecurlyClient.promises.updateBillingAddress).toHaveBeenCalled()
    })
  })
})
