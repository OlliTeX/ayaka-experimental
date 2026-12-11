import { beforeEach, describe, expect, it, vi } from 'vitest'

// Phase-2 dense tests for WebdavCredentials: the encrypted credential store
// (save/get/remove), the H6 owner-scoped disconnect cleanup (fork fix: legacy
// fallback cross-deleted other users' state on a shared baseUrl), and the
// document mutations (markProjectSynced/forgetProject/updateRemoteState/
// updateSyncStatus/renameProject — WD-14 rename was previously unexported).
//
// Mongo models are replaced with in-memory fakes; the REAL encryption path runs
// (env-driven cipher password), so the at-rest ciphertext is exercised too.

process.env.WEBDAV_TOKEN_CIPHER_PASSWORD = 'webdav-test-cipher-password-0123456789'
delete process.env.WEBDAV_TOKEN_CIPHER_FILE

const { credDocs, stateDocs } = vi.hoisted(() => ({ credDocs: new Map(), stateDocs: [] }))

vi.mock('../../../app/src/Features/Helpers/Mongo.mjs', () => ({
  default: { normalizeQuery: q => q },
}))
vi.mock('../../../app/models/webdavUserCredentials.mjs', () => ({
  WebdavUserCredentials: {
    findOne: query => ({ lean: () => Promise.resolve(credDocs.get(String(query.userId)) ?? null) }),
    findOneAndUpdate: (query, update) => {
      const id = String(query.userId)
      const doc = { ...(credDocs.get(id) || {}), userId: id, ...update.$set }
      credDocs.set(id, doc)
      return Promise.resolve(doc)
    },
    deleteOne: query => {
      credDocs.delete(String(query.userId))
      return Promise.resolve({ deletedCount: 1 })
    },
    find: () => ({
      lean: () => Promise.resolve([...credDocs.values()].map(d => ({ userId: d.userId }))),
    }),
  },
}))
vi.mock('../../../app/models/webdavSyncProjectStates.mjs', () => ({
  WebdavSyncProjectStates: {
    find: selector => ({
      lean: () =>
        Promise.resolve(
          stateDocs.filter(s => s.ownerId === String(selector.ownerId)).map(s => ({ ...s }))
        ),
    }),
    deleteOne: ({ projectId }) => {
      const i = stateDocs.findIndex(s => s.projectId === projectId)
      if (i >= 0) stateDocs.splice(i, 1)
      return Promise.resolve({ deletedCount: 1 })
    },
  },
}))

const creds = () => ({ baseUrl: 'https://dav.example.org', username: 'alice', password: 's3cret' })

const WebdavCredentials = (await import('../../../app/src/WebdavCredentials.mjs')).default

beforeEach(() => {
  credDocs.clear()
  stateDocs.length = 0
})

describe('WebdavCredentials save/get', () => {
  it('round-trips credentials and stores only ciphertext at rest', async () => {
    await WebdavCredentials.save('u1', creds())
    expect(await WebdavCredentials.get('u1')).toEqual(creds())
    const atRest = credDocs.get('u1').credentials
    expect(typeof atRest).toBe('string')
    expect(atRest).not.toContain('s3cret')
  })

  it('returns null for an unlinked user', async () => {
    expect(await WebdavCredentials.get('nobody')).toBeNull()
  })

  it('replaces credentials on re-save', async () => {
    await WebdavCredentials.save('u1', creds())
    await WebdavCredentials.save('u1', { ...creds(), password: 'rotated' })
    expect(await WebdavCredentials.get('u1')).toEqual({ ...creds(), password: 'rotated' })
  })
})

describe('WebdavCredentials.remove (H6 owner scope)', () => {
  it('deletes only the disconnecting user’s own sync state', async () => {
    await WebdavCredentials.save('u1', creds())
    await WebdavCredentials.save('u2', creds())
    stateDocs.push(
      { ownerId: 'u1', projectId: 'p1' },
      { ownerId: 'u1', projectId: 'p2' },
      { ownerId: 'u2', projectId: 'p3' }
    )
    await WebdavCredentials.remove('u1')
    expect(credDocs.has('u1')).toBe(false)
    expect(credDocs.has('u2')).toBe(true)
    // the legacy cross-delete-on-shared-baseUrl behaviour must NOT happen
    expect(stateDocs.map(s => s.projectId)).toEqual(['p3'])
  })

  it('is a no-op for a user without credentials', async () => {
    // plain await (not .resolves — the bootstrap's chai-as-promised breaks the
    // native async expect properties)
    expect(await WebdavCredentials.remove('ghost')).toBeUndefined()
  })
})

describe('WebdavCredentials.getLinkedUserIds', () => {
  it('lists linked users as strings', async () => {
    await WebdavCredentials.save('u1', creds())
    await WebdavCredentials.save('u2', creds())
    const ids = await WebdavCredentials.getLinkedUserIds()
    expect(ids.sort()).toEqual(['u1', 'u2'])
  })
})

describe('WebdavCredentials document mutations', () => {
  it('markProjectSynced adds without duplicating', async () => {
    await WebdavCredentials.save('u1', creds())
    await WebdavCredentials.markProjectSynced('u1', 'Paper')
    await WebdavCredentials.markProjectSynced('u1', 'Paper')
    await WebdavCredentials.markProjectSynced('u1', 'Thesis')
    const stored = await WebdavCredentials.get('u1')
    expect(stored.syncedProjects.sort()).toEqual(['Paper', 'Thesis'])
  })

  it('forgetProject drops the project from both list and remoteState', async () => {
    await WebdavCredentials.save('u1', creds())
    await WebdavCredentials.updateRemoteState('u1', 'Paper', [{ path: 'main.tex', etag: 'e1' }])
    await WebdavCredentials.markProjectSynced('u1', 'Paper')
    await WebdavCredentials.forgetProject('u1', 'Paper')
    const stored = await WebdavCredentials.get('u1')
    expect(stored.syncedProjects || []).toEqual([])
    expect(stored.remoteState || {}).not.toHaveProperty('Paper')
  })

  it('updateRemoteState stores per-project entries', async () => {
    await WebdavCredentials.save('u1', creds())
    const entries = [{ path: 'a.tex', etag: 'x' }]
    await WebdavCredentials.updateRemoteState('u1', 'Paper', entries)
    expect((await WebdavCredentials.get('u1')).remoteState).toEqual({ Paper: entries })
  })

  it('updateSyncStatus merges into the stored document', async () => {
    await WebdavCredentials.save('u1', creds())
    await WebdavCredentials.updateSyncStatus('u1', { lastSyncAt: 'now', status: 'ok' })
    const stored = await WebdavCredentials.get('u1')
    expect(stored).toMatchObject({ lastSyncAt: 'now', status: 'ok' })
  })

  it('renameProject moves the name through syncedProjects and remoteState (WD-14)', async () => {
    await WebdavCredentials.save('u1', creds())
    await WebdavCredentials.markProjectSynced('u1', 'old-name')
    await WebdavCredentials.updateRemoteState('u1', 'old-name', [{ path: 'x' }])
    await WebdavCredentials.renameProject('u1', 'old-name', 'new-name')
    const stored = await WebdavCredentials.get('u1')
    expect(stored.syncedProjects).toEqual(['new-name'])
    expect(Object.keys(stored.remoteState)).toEqual(['new-name'])
  })

  it('every mutation is a safe no-op for an unlinked user', async () => {
    await WebdavCredentials.markProjectSynced('ghost', 'P')
    await WebdavCredentials.forgetProject('ghost', 'P')
    await WebdavCredentials.updateRemoteState('ghost', 'P', [])
    await WebdavCredentials.updateSyncStatus('ghost', { a: 1 })
    await WebdavCredentials.renameProject('ghost', 'a', 'b')
    expect(credDocs.has('ghost')).toBe(false)
  })
})
