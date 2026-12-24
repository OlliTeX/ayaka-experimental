import { expect } from 'chai'
import {
  Change,
  File,
  Operation,
  Origin,
  EDITOR_ORIGIN_KIND,
} from '@overleaf/editor-core'
import * as chunkStore from '../../../../storage/lib/chunk_store/index.ts'
import { BlobStore } from '../../../../storage/lib/blob_store/index.ts'
import persistChanges from '../../../../storage/lib/persist_changes.ts'
import cleanup from './support/cleanup.js'
import * as fixtures from './support/fixtures.js'

const CLIENT_A = '3f2504e0-4f89-41d3-9a0c-0305e82c3301'
const CLIENT_B = '9c858901-8a57-4791-81fe-4c455b099bc9'

describe('historyClientId trimming when a chunk is written', function () {
  let projectId
  let blobHash
  let limitsToPersistImmediately

  before(function () {
    const farFuture = new Date()
    farFuture.setTime(farFuture.getTime() + 7 * 24 * 3600 * 1000)
    limitsToPersistImmediately = {
      minChangeTimestamp: farFuture,
      maxChangeTimestamp: farFuture,
      maxChunkChanges: 100,
    }
  })

  beforeEach(cleanup.everything)
  beforeEach(fixtures.create)

  beforeEach(async function () {
    projectId = fixtures.docs.uninitializedProject.id
    await chunkStore.initializeProject(projectId)
    const blob = await new BlobStore(projectId).putString('content')
    blobHash = blob.getHash()
  })

  function change(pathname, { historyClientId, timestamp } = {}) {
    return new Change(
      [Operation.addFile(pathname, File.fromHash(blobHash))],
      new Date(timestamp || '2025-01-02T03:04:05.678Z'),
      [],
      historyClientId
        ? new Origin(EDITOR_ORIGIN_KIND, historyClientId)
        : new Origin('dropbox')
    )
  }

  async function persist(changes, endVersion) {
    await persistChanges(
      projectId,
      changes,
      limitsToPersistImmediately,
      endVersion
    )
  }

  async function readStoredOrigins() {
    const { changes } = await chunkStore.getChangesSinceVersion(projectId, 0)
    return changes.map(c => c.toRaw().origin)
  }

  it('keeps the id on the latest change of each client and strips the rest', async function () {
    await persist(
      [
        change('a1.tex', { historyClientId: CLIENT_A }),
        change('b1.tex', { historyClientId: CLIENT_B }),
        change('a2.tex', { historyClientId: CLIENT_A }),
        change('b2.tex', { historyClientId: CLIENT_B }),
      ],
      0
    )

    expect(await readStoredOrigins()).to.deep.equal([
      { kind: EDITOR_ORIGIN_KIND },
      { kind: EDITOR_ORIGIN_KIND },
      { kind: EDITOR_ORIGIN_KIND, historyClientId: CLIENT_A },
      { kind: EDITOR_ORIGIN_KIND, historyClientId: CLIENT_B },
    ])
  })

  it('moves the id forward when a later write extends the chunk', async function () {
    await persist([change('a1.tex', { historyClientId: CLIENT_A })], 0)

    expect(await readStoredOrigins()).to.deep.equal([
      { kind: EDITOR_ORIGIN_KIND, historyClientId: CLIENT_A },
    ])

    await persist(
      [
        change('a2.tex', {
          historyClientId: CLIENT_A,
          timestamp: '2025-01-02T03:05:00.000Z',
        }),
      ],
      1
    )

    expect(await readStoredOrigins()).to.deep.equal([
      { kind: EDITOR_ORIGIN_KIND },
      { kind: EDITOR_ORIGIN_KIND, historyClientId: CLIENT_A },
    ])
  })

  it('leaves changes from other writers untouched', async function () {
    await persist(
      [change('dropbox.tex'), change('a1.tex', { historyClientId: CLIENT_A })],
      0
    )

    expect(await readStoredOrigins()).to.deep.equal([
      { kind: 'dropbox' },
      { kind: EDITOR_ORIGIN_KIND, historyClientId: CLIENT_A },
    ])
  })

  it('reads a stripped change back without a historyClientId', async function () {
    await persist(
      [
        change('a1.tex', { historyClientId: CLIENT_A }),
        change('a2.tex', {
          historyClientId: CLIENT_A,
          timestamp: '2025-01-02T03:05:00.000Z',
        }),
      ],
      0
    )

    const { changes } = await chunkStore.getChangesSinceVersion(projectId, 0)
    const [stripped, latest] = changes

    expect(stripped.getOrigin()).to.be.an.instanceof(Origin)
    expect(stripped.getOrigin().getKind()).to.equal(EDITOR_ORIGIN_KIND)
    expect(stripped.getOrigin().getHistoryClientId()).to.be.undefined
    expect(latest.getOrigin().getKind()).to.equal(EDITOR_ORIGIN_KIND)
    expect(latest.getOrigin().getHistoryClientId()).to.equal(CLIENT_A)
  })
})
