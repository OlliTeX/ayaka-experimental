import { expect } from 'chai'
import {
  Change,
  AddFileOperation,
  EditFileOperation,
  TextOperation,
  File,
} from '@overleaf/editor-core'
import cleanup from './support/cleanup.js'
import * as fixtures from './support/fixtures.js'
import * as chunkStore from '../../../../storage/lib/chunk_store/index.ts'
import { getState } from '../../../../storage/lib/chunk_store/redis.ts'
import { setupProjectState } from './support/redis.js'
import { runScript } from './support/runscript.js'
import persistChanges from '../../../../storage/lib/persist_changes.ts'

const SCRIPT_PATH = 'storage/scripts/flush_all.mjs'

describe('flush_all script', function () {
  beforeEach(cleanup.everything)
  beforeEach(fixtures.create)

  async function setupProjectWithPersistedVersion1() {
    const projectId = await chunkStore.initializeProject()
    const farFuture = new Date(Date.now() + 7 * 24 * 3600 * 1000)
    const content = 'Initial content.'
    await persistChanges(
      projectId,
      [
        new Change(
          [new AddFileOperation('main.tex', File.fromString(content))],
          new Date(Date.now() - 30_000),
          []
        ),
      ],
      { minChangeTimestamp: farFuture, maxChangeTimestamp: farFuture },
      0
    )
    return { projectId, content }
  }

  describe('when the buffer has changes that are not persisted', function () {
    let projectId, result
    beforeEach(async function () {
      let content
      ;({ projectId, content } = await setupProjectWithPersistedVersion1())
      const notPersistedChange = new Change(
        [
          new EditFileOperation(
            'main.tex',
            new TextOperation().retain(content.length).insert(' More.')
          ),
        ],
        new Date(Date.now() - 20_000),
        []
      )
      await setupProjectState(projectId, {
        headVersion: 2,
        persistedVersion: 1,
        changes: [notPersistedChange],
        expireTimeFuture: true,
      })
      result = await runScript(SCRIPT_PATH)
    })

    it('should exit successfully', function () {
      expect(result.status, result.stderr).to.equal(0)
    })

    it('should persist the changes', async function () {
      const chunk = await chunkStore.loadLatest(projectId, {
        persistedOnly: true,
      })
      expect(chunk.getEndVersion()).to.equal(2)
    })

    it('should remove the project from the buffer', async function () {
      const state = await getState(projectId)
      expect(state.headVersion).to.be.null
    })
  })

  describe('when the changes in the buffer are already persisted', function () {
    let projectId, result
    beforeEach(async function () {
      ;({ projectId } = await setupProjectWithPersistedVersion1())
      await setupProjectState(projectId, {
        headVersion: 1,
        persistedVersion: 1,
        expireTimeFuture: true,
      })
      result = await runScript(SCRIPT_PATH)
    })

    it('should exit successfully', function () {
      expect(result.status, result.stderr).to.equal(0)
    })

    it('should remove the project from the buffer', async function () {
      const state = await getState(projectId)
      expect(state.headVersion).to.be.null
    })
  })
})
