import { db, ObjectId } from '../../../app/js/mongodb.js'
import { expect } from 'chai'

import * as ChatClient from './helpers/ChatClient.js'
import * as ChatApp from './helpers/ChatApp.js'

/**
 * Runs `meanwhile` once, just before the first write `method` of `collection`
 * makes, as another request landing between a check and its write would.
 */
async function landingBefore(collection, method, meanwhile, action) {
  const write = collection[method]
  let ran = false
  collection[method] = async function (...args) {
    if (!ran) {
      ran = true
      await meanwhile()
    }
    return await write.apply(this, args)
  }
  try {
    return await action()
  } finally {
    delete collection[method]
  }
}

/**
 * What an editor that queued comment work offline sends on reconnect: the same
 * message more than once, and lifecycle actions in no guaranteed order with the
 * messages of their thread.
 */
describe('Replaying from the client', async function () {
  before(async function () {
    await ChatApp.ensureRunning()
  })

  describe('a message with an id of the client’s', async function () {
    const projectId = new ObjectId().toString()
    const threadId = new ObjectId().toString()
    const userId = new ObjectId().toString()
    const id = new ObjectId().toString()

    it('is stored under that id', async function () {
      const { response, body } = await ChatClient.sendMessageWithId(
        projectId,
        threadId,
        userId,
        'once',
        id
      )
      expect(response.statusCode).to.equal(201)
      expect(body.id).to.equal(id)
    })

    it('is stored once, however often it is sent', async function () {
      const { response, body } = await ChatClient.sendMessageWithId(
        projectId,
        threadId,
        userId,
        'once',
        id
      )
      expect(response.statusCode).to.equal(200)
      expect(body.id).to.equal(id)
      const { body: threads } = await ChatClient.getThreads(projectId)
      expect(threads[threadId].messages).to.have.length(1)
      expect(threads[threadId].messages[0].id).to.equal(id)
    })

    it('is refused under an id another user’s message has', async function () {
      const { response } = await ChatClient.sendMessageWithId(
        projectId,
        threadId,
        new ObjectId().toString(),
        'someone else',
        id
      )
      expect(response.statusCode).to.equal(409)
    })
  })

  describe('a message for a thread that was deleted', async function () {
    const projectId = new ObjectId().toString()
    const threadId = new ObjectId().toString()
    const userId = new ObjectId().toString()

    before(async function () {
      await ChatClient.sendMessage(projectId, threadId, userId, 'first')
      await ChatClient.deleteThread(projectId, threadId)
    })

    it('is refused for good when it carries an id', async function () {
      const { response } = await ChatClient.sendMessageWithId(
        projectId,
        threadId,
        userId,
        'too late',
        new ObjectId().toString()
      )
      expect(response.statusCode).to.equal(410)
      const { body: threads } = await ChatClient.getThreads(projectId)
      expect(threads).to.not.have.property(threadId)
    })
  })

  describe('a resolve before the thread’s first message', async function () {
    const projectId = new ObjectId().toString()
    const threadId = new ObjectId().toString()
    const resolver = new ObjectId().toString()
    const author = new ObjectId().toString()

    it('counts', async function () {
      const { response, body } = await ChatClient.resolveThreadReportingChange(
        projectId,
        threadId,
        resolver
      )
      expect(response.statusCode).to.equal(200)
      expect(body).to.deep.equal({ changed: true })
      await ChatClient.sendMessageWithId(
        projectId,
        threadId,
        author,
        'the first message',
        new ObjectId().toString()
      )
      const { body: threads } = await ChatClient.getThreads(projectId)
      expect(threads[threadId].resolved).to.equal(true)
      expect(threads[threadId].resolved_by_user_id).to.equal(resolver)
    })

    it('keeps the first resolver, and reports a second resolve changes nothing', async function () {
      const { body } = await ChatClient.resolveThreadReportingChange(
        projectId,
        threadId,
        new ObjectId().toString()
      )
      expect(body).to.deep.equal({ changed: false })
      const { body: threads } = await ChatClient.getThreads(projectId)
      expect(threads[threadId].resolved_by_user_id).to.equal(resolver)
    })
  })

  describe('a reopen and a delete, reported', async function () {
    const projectId = new ObjectId().toString()
    const threadId = new ObjectId().toString()
    const userId = new ObjectId().toString()

    before(async function () {
      await ChatClient.sendMessage(projectId, threadId, userId, 'first')
      await ChatClient.resolveThread(projectId, threadId, userId)
    })

    it('reports a reopen only once', async function () {
      const first = await ChatClient.reopenThreadReportingChange(
        projectId,
        threadId
      )
      expect(first.body).to.deep.equal({ changed: true })
      const second = await ChatClient.reopenThreadReportingChange(
        projectId,
        threadId
      )
      expect(second.body).to.deep.equal({ changed: false })
    })

    it('reports a delete only once', async function () {
      const first = await ChatClient.deleteThreadReportingChange(
        projectId,
        threadId
      )
      expect(first.body).to.deep.equal({ changed: true })
      const second = await ChatClient.deleteThreadReportingChange(
        projectId,
        threadId
      )
      expect(second.body).to.deep.equal({ changed: false })
    })
  })

  describe('a delete reported more than once at the same time', async function () {
    const projectId = new ObjectId().toString()
    const threadId = new ObjectId().toString()
    const userId = new ObjectId().toString()

    before(async function () {
      await ChatClient.sendMessage(projectId, threadId, userId, 'first')
    })

    it('is reported as a change once', async function () {
      const answers = await Promise.all(
        Array.from({ length: 5 }, () =>
          ChatClient.deleteThreadReportingChange(projectId, threadId)
        )
      )
      expect(answers.filter(({ body }) => body.changed)).to.have.length(1)
    })
  })

  describe('a resolve replayed after the thread was deleted', async function () {
    const projectId = new ObjectId().toString()
    const threadId = new ObjectId().toString()
    const userId = new ObjectId().toString()

    before(async function () {
      await ChatClient.sendMessage(projectId, threadId, userId, 'deleted soon')
      await ChatClient.deleteThread(projectId, threadId)
    })

    it('changes nothing, and does not bring the thread back', async function () {
      const { body } = await ChatClient.resolveThreadReportingChange(
        projectId,
        threadId,
        userId
      )
      expect(body).to.deep.equal({ changed: false })
      const { body: threads } = await ChatClient.getThreads(projectId)
      expect(threads).not.to.have.property(threadId)
      const { body: resolved } =
        await ChatClient.getResolvedThreadIds(projectId)
      expect(resolved.resolvedThreadIds).not.to.include(threadId)
    })
  })

  describe('an edit and a deletion replayed after the thread was deleted', async function () {
    const projectId = new ObjectId().toString()
    const threadId = new ObjectId().toString()
    const userId = new ObjectId().toString()
    const messageId = new ObjectId().toString()

    before(async function () {
      await ChatClient.sendMessageWithId(
        projectId,
        threadId,
        userId,
        'deleted soon',
        messageId
      )
      await ChatClient.deleteThread(projectId, threadId)
    })

    it('do not bring the thread back', async function () {
      const { response: edited } = await ChatClient.editMessageWithUser(
        projectId,
        threadId,
        messageId,
        userId,
        'edited offline'
      )
      expect(edited.statusCode).to.equal(404)
      await ChatClient.deleteUserMessage(projectId, threadId, userId, messageId)
      const { body } = await ChatClient.deleteThreadReportingChange(
        projectId,
        threadId
      )
      expect(body).to.deep.equal({ changed: false })
    })
  })

  describe('a message sent while its thread is being deleted', async function () {
    const projectId = new ObjectId().toString()
    const threadId = new ObjectId().toString()
    const userId = new ObjectId().toString()

    before(async function () {
      await ChatClient.sendMessage(projectId, threadId, userId, 'first')
    })

    it('is refused for good, and does not bring the thread back', async function () {
      const { response } = await landingBefore(
        db.messages,
        'insertOne',
        () => ChatClient.deleteThread(projectId, threadId),
        () =>
          ChatClient.sendMessageWithId(
            projectId,
            threadId,
            userId,
            'too late',
            new ObjectId().toString()
          )
      )
      expect(response.statusCode).to.equal(410)
      const { body: threads } = await ChatClient.getThreads(projectId)
      expect(threads).not.to.have.property(threadId)
    })
  })

  describe('a resolve replayed while its thread is being deleted', async function () {
    const projectId = new ObjectId().toString()
    const threadId = new ObjectId().toString()
    const userId = new ObjectId().toString()

    before(async function () {
      await ChatClient.sendMessage(projectId, threadId, userId, 'first')
    })

    it('changes nothing, and does not bring the thread back', async function () {
      const { body } = await landingBefore(
        db.rooms,
        'findOneAndUpdate',
        () => ChatClient.deleteThread(projectId, threadId),
        () =>
          ChatClient.resolveThreadReportingChange(projectId, threadId, userId)
      )
      expect(body).to.deep.equal({ changed: false })
      const { body: threads } = await ChatClient.getThreads(projectId)
      expect(threads).not.to.have.property(threadId)
    })
  })

  describe('a message sent again after it was deleted', async function () {
    const projectId = new ObjectId().toString()
    const threadId = new ObjectId().toString()
    const userId = new ObjectId().toString()

    for (const [deletedBy, deleteIt] of [
      [
        'its author',
        id => ChatClient.deleteUserMessage(projectId, threadId, userId, id),
      ],
      ['a moderator', id => ChatClient.deleteMessage(projectId, threadId, id)],
    ]) {
      it(`is refused for good, deleted by ${deletedBy}`, async function () {
        const id = new ObjectId().toString()
        await ChatClient.sendMessageWithId(
          projectId,
          threadId,
          userId,
          'deleted',
          id
        )
        await deleteIt(id)
        const { response } = await ChatClient.sendMessageWithId(
          projectId,
          threadId,
          userId,
          'deleted',
          id
        )
        expect(response.statusCode).to.equal(410)
        const { body: threads } = await ChatClient.getThreads(projectId)
        expect(threads[threadId]?.messages.map(m => m.id) ?? []).not.to.include(
          id
        )
      })
    }

    it('is refused for good, deleted while it was being sent again', async function () {
      const id = new ObjectId().toString()
      await ChatClient.sendMessageWithId(
        projectId,
        threadId,
        userId,
        'deleted',
        id
      )
      const { response } = await landingBefore(
        db.messages,
        'insertOne',
        () => ChatClient.deleteUserMessage(projectId, threadId, userId, id),
        () =>
          ChatClient.sendMessageWithId(
            projectId,
            threadId,
            userId,
            'deleted',
            id
          )
      )
      expect(response.statusCode).to.equal(410)
      const { body: threads } = await ChatClient.getThreads(projectId)
      expect(threads[threadId]?.messages.map(m => m.id) ?? []).not.to.include(
        id
      )
    })
  })

  describe('the announcement of a message with an id of the client’s', async function () {
    const projectId = new ObjectId().toString()
    const threadId = new ObjectId().toString()
    const userId = new ObjectId().toString()
    const id = new ObjectId().toString()

    before(async function () {
      await ChatClient.sendMessageWithId(projectId, threadId, userId, 'hi', id)
    })

    it('is claimed by a resend that finds it not yet made', async function () {
      await ChatClient.sendMessageWithId(projectId, threadId, userId, 'hi', id)
      const { body } = await ChatClient.claimAnnouncement(
        projectId,
        threadId,
        id
      )
      expect(body).to.deep.equal({ claimed: true })
    })

    it('is claimed once', async function () {
      const { body } = await ChatClient.claimAnnouncement(
        projectId,
        threadId,
        id
      )
      expect(body).to.deep.equal({ claimed: false })
    })
  })

  describe('a lifecycle action reported again for the same change', async function () {
    const projectId = new ObjectId().toString()
    const threadId = new ObjectId().toString()
    const userId = new ObjectId().toString()

    before(async function () {
      await ChatClient.sendMessage(projectId, threadId, userId, 'first')
    })

    it('does not undo a later action', async function () {
      const resolved = await ChatClient.resolveThreadReportingChange(
        projectId,
        threadId,
        userId,
        'resolving-change'
      )
      expect(resolved.body).to.deep.equal({ changed: true })
      const reopened = await ChatClient.reopenThreadReportingChange(
        projectId,
        threadId,
        'reopening-change'
      )
      expect(reopened.body).to.deep.equal({ changed: true })

      const resolvedAgain = await ChatClient.resolveThreadReportingChange(
        projectId,
        threadId,
        userId,
        'resolving-change'
      )
      expect(resolvedAgain.body).to.deep.equal({ changed: false })
      const { body: resolvedIds } =
        await ChatClient.getResolvedThreadIds(projectId)
      expect(resolvedIds.resolvedThreadIds).not.to.include(threadId)

      await ChatClient.resolveThreadReportingChange(
        projectId,
        threadId,
        userId,
        'resolving-again'
      )
      const reopenedAgain = await ChatClient.reopenThreadReportingChange(
        projectId,
        threadId,
        'reopening-change'
      )
      expect(reopenedAgain.body).to.deep.equal({ changed: false })
      const { body: stillResolved } =
        await ChatClient.getResolvedThreadIds(projectId)
      expect(stillResolved.resolvedThreadIds).to.include(threadId)
    })
  })

  describe("a moderator's deletion replayed after the thread was deleted", async function () {
    const projectId = new ObjectId().toString()
    const threadId = new ObjectId().toString()
    const userId = new ObjectId().toString()
    const messageId = new ObjectId().toString()

    before(async function () {
      await ChatClient.sendMessageWithId(
        projectId,
        threadId,
        userId,
        'deleted soon',
        messageId
      )
      await ChatClient.deleteThread(projectId, threadId)
    })

    it('does not bring the thread back', async function () {
      await ChatClient.deleteMessage(projectId, threadId, messageId)
      const { body } = await ChatClient.deleteThreadReportingChange(
        projectId,
        threadId
      )
      expect(body).to.deep.equal({ changed: false })
    })
  })
})
