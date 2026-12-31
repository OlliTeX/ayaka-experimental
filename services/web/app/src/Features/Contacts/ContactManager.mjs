import { callbackify } from 'node:util'
import { db, ObjectId } from '../../infrastructure/mongodb.mjs'

async function touchContact(userId, contactId) {
  await db.contacts.updateOne(
    { user_id: new ObjectId(userId.toString()) },
    {
      $inc: { [`contacts.${contactId}.n`]: 1 },
      $set: { [`contacts.${contactId}.ts`]: new Date() },
      $unset: { [`contacts.${contactId}.hidden`]: true },
    },
    { upsert: true }
  )
}

async function getContactIds(userId, limit) {
  const user = await db.contacts.findOne({
    user_id: new ObjectId(userId.toString()),
  })

  return buildContactIds(user?.contacts, limit)
}

async function addContact(userId, contactId) {
  await Promise.all([
    touchContact(userId, contactId),
    touchContact(contactId, userId),
  ])
}

// hidden contacts are kept so that removal can be undone
async function setContactHidden(userId, contactId, hidden) {
  const field = `contacts.${contactId}.hidden`
  await db.contacts.updateOne(
    {
      user_id: new ObjectId(userId.toString()),
      [`contacts.${contactId}`]: { $exists: true },
    },
    hidden ? { $set: { [field]: true } } : { $unset: { [field]: true } }
  )
}

// sort by decreasing count, decreasing timestamp.
// i.e. highest count, most recent first.
function sortContacts(a, b) {
  return a.n === b.n ? b.ts - a.ts : b.n - a.n
}

function buildContactIds(contacts, limit) {
  return Object.entries(contacts || {})
    .filter(([, { hidden }]) => !hidden)
    .map(([id, { n, ts }]) => ({ id, n, ts }))
    .sort(sortContacts)
    .slice(0, limit)
    .map(contact => contact.id)
}

export default {
  getContactIds: callbackify(getContactIds),
  addContact: callbackify(addContact),
  promises: {
    getContactIds,
    addContact,
    setContactHidden,
  },
}
