import { db, ObjectId } from '../../mongodb.js'

export class MissingMessageError extends Error {}

/** Another message, in another room or by another user, has the id given. */
export class MessageIdTakenError extends Error {}

/** The message under the id given was deleted, so it is not made again. */
export class MessageDeletedError extends Error {}

const DUPLICATE_KEY = 11000

export async function createMessage(roomId, userId, content, timestamp, id) {
  let newMessageOpts = {
    // Under a client's id, web announces it once it claims that; see `claimAnnouncement`.
    ...(id && { _id: id, unannounced: true }),
    content,
    room_id: roomId,
    user_id: userId,
    timestamp,
  }
  newMessageOpts = _ensureIdsAreObjectIds(newMessageOpts)
  const confirmation = await db.messages.insertOne(newMessageOpts)
  newMessageOpts._id = confirmation.insertedId
  return newMessageOpts
}

/**
 * Create the message under the id its client gave it, or find it there: a client
 * that did not hear back sends it again.
 *
 * @return {Promise<{message: Object, created: boolean}>}
 */
export async function createMessageOnce(
  roomId,
  userId,
  content,
  timestamp,
  id
) {
  if (await isMessageDeleted(id)) {
    throw new MessageDeletedError('message deleted')
  }
  const result = await _createOrFindMessage(
    roomId,
    userId,
    content,
    timestamp,
    id
  )
  // Deleted after the check above: its deletion may have missed what was made here.
  if (await isMessageDeleted(id)) {
    await db.messages.deleteOne({ _id: new ObjectId(id), room_id: roomId })
    throw new MessageDeletedError('message deleted')
  }
  return result
}

async function _createOrFindMessage(roomId, userId, content, timestamp, id) {
  try {
    return {
      message: await createMessage(roomId, userId, content, timestamp, id),
      created: true,
    }
  } catch (error) {
    if (error.code !== DUPLICATE_KEY) throw error
  }
  const existing = await db.messages.findOne({ _id: new ObjectId(id) })
  if (
    !existing ||
    !existing.room_id.equals(roomId) ||
    !existing.user_id.equals(new ObjectId(userId))
  ) {
    throw new MessageIdTakenError('message id taken')
  }
  return { message: existing, created: false }
}

/**
 * Remember that a thread message is being deleted, before it is, so that a client
 * sending it again under its id does not make it again. Only a message the
 * deletion matches is remembered.
 */
export async function rememberDeleted(projectId, roomId, messageId, userId) {
  const query = {
    _id: new ObjectId(messageId),
    room_id: new ObjectId(roomId),
    ...(userId && { user_id: new ObjectId(userId) }),
  }
  if (!(await db.messages.findOne(query, { projection: { _id: 1 } }))) return
  await db.deletedMessages.updateOne(
    { _id: query._id },
    {
      $setOnInsert: {
        project_id: new ObjectId(projectId),
        deleted_at: new Date(),
      },
    },
    { upsert: true }
  )
}

export async function isMessageDeleted(messageId) {
  return Boolean(
    await db.deletedMessages.findOne({ _id: new ObjectId(messageId) })
  )
}

export async function forgetDeletedMessagesInProject(projectId) {
  await db.deletedMessages.deleteMany({ project_id: new ObjectId(projectId) })
}

/**
 * Whether this caller is the one to announce a message sent under a client's id:
 * true once, however often it is sent, so that a send interrupted before
 * announcing it is announced by the next.
 */
export async function claimAnnouncement(roomId, messageId) {
  const result = await db.messages.updateOne(
    { _id: new ObjectId(messageId), room_id: roomId, unannounced: true },
    { $unset: { unannounced: true } }
  )
  return result.modifiedCount > 0
}

export async function getMessages(roomId, limit, before) {
  let query = { room_id: roomId }
  if (before) {
    query.timestamp = { $lt: before }
  }
  query = _ensureIdsAreObjectIds(query)
  return await db.messages
    .find(query)
    .sort({ timestamp: -1 })
    .limit(limit)
    .toArray()
}

export async function findAllMessagesInRooms(roomIds) {
  return await db.messages
    .find({
      room_id: { $in: roomIds },
    })
    .toArray()
}

export async function deleteAllMessagesInRoom(roomId) {
  await db.messages.deleteMany({
    room_id: roomId,
  })
}

export async function deleteAllMessagesInRooms(roomIds) {
  await db.messages.deleteMany({
    room_id: { $in: roomIds },
  })
}

export async function updateMessage(
  roomId,
  messageId,
  userId,
  content,
  timestamp
) {
  const query = _ensureIdsAreObjectIds({
    _id: messageId,
    room_id: roomId,
  })
  if (userId) {
    query.user_id = new ObjectId(userId)
  }
  const res = await db.messages.updateOne(query, {
    $set: {
      content,
      edited_at: timestamp,
    },
  })
  return res.modifiedCount === 1
}

export async function deleteMessage(roomId, messageId) {
  const query = _ensureIdsAreObjectIds({
    _id: messageId,
    room_id: roomId,
  })
  await db.messages.deleteOne(query)
}

export async function deleteUserMessage(userId, roomId, messageId) {
  await db.messages.deleteOne({
    _id: new ObjectId(messageId),
    user_id: new ObjectId(userId),
    room_id: new ObjectId(roomId),
  })
}

export async function getMessage(roomId, messageId) {
  const query = _ensureIdsAreObjectIds({
    _id: messageId,
    room_id: roomId,
  })
  const message = await db.messages.findOne(query)
  if (!message) {
    throw new MissingMessageError(`Message not found`)
  }
  return message
}

function _ensureIdsAreObjectIds(query) {
  if (query.user_id && !(query.user_id instanceof ObjectId)) {
    query.user_id = new ObjectId(query.user_id)
  }
  if (query.room_id && !(query.room_id instanceof ObjectId)) {
    query.room_id = new ObjectId(query.room_id)
  }
  if (query._id && !(query._id instanceof ObjectId)) {
    query._id = new ObjectId(query._id)
  }
  return query
}

export async function duplicateRoomToOtherRoom(sourceRoomId, targetRoomId) {
  const sourceMessages = await findAllMessagesInRooms([sourceRoomId])
  if (sourceMessages.length === 0) return
  const targetMessages = sourceMessages.map(comment => {
    return _ensureIdsAreObjectIds({
      room_id: targetRoomId,
      content: comment.content,
      timestamp: comment.timestamp,
      user_id: comment.user_id,
    })
  })
  await db.messages.insertMany(targetMessages)
}
