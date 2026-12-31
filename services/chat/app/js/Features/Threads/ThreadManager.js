import { db, ObjectId } from '../../mongodb.js'

export class MissingThreadError extends Error {}

export const GLOBAL_THREAD = 'GLOBAL'

/**
 * @param {string} sourceProjectId
 * @param {string} targetProjectId
 * @return {Promise<{from:ObjectId, to: ObjectId}[]>}
 */
export async function cloneThreads(sourceProjectId, targetProjectId) {
  sourceProjectId = new ObjectId(sourceProjectId)
  targetProjectId = new ObjectId(targetProjectId)
  const rooms = await db.rooms
    .find({ project_id: sourceProjectId, thread_id: { $exists: true } })
    .toArray()
  const mapping = []
  if (rooms.length === 0) return mapping
  await db.rooms.insertMany(
    rooms.map(room => {
      const from = room._id
      const to = new ObjectId()
      mapping.push({ from, to })
      return { ...room, _id: to, project_id: targetProjectId }
    })
  )
  return mapping
}

export async function findOrCreateThread(projectId, threadId) {
  let query, update
  projectId = new ObjectId(projectId.toString())
  if (threadId !== GLOBAL_THREAD) {
    threadId = new ObjectId(threadId.toString())
  }

  if (threadId === GLOBAL_THREAD) {
    query = {
      project_id: projectId,
      thread_id: { $exists: false },
    }
    update = {
      project_id: projectId,
    }
  } else {
    query = {
      project_id: projectId,
      thread_id: threadId,
    }
    update = {
      project_id: projectId,
      thread_id: threadId,
    }
  }

  const result = await db.rooms.findOneAndUpdate(
    query,
    { $set: update },
    { upsert: true, returnDocument: 'after' }
  )
  return result
}

export async function findAllThreadRooms(projectId) {
  return await db.rooms
    .find(
      {
        project_id: new ObjectId(projectId.toString()),
        thread_id: { $exists: true },
      },
      {
        thread_id: 1,
        resolved: 1,
      }
    )
    .toArray()
}

export async function findAllThreadRoomsAndGlobalThread(projectId) {
  return await db.rooms
    .find(
      {
        project_id: new ObjectId(projectId.toString()),
      },
      {
        thread_id: 1,
        resolved: 1,
      }
    )
    .toArray()
}

/** How many of a thread's latest lifecycle changes it remembers having applied. */
const APPLIED_CHANGES_KEPT = 100

/**
 * Change a thread's state, once per change it came in where `changeId` is given:
 * a change reported again, after a later one, must not undo that one.
 *
 * @return {Promise<boolean>} whether the state changed
 */
async function _changeState(query, condition, update, changeId) {
  if (!changeId) {
    const result = await db.rooms.updateOne({ ...query, ...condition }, update)
    return result.modifiedCount > 0
  }
  const notApplied = { ...query, applied_change_ids: { $ne: changeId } }
  const remember = {
    $push: {
      applied_change_ids: { $each: [changeId], $slice: -APPLIED_CHANGES_KEPT },
    },
  }
  const result = await db.rooms.updateOne(
    { ...notApplied, ...condition },
    { ...update, ...remember }
  )
  if (result.modifiedCount > 0) return true
  await db.rooms.updateOne(notApplied, remember)
  return false
}

/**
 * @return {Promise<boolean>} whether the thread was not resolved already
 */
export async function resolveThread(
  projectId,
  threadId,
  userId,
  { createRoom = false, changeId } = {}
) {
  const query = {
    project_id: new ObjectId(projectId.toString()),
    thread_id: new ObjectId(threadId.toString()),
  }
  // A resolve replayed by an offline client can land before the thread's first
  // message, which would otherwise find no room to mark; or after the thread
  // was deleted, which must not bring it back.
  if (createRoom) {
    if (await isThreadDeleted(projectId, threadId)) return false
    await findOrCreateThread(projectId, threadId)
  }
  const changed = await _changeState(
    query,
    // Keep the first resolver: an offline client replaying its resolve
    // reports it again, and the resolved list is ordered by `ts`.
    { resolved: { $exists: false } },
    { $set: { resolved: { user_id: userId, ts: new Date() } } },
    changeId
  )
  // Deleted after the check above: its deletion may have missed the room made here.
  if (createRoom && (await isThreadDeleted(projectId, threadId))) {
    await db.rooms.deleteOne(query)
    return false
  }
  return changed
}

/**
 * @return {Promise<boolean>} whether the thread was resolved
 */
export async function reopenThread(projectId, threadId, { changeId } = {}) {
  return await _changeState(
    {
      project_id: new ObjectId(projectId.toString()),
      thread_id: new ObjectId(threadId.toString()),
    },
    { resolved: { $exists: true } },
    { $unset: { resolved: true } },
    changeId
  )
}

/**
 * Remembered once deleted, so that a message an offline client queued for the
 * thread does not bring it back; see `isThreadDeleted`.
 *
 * @return {Promise<ObjectId | null>} the room deleted, if there was one
 */
export async function deleteThread(projectId, threadId) {
  const query = {
    project_id: new ObjectId(projectId.toString()),
    thread_id: new ObjectId(threadId.toString()),
  }
  // Remembered first: a send that checks after its write then sees it, or its
  // room is deleted here.
  await db.deletedThreads.updateOne(
    query,
    { $setOnInsert: { deleted_at: new Date() } },
    { upsert: true }
  )
  const room = await db.rooms.findOneAndDelete(query)
  return room?._id ?? null
}

export async function forgetRoom(roomId) {
  await db.rooms.deleteOne({ _id: roomId })
}

export async function isThreadDeleted(projectId, threadId) {
  return Boolean(
    await db.deletedThreads.findOne({
      project_id: new ObjectId(projectId.toString()),
      thread_id: new ObjectId(threadId.toString()),
    })
  )
}

export async function deleteAllThreadsInProject(projectId) {
  await db.rooms.deleteMany({
    project_id: new ObjectId(projectId.toString()),
  })
  await db.deletedThreads.deleteMany({
    project_id: new ObjectId(projectId.toString()),
  })
}

export async function getResolvedThreadIds(projectId) {
  const resolvedThreadIds = await db.rooms
    .find(
      {
        project_id: new ObjectId(projectId),
        thread_id: { $exists: true },
        resolved: { $exists: true },
      },
      { projection: { thread_id: 1 } }
    )
    .map(record => record.thread_id.toString())
    .toArray()
  return resolvedThreadIds
}

export async function duplicateThread(projectId, threadId) {
  const room = await db.rooms.findOne({
    project_id: new ObjectId(projectId),
    thread_id: new ObjectId(threadId),
  })
  if (!room) {
    throw new MissingThreadError('Trying to duplicate a non-existent thread')
  }
  const newRoom = {
    project_id: room.project_id,
    thread_id: new ObjectId(),
  }
  if (room.resolved) {
    newRoom.resolved = room.resolved
  }
  const confirmation = await db.rooms.insertOne(newRoom)
  newRoom._id = confirmation.insertedId
  return { oldRoom: room, newRoom }
}

export async function findThread(projectId, threadId) {
  projectId = new ObjectId(projectId.toString())
  if (threadId !== GLOBAL_THREAD) {
    threadId = new ObjectId(threadId.toString())
  }

  const room = await db.rooms.findOne({
    project_id: projectId,
    thread_id: threadId === GLOBAL_THREAD ? { $exists: false } : threadId,
  })
  if (!room) {
    throw new MissingThreadError('Thread not found')
  }
  return room
}

export async function findThreadsById(projectId, threadIds) {
  return await db.rooms
    .find({
      project_id: new ObjectId(projectId),
      thread_id: { $in: threadIds.map(id => new ObjectId(id)) },
    })
    .toArray()
}
