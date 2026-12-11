import { beforeEach, describe, expect, it, vi } from 'vitest'

// Phase-2 dense tests for the webdav conflict-resolution surface:
// ConflictResolver (pure hash + state-machine logic with mocked collaborators)
// and WebdavPaths (remote path building).

const { getProjectState, updateProjectState, syncResolve, credGet } = vi.hoisted(() => ({
  getProjectState: vi.fn(),
  updateProjectState: vi.fn(),
  syncResolve: vi.fn(),
  credGet: vi.fn(),
}))

vi.mock('../../../app/src/SyncStateManager.mjs', () => ({
  default: { getProjectState, updateProjectState },
}))
vi.mock('../../../app/src/WebdavSync.mjs', () => ({
  default: { resolveConflict: syncResolve },
}))
vi.mock('../../../app/src/WebdavCredentials.mjs', () => ({
  default: { get: credGet },
}))

const ConflictResolver = (await import('../../../app/src/ConflictResolver.mjs')).default
const { remotePath } = await import('../../../app/src/WebdavPaths.mjs')

// The bootstrap registers chai-as-promised, which breaks vitest's native
// .rejects (see doc/test-plan.md) — capture rejections explicitly instead.
async function rejection(promise) {
  return await promise.catch(err => err)
}

const projectId = '507f1f77bcf86cd799439011'
const path = 'Paper/main.tex'

beforeEach(() => {
  vi.resetAllMocks()
  getProjectState.mockResolvedValue(null)
  credGet.mockResolvedValue(null)
  updateProjectState.mockResolvedValue({})
  syncResolve.mockResolvedValue({})
})

describe('ConflictResolver.calculateHash', () => {
  it('matches a reference sha256 of the utf8 bytes', async () => {
    const crypto = await import('node:crypto')
    const expected = crypto.createHash('sha256').update(Buffer.from('hello', 'utf8')).digest('hex')
    expect(ConflictResolver.calculateHash('hello')).toBe(expected)
  })

  it('is stable for string and equivalent Buffer input, and differs across content', () => {
    const a = ConflictResolver.calculateHash('content')
    const b = ConflictResolver.calculateHash(Buffer.from('content', 'utf8'))
    expect(a).toBe(b)
    expect(ConflictResolver.calculateHash('other')).not.toBe(a)
  })

  it('returns null for empty/invalid content', () => {
    expect(ConflictResolver.calculateHash('')).toBeNull()
    expect(ConflictResolver.calculateHash(null)).toBeNull()
    expect(ConflictResolver.calculateHash(undefined)).toBeNull()
  })
})

describe('ConflictResolver.detectConflict', () => {
  it('throws when the project is not linked', async () => {
    getProjectState.mockResolvedValue(null)
    const err = await rejection(
      ConflictResolver.detectConflict({ projectId, path, localHash: 'h', remoteETag: 'e' })
    )
    expect(String(err?.message)).toMatch(/not linked/i)
  })

  it('reports no conflict when the state tracks a different path', async () => {
    getProjectState.mockResolvedValue({ lastConflict: { path: 'Other/file.tex' } })
    const result = await ConflictResolver.detectConflict({
      projectId,
      path,
      localHash: 'h',
      remoteETag: 'e',
    })
    expect(result.exists).toBe(false)
    expect(result.shouldCheckNextPoll).toBe(true)
  })

  it('reports the existing conflict for the same path', async () => {
    getProjectState.mockResolvedValue({ lastConflict: { path } })
    const result = await ConflictResolver.detectConflict({
      projectId,
      path,
      localHash: 'h',
      remoteETag: 'e',
    })
    expect(result).toEqual({ exists: true, path, localHash: 'h', remoteETag: 'e' })
  })
})

describe('ConflictResolver.getConflictingVersions', () => {
  it('throws ConflictNotFoundError when no conflict matches', async () => {
    getProjectState.mockResolvedValue({ lastConflict: { path: 'Other.tex' } })
    expect(
      await rejection(ConflictResolver.getConflictingVersions(projectId, path))
    ).toBeInstanceOf(ConflictResolver.ConflictNotFoundError)
    getProjectState.mockResolvedValue(null)
    expect(
      await rejection(ConflictResolver.getConflictingVersions(projectId, path))
    ).toBeInstanceOf(ConflictResolver.ConflictNotFoundError)
  })

  it('returns both versions when the conflict matches', async () => {
    const local = { hash: 'l', at: 't1' }
    const remote = { etag: 'r', at: 't2' }
    getProjectState.mockResolvedValue({ lastConflict: { path, versions: { local, remote } } })
    expect(await ConflictResolver.getConflictingVersions(projectId, path)).toEqual({ local, remote })
  })
})

describe('ConflictResolver.resolve', () => {
  it('rejects an invalid choice before touching state', async () => {
    const err = await rejection(ConflictResolver.resolve('u1', projectId, path, 'sideways'))
    expect(String(err?.message)).toMatch(/Invalid choice/)
    expect(getProjectState).not.toHaveBeenCalled()
  })

  it('throws ConflictNotFoundError when no conflict exists anywhere', async () => {
    expect(
      await rejection(ConflictResolver.resolve('u1', projectId, path, 'local'))
    ).toBeInstanceOf(ConflictResolver.ConflictNotFoundError)
    expect(syncResolve).not.toHaveBeenCalled()
    expect(updateProjectState).not.toHaveBeenCalled()
  })

  it('maps the choice onto the sync call and clears state with separate operators', async () => {
    getProjectState.mockResolvedValue({ lastConflict: { path } })
    const result = await ConflictResolver.resolve('u1', projectId, path, 'local')
    expect(result).toEqual({ success: true, choice: 'local', path })
    expect(syncResolve).toHaveBeenCalledWith('u1', projectId, path, 'keep-local')
    expect(updateProjectState).toHaveBeenCalledOnce()
    const [updateId, update] = updateProjectState.mock.calls[0]
    expect(updateId).toBe(projectId)
    expect(update.$set).toMatchObject({ mergeStatus: 'clean', resolvedChoice: 'local' })
    expect(update.$unset).toHaveProperty('lastConflict')
    // separate operators, never $unset nested inside $set
    expect(update.$set).not.toHaveProperty('$unset')
  })

  it('maps the remote choice too', async () => {
    getProjectState.mockResolvedValue({ lastConflict: { path } })
    await ConflictResolver.resolve('u1', projectId, path, 'remote')
    expect(syncResolve).toHaveBeenCalledWith('u1', projectId, path, 'keep-remote')
  })

  it('finds the conflict on the credentials document when project state is empty', async () => {
    getProjectState.mockResolvedValue(null)
    credGet.mockResolvedValue({ lastConflict: { path } })
    const result = await ConflictResolver.resolve('u1', projectId, path, 'remote')
    expect(result.success).toBe(true)
    expect(credGet).toHaveBeenCalledWith('u1')
  })

  it('does NOT clear state when the sync work fails', async () => {
    getProjectState.mockResolvedValue({ lastConflict: { path } })
    syncResolve.mockRejectedValue(new Error('webdav exploded'))
    const err = await rejection(ConflictResolver.resolve('u1', projectId, path, 'local'))
    expect(String(err?.message || err?.tag)).toMatch(/webdav exploded|Failed to resolve conflict/)
    expect(updateProjectState).not.toHaveBeenCalled()
  })

  it('does not fetch credentials for an anonymous resolution', async () => {
    getProjectState.mockResolvedValue({ lastConflict: { path } })
    await ConflictResolver.resolve(null, projectId, path, 'local')
    expect(credGet).not.toHaveBeenCalled()
  })
})

describe('WebdavPaths.remotePath', () => {
  it('joins root, project and file path', () => {
    expect(remotePath('/Nextcloud/Overleaf', 'my-project', '/report.tex')).toBe(
      '/Nextcloud/Overleaf/my-project/report.tex'
    )
  })

  it('defaults the file path to the project root (trailing slash included)', () => {
    expect(remotePath('/root', 'proj')).toBe('/root/proj/')
  })

  it('collapses duplicated slashes from any combination of parts', () => {
    expect(remotePath('/root/', '/proj/', '//file.tex')).toBe('/root/proj/file.tex')
    expect(remotePath('', 'proj', '/f.tex')).toBe('/proj/f.tex')
  })
})
