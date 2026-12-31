import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest'
import sinon from 'sinon'
import {
  connectionPromise,
  cleanupTestDatabase,
  closeConnectionForTests,
} from '../../../../app/src/infrastructure/mongodb.mjs'
import ContactManager from '../../../../app/src/Features/Contacts/ContactManager.mjs'

describe('ContactManager', function () {
  beforeAll(async function () {
    await connectionPromise
  })
  afterAll(closeConnectionForTests)
  beforeEach(cleanupTestDatabase)

  const userId = 'aaaaaaaaaaaaaaaaaaaaaaaa'
  const contactId = 'bbbbbbbbbbbbbbbbbbbbbbbb'
  const otherId1 = 'cccccccccccccccccccccccc'
  const otherId2 = 'dddddddddddddddddddddddd'
  const otherId3 = 'eeeeeeeeeeeeeeeeeeeeeeee'

  describe('addContact', function () {
    beforeEach(async function () {
      await ContactManager.promises.addContact(userId, contactId)
    })

    it('should record the contact under the user', async function () {
      const ids = await ContactManager.promises.getContactIds(userId, 50)
      expect(ids).to.deep.equal([contactId])
    })

    it('should record the user under the contact', async function () {
      const ids = await ContactManager.promises.getContactIds(contactId, 50)
      expect(ids).to.deep.equal([userId])
    })
  })

  describe('getContactIds', function () {
    beforeEach(async function (ctx) {
      // Only Date is faked: faking setTimeout/setImmediate stalls the Mongo
      // driver's connection pool, which these tests talk to for real.
      ctx.clock = sinon.useFakeTimers({
        now: new Date('2026-01-01'),
        toFake: ['Date'],
      })

      // otherId3: touched once at T → count 1, ts = T
      await ContactManager.promises.addContact(userId, otherId3)

      // otherId2: touched twice at T → count 2, ts = T
      await ContactManager.promises.addContact(userId, otherId2)
      await ContactManager.promises.addContact(userId, otherId2)

      // otherId1: touched once at T+1s → count 1, ts = T+1s
      ctx.clock.tick(1000)
      await ContactManager.promises.addContact(userId, otherId1)
    })

    afterEach(function (ctx) {
      ctx.clock.restore()
    })

    it('should sort by count descending then timestamp descending', async function () {
      const ids = await ContactManager.promises.getContactIds(userId, 50)
      expect(ids).to.deep.equal([otherId2, otherId1, otherId3])
    })

    it('should respect the limit', async function () {
      const ids = await ContactManager.promises.getContactIds(userId, 2)
      expect(ids).to.deep.equal([otherId2, otherId1])
    })
  })

  describe('setContactHidden', function () {
    const getIds = () => ContactManager.promises.getContactIds(userId, 50)

    beforeEach(async function () {
      await ContactManager.promises.addContact(userId, contactId)
      await ContactManager.promises.addContact(userId, otherId1)
      await ContactManager.promises.setContactHidden(userId, contactId, true)
    })

    it('should omit hidden contacts', async function () {
      expect(await getIds()).to.deep.equal([otherId1])
    })

    it('should restore hidden contacts', async function () {
      await ContactManager.promises.setContactHidden(userId, contactId, false)
      expect(await getIds()).to.have.members([contactId, otherId1])
    })

    it('should unhide contacts that are added again', async function () {
      await ContactManager.promises.addContact(userId, contactId)
      expect(await getIds()).to.have.members([contactId, otherId1])
    })

    it('should not add unknown contacts', async function () {
      await ContactManager.promises.setContactHidden(userId, otherId2, true)
      await ContactManager.promises.setContactHidden(userId, otherId2, false)
      expect(await getIds()).to.deep.equal([otherId1])
    })
  })

  describe('with no contacts in the database', function () {
    it('should return an empty array', async function () {
      const ids = await ContactManager.promises.getContactIds(userId, 50)
      expect(ids).to.deep.equal([])
    })
  })
})
