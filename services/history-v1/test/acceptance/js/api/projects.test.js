import { expect } from 'chai'
import fs from 'node:fs'
import { Readable } from 'node:stream'
import { setTimeout } from 'node:timers/promises'
import HTTPStatus from 'http-status'
import fetch from 'node-fetch'
import sinon from 'sinon'
import cleanup from '../storage/support/cleanup.js'
import * as fixtures from '../storage/support/fixtures.js'
import * as testFiles from '../storage/support/test_files.js'
import Settings from '@overleaf/settings'
import {
  zipStore,
  BlobStore,
  loadGlobalBlobs,
  mongodb,
  persistChanges,
  persistor,
  redisBuffer,
  chunkStore,
} from '../../../../storage/index.ts'
import {
  GLOBAL_BLOBS,
  makeGlobalKey,
  makeProjectKey,
} from '../../../../storage/lib/blob_store/index.ts'
import {
  blobHashFromStream,
  blobHashFromString,
} from '@overleaf/editor-core/lib/blob_utils.js'
import { expectHttpError } from './support/expect_response.js'
import * as testServer from './support/test_server.js'
import { createEmptyProject } from './support/test_projects.js'

import {
  File,
  Snapshot,
  Change,
  AddFileOperation,
  EditFileOperation,
  StringFileData,
  TextOperation,
  Operation,
} from '@overleaf/editor-core'

import * as testProjects from './support/test_projects.js'
import { ObjectId } from 'mongodb'

describe('project controller', function () {
  beforeEach(cleanup.everything)
  beforeEach(fixtures.create)

  describe('initializeProject', function () {
    it('can initialize a new project', async function () {
      const projectId = await testProjects.createEmptyProject()
      expect(projectId).to.be.a('string')
    })
  })

  describe('POST /projects/:project_id/clone-latest', function () {
    let sourceProjectId, targetProjectId

    async function getTargetBlobHashes() {
      const blobs = await new BlobStore(targetProjectId).getProjectBlobs()
      return blobs.map(blob => blob.getHash())
    }

    beforeEach(async function () {
      sourceProjectId = await testProjects.createEmptyProject()
      targetProjectId = await testProjects.createEmptyProject(
        new ObjectId().toString()
      )
    })

    it('should clone the latest snapshot and return docEntries and fileEntries', async function () {
      const blobStore = new BlobStore(sourceProjectId)
      await blobStore.putFile(testFiles.path('graph.png'))

      const binaryFile = File.fromHash(testFiles.GRAPH_PNG_HASH)
      const textFile = new File(new StringFileData('hello world'))

      const addTextOp = new AddFileOperation('main.tex', textFile)
      const addBinaryOp = new AddFileOperation('image.png', binaryFile)
      const change = new Change([addTextOp, addBinaryOp], new Date(), [])

      const farFuture = new Date()
      farFuture.setTime(farFuture.getTime() + 7 * 24 * 3600 * 1000)
      const limits = {
        minChangeTimestamp: farFuture,
        maxChangeTimestamp: farFuture,
        maxOperations: 0,
        maxChanges: 0,
      }

      await persistChanges(sourceProjectId, [change], limits, 0)

      const url = testServer.url(
        `/api/projects/${sourceProjectId}/clone-latest`
      )
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: testServer.basicAuthHeader,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ targetProjectId }),
      })

      expect(res.status).to.equal(HTTPStatus.OK)
      const body = await res.json()

      expect(body.docEntries).to.have.lengthOf(1)
      expect(body.docEntries[0].name).to.equal('main.tex')
      expect(body.docEntries[0].path).to.equal('/main.tex')
      expect(body.docEntries[0].docLines).to.deep.equal(['hello world'])
      expect(body.docEntries[0].ranges).to.be.undefined

      const targetBlobStore = new BlobStore(targetProjectId)
      const docBlob = await targetBlobStore.getBlob(body.docEntries[0].hash)
      expect(docBlob).to.exist
      expect(await targetBlobStore.getString(docBlob.getHash())).to.equal(
        'hello world'
      )

      expect(body.fileEntries).to.have.lengthOf(1)
      expect(body.fileEntries[0].file.name).to.equal('image.png')
      expect(body.fileEntries[0].path).to.equal('/image.png')
      expect(body.fileEntries[0].file.hash).to.equal(testFiles.GRAPH_PNG_HASH)
      const targetBlob = await targetBlobStore.getBlob(testFiles.GRAPH_PNG_HASH)
      expect(targetBlob).to.exist
      expect(targetBlob.getByteLength()).to.equal(
        testFiles.GRAPH_PNG_BYTE_LENGTH
      )

      const targetChunk = await chunkStore.loadLatest(targetProjectId)
      expect(targetChunk.getEndVersion()).to.equal(1)
      const targetSnapshot = targetChunk.getSnapshot()
      targetSnapshot.applyAll(targetChunk.getChanges())
      expect(targetSnapshot.getFile('main.tex')).to.exist
      expect(targetSnapshot.getFile('image.png')).to.exist

      // Only the two blobs referenced by the cloned snapshot should exist
      // in the target project -- nothing else.
      expect(await getTargetBlobHashes()).to.have.members([
        body.docEntries[0].hash,
        testFiles.GRAPH_PNG_HASH,
      ])
    })

    it('does not re-store a file without ranges or pending edits', async function () {
      const content = 'the quick brown fox'
      const blobStore = new BlobStore(sourceProjectId)
      const contentBlob = await blobStore.putString(content)

      const file = File.fromHash(contentBlob.getHash())
      const change = new Change(
        [new AddFileOperation('main.tex', file)],
        new Date(),
        []
      )

      const farFuture = new Date(Date.now() + 7 * 24 * 3600 * 1000)
      await persistChanges(
        sourceProjectId,
        [change],
        {
          minChangeTimestamp: farFuture,
          maxChangeTimestamp: farFuture,
          maxOperations: 0,
          maxChanges: 0,
        },
        0
      )

      const putStringSpy = sinon.spy(BlobStore.prototype, 'putString')
      try {
        const res = await fetch(
          testServer.url(`/api/projects/${sourceProjectId}/clone-latest`),
          {
            method: 'POST',
            headers: {
              Authorization: testServer.basicAuthHeader,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ targetProjectId }),
          }
        )
        expect(res.status).to.equal(HTTPStatus.OK)
        const body = await res.json()

        expect(body.docEntries[0].docLines.join('\n')).to.equal(content)
        expect(body.docEntries[0].hash).to.equal(contentBlob.getHash())
        expect(await getTargetBlobHashes()).to.have.members([
          contentBlob.getHash(),
        ])

        expect(putStringSpy.called).to.equal(false)
      } finally {
        putStringSpy.restore()
      }
    })

    it('should attribute the cloned change to the given userId', async function () {
      const textFile = new File(new StringFileData('hello world'))
      const addOp = new AddFileOperation('main.tex', textFile)
      const change = new Change([addOp], new Date(), [])
      const farFuture = new Date()
      farFuture.setTime(farFuture.getTime() + 7 * 24 * 3600 * 1000)
      const limits = {
        minChangeTimestamp: farFuture,
        maxChangeTimestamp: farFuture,
        maxOperations: 0,
        maxChanges: 0,
      }
      await persistChanges(sourceProjectId, [change], limits, 0)

      const userId = new ObjectId().toString()
      const url = testServer.url(
        `/api/projects/${sourceProjectId}/clone-latest`
      )
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: testServer.basicAuthHeader,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ targetProjectId, userId }),
      })
      expect(res.status).to.equal(HTTPStatus.OK)

      const targetChunk = await chunkStore.loadLatest(targetProjectId)
      const [clonedChange] = targetChunk.getChanges()
      expect(clonedChange.getV2Authors()).to.deep.equal([userId])
      expect(clonedChange.getOrigin()?.getKind()).to.equal(
        'project-duplication'
      )
    })

    it('should leave the change unattributed when no userId is given', async function () {
      const textFile = new File(new StringFileData('hello world'))
      const addOp = new AddFileOperation('main.tex', textFile)
      const change = new Change([addOp], new Date(), [])
      const farFuture = new Date()
      farFuture.setTime(farFuture.getTime() + 7 * 24 * 3600 * 1000)
      const limits = {
        minChangeTimestamp: farFuture,
        maxChangeTimestamp: farFuture,
        maxOperations: 0,
        maxChanges: 0,
      }
      await persistChanges(sourceProjectId, [change], limits, 0)

      const url = testServer.url(
        `/api/projects/${sourceProjectId}/clone-latest`
      )
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: testServer.basicAuthHeader,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ targetProjectId }),
      })
      expect(res.status).to.equal(HTTPStatus.OK)

      const targetChunk = await chunkStore.loadLatest(targetProjectId)
      const [clonedChange] = targetChunk.getChanges()
      expect(clonedChange.getV2Authors()).to.deep.equal([])
    })

    it('clones an empty file whose blob was never stored', async function () {
      const emptyFile = File.fromRaw({
        hash: File.EMPTY_FILE_HASH,
        stringLength: 0,
      })
      const change = new Change(
        [new AddFileOperation('empty.tex', emptyFile)],
        new Date(),
        []
      )
      const farFuture = new Date(Date.now() + 7 * 24 * 3600 * 1000)
      await persistChanges(
        sourceProjectId,
        [change],
        {
          minChangeTimestamp: farFuture,
          maxChangeTimestamp: farFuture,
          maxOperations: 0,
          maxChanges: 0,
        },
        0
      )

      const res = await fetch(
        testServer.url(`/api/projects/${sourceProjectId}/clone-latest`),
        {
          method: 'POST',
          headers: {
            Authorization: testServer.basicAuthHeader,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ targetProjectId }),
        }
      )
      expect(res.status).to.equal(HTTPStatus.OK)
      const body = await res.json()
      expect(body.docEntries).to.have.lengthOf(1)
      expect(body.docEntries[0].path).to.equal('/empty.tex')
      expect(body.docEntries[0].docLines).to.deep.equal([''])
    })

    describe('with global blobs', function () {
      const globalString = 'global blob for clone-latest'
      const globalHash = blobHashFromString(globalString)
      const demotedString = 'demoted global blob for clone-latest'
      const demotedHash = blobHashFromString(demotedString)

      beforeEach(async function () {
        await mongodb.globalBlobs.insertMany([
          {
            _id: globalHash,
            byteLength: globalString.length,
            stringLength: globalString.length,
          },
          {
            _id: demotedHash,
            byteLength: demotedString.length,
            stringLength: demotedString.length,
            demoted: true,
          },
        ])
        for (const [hash, content] of [
          [globalHash, globalString],
          [demotedHash, demotedString],
        ]) {
          await persistor.sendStream(
            Settings.blobStore.globalBucket,
            makeGlobalKey(hash),
            Readable.from([content])
          )
        }
        await loadGlobalBlobs()
      })

      afterEach(function () {
        GLOBAL_BLOBS.delete(globalHash)
        GLOBAL_BLOBS.delete(demotedHash)
      })

      it('copies demoted global blobs but not active ones', async function () {
        // Demoted global blobs are stored per project when written.
        await new BlobStore(sourceProjectId).putString(demotedString)
        const change = new Change(
          [
            new AddFileOperation('global.tex', File.fromHash(globalHash)),
            new AddFileOperation('demoted.tex', File.fromHash(demotedHash)),
          ],
          new Date(),
          []
        )
        const farFuture = new Date(Date.now() + 7 * 24 * 3600 * 1000)
        await persistChanges(
          sourceProjectId,
          [change],
          {
            minChangeTimestamp: farFuture,
            maxChangeTimestamp: farFuture,
            maxOperations: 0,
            maxChanges: 0,
          },
          0
        )

        const res = await fetch(
          testServer.url(`/api/projects/${sourceProjectId}/clone-latest`),
          {
            method: 'POST',
            headers: {
              Authorization: testServer.basicAuthHeader,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ targetProjectId }),
          }
        )
        expect(res.status).to.equal(HTTPStatus.OK)
        const body = await res.json()
        expect(
          Object.fromEntries(
            body.docEntries.map(entry => [entry.path, entry.docLines])
          )
        ).to.deep.equal({
          '/global.tex': [globalString],
          '/demoted.tex': [demotedString],
        })
        expect(await getTargetBlobHashes()).to.have.members([demotedHash])
      })
    })

    describe('with a rootDocPathname', function () {
      async function cloneWithRootDoc(files, rootDocPathname) {
        const change = new Change(
          Object.entries(files).map(
            ([pathname, file]) => new AddFileOperation(pathname, file)
          ),
          new Date(),
          []
        )
        const farFuture = new Date(Date.now() + 7 * 24 * 3600 * 1000)
        await persistChanges(
          sourceProjectId,
          [change],
          {
            minChangeTimestamp: farFuture,
            maxChangeTimestamp: farFuture,
            maxOperations: 0,
            maxChanges: 0,
          },
          0
        )
        const res = await fetch(
          testServer.url(`/api/projects/${sourceProjectId}/clone-latest`),
          {
            method: 'POST',
            headers: {
              Authorization: testServer.basicAuthHeader,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ targetProjectId, rootDocPathname }),
          }
        )
        expect(res.status).to.equal(HTTPStatus.OK)
        const targetChunk = await chunkStore.loadLatest(targetProjectId)
        const targetSnapshot = targetChunk.getSnapshot()
        targetSnapshot.applyAll(targetChunk.getChanges())
        return targetSnapshot
      }

      it('flags it as the root doc when history records none', async function () {
        const targetSnapshot = await cloneWithRootDoc(
          {
            'main.tex': File.fromString('\\documentclass{article}'),
            'chapter.tex': File.fromString('chapter'),
          },
          'chapter.tex'
        )
        expect(
          targetSnapshot.getFile('chapter.tex').getMetadata()
        ).to.deep.equal({ main: true })
        expect(targetSnapshot.getFile('main.tex').getMetadata()).to.deep.equal(
          {}
        )
      })

      it('keeps the root doc history already records', async function () {
        const targetSnapshot = await cloneWithRootDoc(
          {
            'main.tex': File.fromString('\\documentclass{article}', {
              main: true,
            }),
            'chapter.tex': File.fromString('chapter'),
          },
          'chapter.tex'
        )
        expect(targetSnapshot.getFile('main.tex').getMetadata()).to.deep.equal({
          main: true,
        })
        expect(
          targetSnapshot.getFile('chapter.tex').getMetadata()
        ).to.deep.equal({})
      })

      it('does not flag a file that is not a doc', async function () {
        const blobStore = new BlobStore(sourceProjectId)
        await blobStore.putFile(testFiles.path('graph.png'))
        const targetSnapshot = await cloneWithRootDoc(
          { 'image.png': File.fromHash(testFiles.GRAPH_PNG_HASH) },
          'image.png'
        )
        expect(targetSnapshot.getPathnameWithDocFlag('main')).to.be.undefined
      })
    })

    it('should merge pending edits from redis before cloning', async function () {
      const textFile = new File(new StringFileData('initial text'))
      const addOp = new AddFileOperation('main.tex', textFile)

      const blobStore = new BlobStore(sourceProjectId)
      const rangedContentBlob = await blobStore.putString('ranged text')
      const rangesContent = JSON.stringify({
        comments: [
          {
            id: 'thread-1',
            ranges: [{ pos: 7, length: 4 }], // "text"
            resolved: false,
          },
        ],
        trackedChanges: [
          {
            range: { pos: 0, length: 7 }, // "ranged "
            tracking: {
              type: 'delete',
              userId: 'user-1',
              ts: '2024-01-01T00:00:00.000Z',
            },
          },
        ],
      })
      const rangesBlob = await blobStore.putString(rangesContent)
      const rangedFile = File.fromHash(
        rangedContentBlob.getHash(),
        rangesBlob.getHash()
      )
      const addRangedOp = new AddFileOperation('ranged.tex', rangedFile)

      const change = new Change([addOp, addRangedOp], new Date(), [])
      const farFuture = new Date()
      farFuture.setTime(farFuture.getTime() + 7 * 24 * 3600 * 1000)
      const limits = {
        minChangeTimestamp: farFuture,
        maxChangeTimestamp: farFuture,
        maxOperations: 0,
        maxChanges: 0,
      }
      await persistChanges(sourceProjectId, [change], limits, 0)

      const headChunk = await chunkStore.loadLatest(sourceProjectId, {
        persistedOnly: true,
      })
      const headSnapshot = headChunk.getSnapshot()
      headSnapshot.applyAll(headChunk.getChanges())
      expect(headSnapshot.getFile('ranged.tex').getRangesHash()).to.equal(
        rangesBlob.getHash()
      )

      const editOp = new TextOperation().retain(12).insert(' appended')
      const rangedEditOp = new TextOperation().retain(11).insert(' appended')
      const pendingChange = new Change(
        [
          new EditFileOperation('main.tex', editOp),
          new EditFileOperation('ranged.tex', rangedEditOp),
        ],
        new Date(),
        []
      )
      await redisBuffer.queueChanges(sourceProjectId, headSnapshot, 1, [
        pendingChange,
      ])

      const url = testServer.url(
        `/api/projects/${sourceProjectId}/clone-latest`
      )
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: testServer.basicAuthHeader,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ targetProjectId }),
      })

      expect(res.status).to.equal(HTTPStatus.OK)
      const body = await res.json()

      const mainEntry = body.docEntries.find(
        entry => entry.path === '/main.tex'
      )
      const rangedEntry = body.docEntries.find(
        entry => entry.path === '/ranged.tex'
      )
      expect(mainEntry.docLines).to.deep.equal(['initial text appended'])
      expect(mainEntry.ranges).to.be.undefined
      // The pending edit applies to the raw content; the tracked deletion of
      // "ranged " is filtered out afterwards.
      expect(rangedEntry.docLines).to.deep.equal(['text appended'])
      expect(rangedEntry.ranges).to.be.undefined

      expect(mainEntry.hash).to.equal(
        blobHashFromString('initial text appended')
      )
      expect(rangedEntry.hash).to.equal(blobHashFromString('text appended'))

      const targetChunk = await chunkStore.loadLatest(targetProjectId)
      const targetSnapshot = targetChunk.getSnapshot()
      targetSnapshot.applyAll(targetChunk.getChanges())
      expect(targetSnapshot.getFile('ranged.tex').getRangesHash()).to.be
        .undefined

      // Only the final (post-edit) content blobs should be present -- no
      // stale pre-edit content blob and no ranges blob.
      expect(await getTargetBlobHashes()).to.have.members([
        mainEntry.hash,
        rangedEntry.hash,
      ])
    })

    it('should return 404 if the source project does not exist', async function () {
      const fakeId = new ObjectId().toString()
      const url = testServer.url(`/api/projects/${fakeId}/clone-latest`)

      const res = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: testServer.basicAuthHeader,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ targetProjectId }),
      })

      expect(res.status).to.equal(HTTPStatus.NOT_FOUND)
      const body = await res.json()
      expect(body).to.deep.equal({ message: 'Not Found' })
    })

    it('preserves tracked changes and comments in docEntries[].ranges', async function () {
      // Content: "the quick brown fox" — 19 chars
      const content = 'the quick brown fox'
      const blobStore = new BlobStore(sourceProjectId)
      const contentBlob = await blobStore.putString(content)

      // A tracked insert on "quick" and a comment on "brown"
      const rangesContent = JSON.stringify({
        comments: [
          {
            id: 'thread-1',
            ranges: [{ pos: 10, length: 5 }], // "brown"
            resolved: false,
          },
        ],
        trackedChanges: [
          {
            range: { pos: 4, length: 5 }, // "quick"
            tracking: {
              type: 'insert',
              userId: 'user-1',
              ts: '2024-01-01T00:00:00.000Z',
            },
          },
        ],
      })
      const rangesHash = blobHashFromString(rangesContent)
      await blobStore.putString(rangesContent)

      const file = File.fromHash(contentBlob.getHash(), rangesHash)
      const change = new Change(
        [new AddFileOperation('main.tex', file)],
        new Date(),
        []
      )

      const farFuture = new Date(Date.now() + 7 * 24 * 3600 * 1000)
      await persistChanges(
        sourceProjectId,
        [change],
        {
          minChangeTimestamp: farFuture,
          maxChangeTimestamp: farFuture,
          maxOperations: 0,
          maxChanges: 0,
        },
        0
      )

      const res = await fetch(
        testServer.url(`/api/projects/${sourceProjectId}/clone-latest`),
        {
          method: 'POST',
          headers: {
            Authorization: testServer.basicAuthHeader,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ targetProjectId, cloneRanges: true }),
        }
      )
      expect(res.status).to.equal(HTTPStatus.OK)
      const body = await res.json()

      expect(body.docEntries[0].ranges.changes).to.have.lengthOf(1)
      expect(body.docEntries[0].ranges.changes[0]).to.deep.include({
        op: { p: 4, i: 'quick' },
      })
      expect(body.docEntries[0].ranges.changes[0].metadata).to.deep.equal({
        ts: '2024-01-01T00:00:00.000Z',
        user_id: 'user-1',
      })

      expect(body.docEntries[0].ranges.comments).to.have.lengthOf(1)
      expect(body.docEntries[0].ranges.comments[0].op).to.deep.include({
        p: 10,
        c: 'brown',
        t: 'thread-1',
        resolved: false,
      })

      // Sanity: ranges blob got copied too
      const targetBlob = await new BlobStore(targetProjectId).getBlob(
        rangesHash
      )
      expect(targetBlob).to.exist

      // Only the content and ranges blobs should be present -- nothing else.
      expect(await getTargetBlobHashes()).to.have.members([
        contentBlob.getHash(),
        rangesHash,
      ])
    })

    it('omits ranges when cloneRanges is not set', async function () {
      const content = 'the quick brown fox'
      const blobStore = new BlobStore(sourceProjectId)
      const contentBlob = await blobStore.putString(content)

      const rangesContent = JSON.stringify({
        comments: [],
        trackedChanges: [
          {
            range: { pos: 4, length: 5 },
            tracking: {
              type: 'insert',
              userId: 'user-1',
              ts: '2024-01-01T00:00:00.000Z',
            },
          },
        ],
      })
      const rangesHash = blobHashFromString(rangesContent)
      await blobStore.putString(rangesContent)

      const file = File.fromHash(contentBlob.getHash(), rangesHash)
      const change = new Change(
        [new AddFileOperation('main.tex', file)],
        new Date(),
        []
      )

      const farFuture = new Date(Date.now() + 7 * 24 * 3600 * 1000)
      await persistChanges(
        sourceProjectId,
        [change],
        {
          minChangeTimestamp: farFuture,
          maxChangeTimestamp: farFuture,
          maxOperations: 0,
          maxChanges: 0,
        },
        0
      )

      const res = await fetch(
        testServer.url(`/api/projects/${sourceProjectId}/clone-latest`),
        {
          method: 'POST',
          headers: {
            Authorization: testServer.basicAuthHeader,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ targetProjectId }),
        }
      )
      expect(res.status).to.equal(HTTPStatus.OK)
      const body = await res.json()

      expect(body.docEntries[0].ranges).to.be.undefined

      // No ranges blob is needed
      expect(await getTargetBlobHashes()).to.have.members([
        contentBlob.getHash(),
      ])
    })

    it('re-stores a ranged file without copying its blobs when cloneRanges is not set', async function () {
      const content = 'the quick brown fox'
      const blobStore = new BlobStore(sourceProjectId)
      const contentBlob = await blobStore.putString(content)

      const rangesContent = JSON.stringify({
        comments: [
          { id: 'thread-1', ranges: [{ pos: 10, length: 5 }], resolved: false },
        ],
        trackedChanges: [
          {
            range: { pos: 4, length: 5 },
            tracking: {
              type: 'insert',
              userId: 'user-1',
              ts: '2024-01-01T00:00:00.000Z',
            },
          },
        ],
      })
      const rangesHash = blobHashFromString(rangesContent)
      await blobStore.putString(rangesContent)

      const file = File.fromHash(contentBlob.getHash(), rangesHash)
      const change = new Change(
        [new AddFileOperation('main.tex', file)],
        new Date(),
        []
      )

      const farFuture = new Date(Date.now() + 7 * 24 * 3600 * 1000)
      await persistChanges(
        sourceProjectId,
        [change],
        {
          minChangeTimestamp: farFuture,
          maxChangeTimestamp: farFuture,
          maxOperations: 0,
          maxChanges: 0,
        },
        0
      )

      const putStringSpy = sinon.spy(BlobStore.prototype, 'putString')
      const copyBlobSpy = sinon.spy(BlobStore.prototype, 'copyBlob')
      try {
        const res = await fetch(
          testServer.url(`/api/projects/${sourceProjectId}/clone-latest`),
          {
            method: 'POST',
            headers: {
              Authorization: testServer.basicAuthHeader,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ targetProjectId }),
          }
        )
        expect(res.status).to.equal(HTTPStatus.OK)
        const body = await res.json()

        expect(body.docEntries[0].docLines.join('\n')).to.equal(content)
        expect(body.docEntries[0].hash).to.equal(contentBlob.getHash())

        expect(putStringSpy.called).to.equal(true)
        expect(putStringSpy.callCount).to.equal(1)
        expect(
          putStringSpy.getCalls().every(call => call.args[0] === content)
        ).to.equal(true)
        expect(
          putStringSpy
            .getCalls()
            .every(call => call.thisValue.projectId === targetProjectId)
        ).to.equal(true)

        const copiedHashes = copyBlobSpy
          .getCalls()
          .map(call => call.args[0].getHash())
        expect(copiedHashes).to.not.include(contentBlob.getHash())
        expect(copiedHashes).to.not.include(rangesHash)

        const targetHashes = await getTargetBlobHashes()
        expect(targetHashes).to.have.lengthOf(1)
        expect(targetHashes).to.have.members([contentBlob.getHash()])
      } finally {
        putStringSpy.restore()
        copyBlobSpy.restore()
      }
    })

    it('uploads content shared by several edited files only once', async function () {
      const placeholder = 'placeholder figure'
      const placeholderBlob = await new BlobStore(sourceProjectId).putString(
        placeholder
      )
      const pathnames = ['figure1.tikz', 'figure2.tikz', 'figure3.tikz']
      const addChange = new Change(
        pathnames.map(
          pathname =>
            new AddFileOperation(
              pathname,
              File.createLazyFromBlobs(placeholderBlob)
            )
        ),
        new Date(),
        []
      )
      const editChange = new Change(
        pathnames.map(
          pathname =>
            new EditFileOperation(
              pathname,
              new TextOperation().insert('% ').retain(placeholder.length)
            )
        ),
        new Date(),
        []
      )
      const farFuture = new Date(Date.now() + 7 * 24 * 3600 * 1000)
      await persistChanges(
        sourceProjectId,
        [addChange, editChange],
        {
          minChangeTimestamp: farFuture,
          maxChangeTimestamp: farFuture,
          maxOperations: 0,
          maxChanges: 0,
        },
        0
      )
      const editedHash = blobHashFromString(`% ${placeholder}`)

      // minio won't give us an error on a duplicate upload (but GCS does) so we need to look at the stub calls instead.
      const sendStreamStub = sinon
        .stub(persistor, 'sendStream')
        .callsFake(async (...args) => {
          await setTimeout(100)
          return await sendStreamStub.wrappedMethod.apply(persistor, args)
        })
      try {
        const res = await fetch(
          testServer.url(`/api/projects/${sourceProjectId}/clone-latest`),
          {
            method: 'POST',
            headers: {
              Authorization: testServer.basicAuthHeader,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ targetProjectId }),
          }
        )
        expect(res.status).to.equal(HTTPStatus.OK)
        const body = await res.json()
        expect(body.docEntries.map(doc => doc.hash)).to.deep.equal(
          pathnames.map(() => editedHash)
        )

        const editedKey = makeProjectKey(targetProjectId, editedHash)
        const uploadedKeys = sendStreamStub.getCalls().map(call => call.args[1])
        expect(uploadedKeys.filter(key => key === editedKey)).to.deep.equal([
          editedKey,
        ])
        expect(await getTargetBlobHashes()).to.deep.equal([editedHash])
      } finally {
        sendStreamStub.restore()
      }
    })

    it('persists the cloned file as a hash reference, not inline StringFileData, when cloneRanges is not set', async function () {
      const content = 'the quick brown fox'
      const modifiedContent = 'the quick fox'
      const blobStore = new BlobStore(sourceProjectId)
      const contentBlob = await blobStore.putString(content)

      const rangesContent = JSON.stringify({
        comments: [
          { id: 'thread-1', ranges: [{ pos: 0, length: 3 }], resolved: false },
        ],
        trackedChanges: [
          {
            range: { pos: 4, length: 5 },
            tracking: {
              type: 'insert',
              userId: 'user-1',
              ts: '2024-01-01T00:00:00.000Z',
            },
          },
          {
            range: { pos: 10, length: 6 }, // "brown "
            tracking: {
              type: 'delete',
              userId: 'user-1',
              ts: '2024-01-01T00:00:00.000Z',
            },
          },
        ],
      })
      const rangesHash = blobHashFromString(rangesContent)
      await blobStore.putString(rangesContent)

      const file = File.fromHash(contentBlob.getHash(), rangesHash)
      const change = new Change(
        [new AddFileOperation('main.tex', file)],
        new Date(),
        []
      )

      const farFuture = new Date(Date.now() + 7 * 24 * 3600 * 1000)
      await persistChanges(
        sourceProjectId,
        [change],
        {
          minChangeTimestamp: farFuture,
          maxChangeTimestamp: farFuture,
          maxOperations: 0,
          maxChanges: 0,
        },
        0
      )

      const res = await fetch(
        testServer.url(`/api/projects/${sourceProjectId}/clone-latest`),
        {
          method: 'POST',
          headers: {
            Authorization: testServer.basicAuthHeader,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ targetProjectId }),
        }
      )
      expect(res.status).to.equal(HTTPStatus.OK)

      // Read from the chunk store to avoid http lying to us.
      const targetChunk = await chunkStore.loadLatest(targetProjectId)
      const [clonedChange] = targetChunk.getChanges()
      const [addFileOp] = clonedChange.getOperations()
      const persistedFile = addFileOp.getFile()

      expect(persistedFile.data).to.not.be.an.instanceof(StringFileData)
      expect(persistedFile.getHash()).to.equal(
        blobHashFromString(modifiedContent)
      )
    })

    it('still filters a tracked deletion out of docLines when cloneRanges is not set', async function () {
      const content = 'the quick brown fox'
      const blobStore = new BlobStore(sourceProjectId)
      const contentBlob = await blobStore.putString(content)

      // A tracked deletion covering "brown " (positions 10-16)
      const rangesContent = JSON.stringify({
        comments: [],
        trackedChanges: [
          {
            range: { pos: 10, length: 6 }, // "brown "
            tracking: {
              type: 'delete',
              userId: 'user-1',
              ts: '2024-01-01T00:00:00.000Z',
            },
          },
        ],
      })
      const rangesHash = blobHashFromString(rangesContent)
      await blobStore.putString(rangesContent)

      const file = File.fromHash(contentBlob.getHash(), rangesHash)
      const change = new Change(
        [new AddFileOperation('main.tex', file)],
        new Date(),
        []
      )

      const farFuture = new Date(Date.now() + 7 * 24 * 3600 * 1000)
      await persistChanges(
        sourceProjectId,
        [change],
        {
          minChangeTimestamp: farFuture,
          maxChangeTimestamp: farFuture,
          maxOperations: 0,
          maxChanges: 0,
        },
        0
      )

      const res = await fetch(
        testServer.url(`/api/projects/${sourceProjectId}/clone-latest`),
        {
          method: 'POST',
          headers: {
            Authorization: testServer.basicAuthHeader,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ targetProjectId }),
        }
      )
      expect(res.status).to.equal(HTTPStatus.OK)
      const body = await res.json()

      // The tracked deletion must still be filtered out of the response
      expect(body.docEntries[0].docLines.join('\n')).to.equal('the quick fox')
      expect(body.docEntries[0].ranges).to.be.undefined
    })

    it('applies a tracked deletion to the content it persists into the target history when cloneRanges is not set', async function () {
      const content = 'the quick brown fox'
      const blobStore = new BlobStore(sourceProjectId)
      const contentBlob = await blobStore.putString(content)

      // A tracked deletion covering "brown " (positions 10-16)
      const rangesContent = JSON.stringify({
        comments: [],
        trackedChanges: [
          {
            range: { pos: 10, length: 6 }, // "brown "
            tracking: {
              type: 'delete',
              userId: 'user-1',
              ts: '2024-01-01T00:00:00.000Z',
            },
          },
        ],
      })
      const rangesHash = blobHashFromString(rangesContent)
      await blobStore.putString(rangesContent)

      const file = File.fromHash(contentBlob.getHash(), rangesHash)
      const change = new Change(
        [new AddFileOperation('main.tex', file)],
        new Date(),
        []
      )

      const farFuture = new Date(Date.now() + 7 * 24 * 3600 * 1000)
      await persistChanges(
        sourceProjectId,
        [change],
        {
          minChangeTimestamp: farFuture,
          maxChangeTimestamp: farFuture,
          maxOperations: 0,
          maxChanges: 0,
        },
        0
      )

      const res = await fetch(
        testServer.url(`/api/projects/${sourceProjectId}/clone-latest`),
        {
          method: 'POST',
          headers: {
            Authorization: testServer.basicAuthHeader,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ targetProjectId }),
        }
      )
      expect(res.status).to.equal(HTTPStatus.OK)
      const body = await res.json()

      // The API response is correct: the deletion is filtered out.
      expect(body.docEntries[0].docLines.join('\n')).to.equal('the quick fox')

      // Actual persisted content should match the API response.
      const targetChunk = await chunkStore.loadLatest(targetProjectId)
      const targetSnapshot = targetChunk.getSnapshot()
      targetSnapshot.applyAll(targetChunk.getChanges())
      const targetFile = targetSnapshot.getFile('main.tex')
      await targetFile.load('eager', new BlobStore(targetProjectId))

      expect(targetFile.getContent()).to.equal('the quick fox')
    })

    it('does not fail the clone when a non-editable file has a stray rangesHash', async function () {
      const blobStore = new BlobStore(sourceProjectId)
      await blobStore.putFile(testFiles.path('graph.png'))

      const rangesContent = JSON.stringify({ comments: [], trackedChanges: [] })
      const rangesHash = blobHashFromString(rangesContent)
      await blobStore.putString(rangesContent)

      const file = File.fromHash(testFiles.GRAPH_PNG_HASH, rangesHash)
      const change = new Change(
        [new AddFileOperation('graph.png', file)],
        new Date(),
        []
      )

      const farFuture = new Date(Date.now() + 7 * 24 * 3600 * 1000)
      await persistChanges(
        sourceProjectId,
        [change],
        {
          minChangeTimestamp: farFuture,
          maxChangeTimestamp: farFuture,
          maxOperations: 0,
          maxChanges: 0,
        },
        0
      )

      const res = await fetch(
        testServer.url(`/api/projects/${sourceProjectId}/clone-latest`),
        {
          method: 'POST',
          headers: {
            Authorization: testServer.basicAuthHeader,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ targetProjectId }),
        }
      )
      expect(res.status).to.equal(HTTPStatus.OK)
      const body = await res.json()

      expect(body.fileEntries).to.have.lengthOf(1)
      expect(body.fileEntries[0].file.hash).to.equal(testFiles.GRAPH_PNG_HASH)

      // The stray ranges blob should not have been copied into the target.
      expect(await getTargetBlobHashes()).to.have.members([
        testFiles.GRAPH_PNG_HASH,
      ])
    })

    it('sends raw metadata for non-editable files', async function () {
      const blobStore = new BlobStore(sourceProjectId)
      await blobStore.putFile(testFiles.path('graph.png'))

      // A linked file (has a `provider`).
      const linkedFileData = {
        provider: 'url',
        url: 'https://example.com/graph.png',
        importedAt: '2024-06-01T00:00:00.000Z',
      }
      const linkedFile = File.fromHash(
        testFiles.GRAPH_PNG_HASH,
        undefined,
        linkedFileData
      )
      // no `provider` -> this is not a linked file.
      const importedMetadata = { importedAt: '2024-05-01T00:00:00.000Z' }
      const importedFile = File.fromHash(
        testFiles.GRAPH_PNG_HASH,
        undefined,
        importedMetadata
      )
      // No metadata at all.
      const plainFile = File.fromHash(testFiles.GRAPH_PNG_HASH)

      const change = new Change(
        [
          new AddFileOperation('linked.png', linkedFile),
          new AddFileOperation('imported.png', importedFile),
          new AddFileOperation('plain.png', plainFile),
        ],
        new Date(),
        []
      )
      const farFuture = new Date(Date.now() + 7 * 24 * 3600 * 1000)
      await persistChanges(
        sourceProjectId,
        [change],
        {
          minChangeTimestamp: farFuture,
          maxChangeTimestamp: farFuture,
          maxOperations: 0,
          maxChanges: 0,
        },
        0
      )

      const res = await fetch(
        testServer.url(`/api/projects/${sourceProjectId}/clone-latest`),
        {
          method: 'POST',
          headers: {
            Authorization: testServer.basicAuthHeader,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ targetProjectId }),
        }
      )
      expect(res.status).to.equal(HTTPStatus.OK)
      const body = await res.json()

      expect(body.fileEntries).to.have.lengthOf(3)
      const linkedEntry = body.fileEntries.find(
        entry => entry.path === '/linked.png'
      )
      const importedEntry = body.fileEntries.find(
        entry => entry.path === '/imported.png'
      )
      const plainEntry = body.fileEntries.find(
        entry => entry.path === '/plain.png'
      )
      expect(linkedEntry.file.metadata).to.deep.equal(linkedFileData)
      expect(importedEntry.file.metadata).to.deep.equal(importedMetadata)
      // A file with no metadata at all should not have the field set.
      expect(plainEntry.file).to.not.have.property('metadata')

      expect(await getTargetBlobHashes()).to.have.members([
        testFiles.GRAPH_PNG_HASH,
      ])
    })

    it('classifies a linked file as a file even when its content would otherwise be an editable doc', async function () {
      const linkedFileData = {
        provider: 'url',
        url: 'https://example.com/main.tex',
        importedAt: '2024-06-01T00:00:00.000Z',
      }
      const file = File.fromString('\\documentclass{article}', linkedFileData)
      const change = new Change(
        [new AddFileOperation('main.tex', file)],
        new Date(),
        []
      )
      const farFuture = new Date(Date.now() + 7 * 24 * 3600 * 1000)
      await persistChanges(
        sourceProjectId,
        [change],
        {
          minChangeTimestamp: farFuture,
          maxChangeTimestamp: farFuture,
          maxOperations: 0,
          maxChanges: 0,
        },
        0
      )

      const res = await fetch(
        testServer.url(`/api/projects/${sourceProjectId}/clone-latest`),
        {
          method: 'POST',
          headers: {
            Authorization: testServer.basicAuthHeader,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ targetProjectId }),
        }
      )
      expect(res.status).to.equal(HTTPStatus.OK)
      const body = await res.json()

      expect(body.docEntries).to.have.lengthOf(0)
      expect(body.fileEntries).to.have.lengthOf(1)
      expect(body.fileEntries[0].file.metadata).to.deep.equal(linkedFileData)
    })

    it('classifies a non-text-extension file as a file regardless of content', async function () {
      const file = File.fromString('<svg>diagram</svg>')
      const change = new Change(
        [new AddFileOperation('diagram.svg', file)],
        new Date(),
        []
      )
      const farFuture = new Date(Date.now() + 7 * 24 * 3600 * 1000)
      await persistChanges(
        sourceProjectId,
        [change],
        {
          minChangeTimestamp: farFuture,
          maxChangeTimestamp: farFuture,
          maxOperations: 0,
          maxChanges: 0,
        },
        0
      )

      const res = await fetch(
        testServer.url(`/api/projects/${sourceProjectId}/clone-latest`),
        {
          method: 'POST',
          headers: {
            Authorization: testServer.basicAuthHeader,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ targetProjectId }),
        }
      )
      expect(res.status).to.equal(HTTPStatus.OK)
      const body = await res.json()

      expect(body.docEntries).to.have.lengthOf(0)
      expect(body.fileEntries).to.have.lengthOf(1)
      expect(body.fileEntries[0].file.name).to.equal('diagram.svg')
    })

const {
  _zipStore,
  BlobStore,
  persistChanges,
  redisBuffer,
} = require('../../../../storage')
const {
  _blobHashFromStream,
  blobHashFromString,
} = require('@overleaf/editor-core/lib/blob_utils')

    it('does not copy stale content/ranges blobs when a ranged file is edited', async function () {
      const initialContent = 'the quick brown fox'
      const blobStore = new BlobStore(sourceProjectId)
      const initialContentBlob = await blobStore.putString(initialContent)

      const initialRangesContent = JSON.stringify({
        comments: [],
        trackedChanges: [
          {
            range: { pos: 4, length: 5 }, // "quick"
            tracking: {
              type: 'insert',
              userId: 'user-1',
              ts: '2024-01-01T00:00:00.000Z',
            },
          },
        ],
      })
      const initialRangesBlob = await blobStore.putString(initialRangesContent)

      // Use a lazy (already-hydrated) file so that the add and edit
      // operations below can be applied within the same persistChanges call.
      const file = File.createLazyFromBlobs(
        initialContentBlob,
        initialRangesBlob
      )
      const addChange = new Change(
        [new AddFileOperation('main.tex', file)],
        new Date(),
        []
      )

      // Insert at the very start, shifting the tracked change and producing
      // new content/ranges that differ from the initial blobs above.
      // ("the quick brown fox" is 19 characters long.)
      const editOp = new TextOperation().insert('XX').retain(19)
      const editChange = new Change(
        [new EditFileOperation('main.tex', editOp)],
        new Date(),
        []
      )

      const farFuture = new Date(Date.now() + 7 * 24 * 3600 * 1000)
      await persistChanges(
        sourceProjectId,
        [addChange, editChange],
        {
          minChangeTimestamp: farFuture,
          maxChangeTimestamp: farFuture,
          maxOperations: 0,
          maxChanges: 0,
        },
        0
      )

      const res = await fetch(
        testServer.url(`/api/projects/${sourceProjectId}/clone-latest`),
        {
          method: 'POST',
          headers: {
            Authorization: testServer.basicAuthHeader,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ targetProjectId, cloneRanges: true }),
        }
      )
      expect(res.status).to.equal(HTTPStatus.OK)
      const body = await res.json()

      expect(body.docEntries[0].docLines.join('\n')).to.equal(
        'XXthe quick brown fox'
      )
      expect(body.docEntries[0].ranges.changes).to.have.lengthOf(1)
      expect(body.docEntries[0].ranges.changes[0]).to.deep.include({
        op: { p: 6, i: 'quick' },
      })

      const finalContentHash = blobHashFromString('XXthe quick brown fox')
      expect(body.docEntries[0].hash).to.equal(finalContentHash)

      const targetChunk = await chunkStore.loadLatest(targetProjectId)
      const targetSnapshot = targetChunk.getSnapshot()
      targetSnapshot.applyAll(targetChunk.getChanges())
      const finalRangesHash = targetSnapshot.getFile('main.tex').getRangesHash()

      // Exactly the final (post-edit) content and ranges blobs should be
      // present -- in particular, not the stale pre-edit blobs.
      expect(await getTargetBlobHashes()).to.have.members([
        finalContentHash,
        finalRangesHash,
      ])
    })

    it('does not copy stale content/ranges blobs when a ranged file is edited (cloneRanges: false)', async function () {
      const initialContent = 'the quick brown fox'
      const blobStore = new BlobStore(sourceProjectId)
      const initialContentBlob = await blobStore.putString(initialContent)

      const initialRangesContent = JSON.stringify({
        comments: [],
        trackedChanges: [
          {
            range: { pos: 4, length: 5 }, // "quick"
            tracking: {
              type: 'insert',
              userId: 'user-1',
              ts: '2024-01-01T00:00:00.000Z',
            },
          },
        ],
      })
      const initialRangesBlob = await blobStore.putString(initialRangesContent)

      // Use a lazy (already-hydrated) file so that the add and edit
      // operations below can be applied within the same persistChanges call.
      const file = File.createLazyFromBlobs(
        initialContentBlob,
        initialRangesBlob
      )
      const addChange = new Change(
        [new AddFileOperation('main.tex', file)],
        new Date(),
        []
      )

      // Insert at the very start, shifting the tracked change and producing
      // new content/ranges that differ from the initial blobs above.
      // ("the quick brown fox" is 19 characters long.)
      const editOp = new TextOperation().insert('XX').retain(19)
      const editChange = new Change(
        [new EditFileOperation('main.tex', editOp)],
        new Date(),
        []
      )

      const farFuture = new Date(Date.now() + 7 * 24 * 3600 * 1000)
      await persistChanges(
        sourceProjectId,
        [addChange, editChange],
        {
          minChangeTimestamp: farFuture,
          maxChangeTimestamp: farFuture,
          maxOperations: 0,
          maxChanges: 0,
        },
        0
      )

      const res = await fetch(
        testServer.url(`/api/projects/${sourceProjectId}/clone-latest`),
        {
          method: 'POST',
          headers: {
            Authorization: testServer.basicAuthHeader,
            'Content-Type': 'application/json',
          },
          // cloneRanges omitted/false: ranges must not appear in the
          // response, and the target project's own history has no ranges
          // blob for this file either.
          body: JSON.stringify({ targetProjectId }),
        }
      )
      expect(res.status).to.equal(HTTPStatus.OK)
      const body = await res.json()

      expect(body.docEntries[0].docLines.join('\n')).to.equal(
        'XXthe quick brown fox'
      )
      expect(body.docEntries[0].ranges).to.be.undefined

      const finalContentHash = blobHashFromString('XXthe quick brown fox')
      expect(body.docEntries[0].hash).to.equal(finalContentHash)

      const targetChunk = await chunkStore.loadLatest(targetProjectId)
      const targetSnapshot = targetChunk.getSnapshot()
      targetSnapshot.applyAll(targetChunk.getChanges())

      // The target's own history has no ranges blob for this file at all --
      // cloneRanges was false, so the edit was replayed against no ranges,
      // and there's nothing to reference.
      expect(targetSnapshot.getFile('main.tex').getRangesHash()).to.be.undefined

      // Exactly the final (post-edit) content blob should be present --
      // in particular, not the stale pre-edit content/ranges blobs, and no
      // ranges blob at all.
      expect(await getTargetBlobHashes()).to.have.members([finalContentHash])
    })

    it('preserves nested folder paths and basenames', async function () {
      const blobStore = new BlobStore(sourceProjectId)
      await blobStore.putFile(testFiles.path('graph.png'))

      const docFile = new File(new StringFileData('chapter content'))
      const binaryFile = File.fromHash(testFiles.GRAPH_PNG_HASH)

      const change = new Change(
        [
          new AddFileOperation('subdir/chapter.tex', docFile),
          new AddFileOperation('assets/img/diagram.png', binaryFile),
        ],
        new Date(),
        []
      )
      const farFuture = new Date(Date.now() + 7 * 24 * 3600 * 1000)
      await persistChanges(
        sourceProjectId,
        [change],
        {
          minChangeTimestamp: farFuture,
          maxChangeTimestamp: farFuture,
          maxOperations: 0,
          maxChanges: 0,
        },
        0
      )

      const res = await fetch(
        testServer.url(`/api/projects/${sourceProjectId}/clone-latest`),
        {
          method: 'POST',
          headers: {
            Authorization: testServer.basicAuthHeader,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ targetProjectId }),
        }
      )
      expect(res.status).to.equal(HTTPStatus.OK)
      const body = await res.json()

      expect(body.docEntries[0].path).to.equal('/subdir/chapter.tex')
      expect(body.docEntries[0].name).to.equal('chapter.tex')

      expect(body.fileEntries[0].path).to.equal('/assets/img/diagram.png')
      expect(body.fileEntries[0].file.name).to.equal('diagram.png')

      expect(await getTargetBlobHashes()).to.have.members([
        body.docEntries[0].hash,
        testFiles.GRAPH_PNG_HASH,
      ])
    })

    it('correctly clones a project whose history spans multiple chunks', async function () {
      const farFuture = new Date(Date.now() + 7 * 24 * 3600 * 1000)
      const limits = {
        minChangeTimestamp: farFuture,
        maxChangeTimestamp: farFuture,
        maxChunkChanges: 5,
      }

      const blobStore = new BlobStore(sourceProjectId)
      await blobStore.putFile(testFiles.path('graph.png'))

      // This binary file's blob should survive across multiple chunks.
      const binaryFile = File.fromHash(testFiles.GRAPH_PNG_HASH)

      // This text file will be edited across chunks.
      const initialContent = 'the quick brown fox'
      const initialRangesContent = JSON.stringify({
        comments: [],
        trackedChanges: [
          {
            range: { pos: 4, length: 5 }, // "quick"
            tracking: {
              type: 'insert',
              userId: 'user-1',
              ts: '2024-01-01T00:00:00.000Z',
            },
          },
        ],
      })
      const initialContentBlob = await blobStore.putString(initialContent)
      const initialRangesBlob = await blobStore.putString(initialRangesContent)
      const rangedFile = File.createLazyFromBlobs(
        initialContentBlob,
        initialRangesBlob
      )

      const changes = [
        new Change(
          [
            new AddFileOperation('image.png', binaryFile),
            new AddFileOperation('main.tex', rangedFile),
          ],
          new Date(),
          []
        ),
      ]

      // Enough edits to force several chunk rollovers
      for (let i = 0; i < 12; i++) {
        const editOp = new TextOperation().insert('x').retain(19 + i)
        changes.push(
          new Change(
            [new EditFileOperation('main.tex', editOp)],
            new Date(),
            []
          )
        )
      }

      await persistChanges(sourceProjectId, changes, limits, 0)

      const latestChunk = await chunkStore.loadLatest(sourceProjectId)
      expect(latestChunk.getStartVersion()).to.be.greaterThan(0)

      const res = await fetch(
        testServer.url(`/api/projects/${sourceProjectId}/clone-latest`),
        {
          method: 'POST',
          headers: {
            Authorization: testServer.basicAuthHeader,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ targetProjectId, cloneRanges: true }),
        }
      )
      expect(res.status).to.equal(HTTPStatus.OK)
      const body = await res.json()

      const mainEntry = body.docEntries.find(
        entry => entry.path === '/main.tex'
      )
      expect(mainEntry.docLines.join('\n')).to.equal(
        'xxxxxxxxxxxxthe quick brown fox'
      )
      expect(mainEntry.ranges.changes).to.have.lengthOf(1)

      const imageEntry = body.fileEntries.find(
        entry => entry.path === '/image.png'
      )
      expect(imageEntry.file.hash).to.equal(testFiles.GRAPH_PNG_HASH)

      const targetChunk = await chunkStore.loadLatest(targetProjectId)
      const targetSnapshot = targetChunk.getSnapshot()
      targetSnapshot.applyAll(targetChunk.getChanges())
      const finalRangesHash = targetSnapshot.getFile('main.tex').getRangesHash()

      // No earlier versions of files should persist into the final output.
      expect(await getTargetBlobHashes()).to.have.members([
        mainEntry.hash,
        finalRangesHash,
        testFiles.GRAPH_PNG_HASH,
      ])
    })
  })

  describe('createZip', function () {
    let importSnapshot
    let createZip

    before(function () {
      importSnapshot =
        testServer.basicAuthClient.apis.ProjectImport.importSnapshot1
      createZip = testServer.basicAuthClient.apis.Project.createZip
    })

    beforeEach(function () {
      // Don't start the work in the background in this test --- it is flaky.
      sinon.stub(zipStore, 'storeZip').resolves()
    })
    afterEach(function () {
      zipStore.storeZip.restore()
    })

    it('creates a URL to a zip file', async function () {
      // Create a test blob.
      const testProjectId = fixtures.docs.uninitializedProject.id
      const response = await fetch(
        testServer.url(
          `/api/projects/${testProjectId}/blobs/${testFiles.HELLO_TXT_HASH}`
        ),
        {
          method: 'PUT',
          body: fs.createReadStream(testFiles.path('hello.txt')),
          headers: {
            Authorization: testServer.basicAuthHeader,
          },
        }
      )
      expect(response.ok).to.be.true

      // Import a project with the test blob.
      const testFilePathname = 'hello.txt'
      const testSnapshot = new Snapshot()
      testSnapshot.addFile(
        testFilePathname,
        File.fromHash(testFiles.HELLO_TXT_HASH)
      )

      const importResponse = await importSnapshot({
        project_id: testProjectId,
        snapshot: testSnapshot.toRaw(),
      })
      expect(importResponse.obj.projectId).to.equal(testProjectId)

      const createZipResponse = await createZip({
        project_id: testProjectId,
        version: 0,
      })
      expect(createZipResponse.status).to.equal(HTTPStatus.OK)
      const zipInfo = createZipResponse.obj
      expect(zipInfo.zipUrl).to.match(
        /^http:\/\/gcs:9090\/download\/storage\/v1\/b\/overleaf-test-zips/
      )
      expect(zipStore.storeZip.calledOnce).to.be.true
    })
  })

  describe('getLatestZip', function () {
    it('returns a zip of the latest snapshot', async function () {
      const projectId = fixtures.docs.uninitializedProject.id

      const uploadResponse = await fetch(
        testServer.url(
          `/api/projects/${projectId}/blobs/${testFiles.HELLO_TXT_HASH}`
        ),
        {
          method: 'PUT',
          body: fs.createReadStream(testFiles.path('hello.txt')),
          headers: { Authorization: testServer.basicAuthHeader },
        }
      )
      expect(uploadResponse.ok).to.be.true

      const snapshot = new Snapshot()
      snapshot.addFile('hello.txt', File.fromHash(testFiles.HELLO_TXT_HASH))
      const importResponse =
        await testServer.basicAuthClient.apis.ProjectImport.importSnapshot1({
          project_id: projectId,
          snapshot: snapshot.toRaw(),
        })
      expect(importResponse.obj.projectId).to.equal(projectId)

      const downloadClient =
        await testServer.createClientForDownloadZip(projectId)
      const zipResponse = await downloadClient.apis.Project.getLatestZip({
        project_id: projectId,
      })
      expect(zipResponse.status).to.equal(HTTPStatus.OK)
      expect(zipResponse.headers['x-history-version']).to.equal('0')
      expect(zipResponse.headers['content-type']).to.equal(
        'application/octet-stream'
      )
      expect(zipResponse.headers['content-disposition']).to.equal(
        'attachment; filename=project.zip'
      )

      const testFile = File.fromHash(testFiles.HELLO_TXT_HASH)
      const testChange = new Change(
        [Operation.addFile('main.tex', testFile)],
        new Date()
      )
      const importchangesResponse =
        await testServer.basicAuthClient.apis.ProjectImport.importChanges1({
          project_id: projectId,
          end_version: 0,
          changes: [testChange.toRaw()],
        })
      expect(importchangesResponse.status).to.equal(HTTPStatus.CREATED)
      expect(importchangesResponse.obj).to.deep.equal({ resyncNeeded: false })

      const zipResponse2 = await downloadClient.apis.Project.getLatestZip({
        project_id: projectId,
      })
      expect(zipResponse2.status).to.equal(HTTPStatus.OK)
      expect(zipResponse2.headers['x-history-version']).to.equal('1')
    })

    it('returns 404 for an unknown project', async function () {
      const unknownProjectId = new ObjectId().toString()
      const downloadClient =
        await testServer.createClientForDownloadZip(unknownProjectId)
      await expectHttpError(
        downloadClient.apis.Project.getLatestZip({
          project_id: unknownProjectId,
        }),
        HTTPStatus.NOT_FOUND
      )
    })
  })

  describe('blob stats', function () {
    let populatedPostgresProjectId,
      populatedMongoProjectId,
      emptyPostgresProjectId,
      emptyMongoProjectId

    async function populateProject(projectId) {
      const files = {
        [testFiles.GRAPH_PNG_HASH]: testFiles.path('graph.png'),
        [testFiles.HELLO_TXT_HASH]: testFiles.path('hello.txt'),
      }
      for (const [hash, path] of Object.entries(files)) {
        const response = await fetch(
          testServer.url(`/api/projects/${projectId}/blobs/${hash}`),
          {
            method: 'PUT',
            body: fs.createReadStream(path),
            headers: {
              Authorization: testServer.basicAuthHeader,
            },
          }
        )
        expect(response.status).to.equal(201)
      }
    }

    beforeEach(async function () {
      emptyPostgresProjectId = await testProjects.createEmptyProject()
      emptyMongoProjectId = await testProjects.createEmptyProject(
        new ObjectId().toString()
      )

      populatedPostgresProjectId = await testProjects.createEmptyProject()
      await populateProject(populatedPostgresProjectId)
      populatedMongoProjectId = await testProjects.createEmptyProject(
        new ObjectId().toString()
      )
      await populateProject(populatedMongoProjectId)
    })

    describe('getProjectBlobsStats', function () {
      it('handles empty postgres project', async function () {
        const { body } =
          await testServer.basicAuthClient.apis.Project.getProjectBlobsStats({
            body: { projectIds: [emptyPostgresProjectId] },
          })
        expect(body).to.deep.equal([
          {
            projectId: emptyPostgresProjectId,
            textBlobBytes: 0,
            binaryBlobBytes: 0,
            totalBytes: 0,
            nTextBlobs: 0,
            nBinaryBlobs: 0,
          },
        ])
      })
      it('handles populated postgres project', async function () {
        const { body } =
          await testServer.basicAuthClient.apis.Project.getProjectBlobsStats({
            body: { projectIds: [populatedPostgresProjectId] },
          })
        expect(body).to.deep.equal([
          {
            projectId: populatedPostgresProjectId,
            textBlobBytes: testFiles.HELLO_TXT_BYTE_LENGTH,
            binaryBlobBytes: testFiles.GRAPH_PNG_BYTE_LENGTH,
            totalBytes:
              testFiles.HELLO_TXT_BYTE_LENGTH + testFiles.GRAPH_PNG_BYTE_LENGTH,
            nTextBlobs: 1,
            nBinaryBlobs: 1,
          },
        ])
      })

      it('handles empty mongo project', async function () {
        const { body } =
          await testServer.basicAuthClient.apis.Project.getProjectBlobsStats({
            body: { projectIds: [emptyMongoProjectId] },
          })
        expect(body).to.deep.equal([
          {
            projectId: emptyMongoProjectId,
            textBlobBytes: 0,
            binaryBlobBytes: 0,
            totalBytes: 0,
            nTextBlobs: 0,
            nBinaryBlobs: 0,
          },
        ])
      })
      it('handles populated mongo project', async function () {
        const { body } =
          await testServer.basicAuthClient.apis.Project.getProjectBlobsStats({
            body: { projectIds: [populatedMongoProjectId] },
          })
        expect(body).to.deep.equal([
          {
            projectId: populatedMongoProjectId,
            textBlobBytes: testFiles.HELLO_TXT_BYTE_LENGTH,
            binaryBlobBytes: testFiles.GRAPH_PNG_BYTE_LENGTH,
            totalBytes:
              testFiles.HELLO_TXT_BYTE_LENGTH + testFiles.GRAPH_PNG_BYTE_LENGTH,
            nTextBlobs: 1,
            nBinaryBlobs: 1,
          },
        ])
      })

      it('handles batch of projects', async function () {
        const { body } =
          await testServer.basicAuthClient.apis.Project.getProjectBlobsStats({
            body: {
              projectIds: [
                populatedPostgresProjectId,
                populatedMongoProjectId,
                emptyPostgresProjectId,
                emptyMongoProjectId,
              ],
            },
          })
        expect(body).to.deep.equal([
          {
            projectId: populatedPostgresProjectId,
            textBlobBytes: testFiles.HELLO_TXT_BYTE_LENGTH,
            binaryBlobBytes: testFiles.GRAPH_PNG_BYTE_LENGTH,
            totalBytes:
              testFiles.HELLO_TXT_BYTE_LENGTH + testFiles.GRAPH_PNG_BYTE_LENGTH,
            nTextBlobs: 1,
            nBinaryBlobs: 1,
          },
          {
            projectId: populatedMongoProjectId,
            textBlobBytes: testFiles.HELLO_TXT_BYTE_LENGTH,
            binaryBlobBytes: testFiles.GRAPH_PNG_BYTE_LENGTH,
            totalBytes:
              testFiles.HELLO_TXT_BYTE_LENGTH + testFiles.GRAPH_PNG_BYTE_LENGTH,
            nTextBlobs: 1,
            nBinaryBlobs: 1,
          },
          {
            projectId: emptyPostgresProjectId,
            textBlobBytes: 0,
            binaryBlobBytes: 0,
            totalBytes: 0,
            nTextBlobs: 0,
            nBinaryBlobs: 0,
          },
          {
            projectId: emptyMongoProjectId,
            textBlobBytes: 0,
            binaryBlobBytes: 0,
            totalBytes: 0,
            nTextBlobs: 0,
            nBinaryBlobs: 0,
          },
        ])
      })
    })

    describe('getBlobStats', function () {
      it('handles empty list of hashes', async function () {
        const { body } =
          await testServer.basicAuthClient.apis.Project.getBlobStats({
            project_id: populatedPostgresProjectId,
            body: { blobHashes: [] },
          })
        expect(body).to.deep.equal({
          projectId: populatedPostgresProjectId,
          textBlobBytes: 0,
          binaryBlobBytes: 0,
          totalBytes: 0,
          nTextBlobs: 0,
          nBinaryBlobs: 0,
        })
      })

      it('handles a mix of text and binary blobs', async function () {
        const { body } =
          await testServer.basicAuthClient.apis.Project.getBlobStats({
            project_id: populatedPostgresProjectId,
            body: {
              blobHashes: [testFiles.HELLO_TXT_HASH, testFiles.GRAPH_PNG_HASH],
            },
          })
        expect(body).to.deep.equal({
          projectId: populatedPostgresProjectId,
          textBlobBytes: testFiles.HELLO_TXT_BYTE_LENGTH,
          binaryBlobBytes: testFiles.GRAPH_PNG_BYTE_LENGTH,
          totalBytes:
            testFiles.HELLO_TXT_BYTE_LENGTH + testFiles.GRAPH_PNG_BYTE_LENGTH,
          nTextBlobs: 1,
          nBinaryBlobs: 1,
        })
      })

      it('handles only text blobs', async function () {
        const { body } =
          await testServer.basicAuthClient.apis.Project.getBlobStats({
            project_id: populatedPostgresProjectId,
            body: {
              blobHashes: [testFiles.HELLO_TXT_HASH],
            },
          })
        expect(body).to.deep.equal({
          projectId: populatedPostgresProjectId,
          textBlobBytes: testFiles.HELLO_TXT_BYTE_LENGTH,
          binaryBlobBytes: 0,
          totalBytes: testFiles.HELLO_TXT_BYTE_LENGTH,
          nTextBlobs: 1,
          nBinaryBlobs: 0,
        })
      })

      it('handles only binary blobs', async function () {
        const { body } =
          await testServer.basicAuthClient.apis.Project.getBlobStats({
            project_id: populatedPostgresProjectId,
            body: {
              blobHashes: [testFiles.GRAPH_PNG_HASH],
            },
          })
        expect(body).to.deep.equal({
          projectId: populatedPostgresProjectId,
          textBlobBytes: 0,
          binaryBlobBytes: testFiles.GRAPH_PNG_BYTE_LENGTH,
          totalBytes: testFiles.GRAPH_PNG_BYTE_LENGTH,
          nTextBlobs: 0,
          nBinaryBlobs: 1,
        })
      })

      it('handles non-existent blobs', async function () {
        const { body } =
          await testServer.basicAuthClient.apis.Project.getBlobStats({
            project_id: populatedPostgresProjectId,
            body: {
              blobHashes: [testFiles.STRING_AB_HASH],
            },
          })
        expect(body).to.deep.equal({
          projectId: populatedPostgresProjectId,
          textBlobBytes: 0,
          binaryBlobBytes: 0,
          totalBytes: 0,
          nTextBlobs: 0,
          nBinaryBlobs: 0,
        })
      })

      it('throws an error for bad hashes', async function () {
        await expectHttpError(
          testServer.basicAuthClient.apis.Project.getBlobStats({
            project_id: populatedPostgresProjectId,
            body: {
              blobHashes: ['non-existent-hash'],
            },
          }),
          HTTPStatus.UNPROCESSABLE_ENTITY
        )
      })

      it('handles a request with a large number of blobs', async function () {
        const projectId = await testProjects.createEmptyProject()
        const blobHashes = []
        let expectedTextBytes = 0
        let expectedBinaryBytes = 0
        const nTextBlobs = 10
        const nBinaryBlobs = 10

        for (let i = 0; i < nTextBlobs; i++) {
          const content = `text blob ${i}`
          const hash = blobHashFromString(content)
          blobHashes.push(hash)
          expectedTextBytes += content.length
          const res = await fetch(
            testServer.url(`/api/projects/${projectId}/blobs/${hash}`),
            {
              method: 'PUT',
              body: content,
              headers: { Authorization: testServer.basicAuthHeader },
            }
          )
          expect(res.status).to.equal(HTTPStatus.CREATED)
        }

        for (let i = 0; i < nBinaryBlobs; i++) {
          const content = Buffer.from([0, i, i + 1, i + 2])
          const hash = await blobHashFromStream(
            content.length,
            Readable.from(content)
          )
          blobHashes.push(hash)
          expectedBinaryBytes += content.length
          const res = await fetch(
            testServer.url(`/api/projects/${projectId}/blobs/${hash}`),
            {
              method: 'PUT',
              body: content,
              headers: {
                Authorization: testServer.basicAuthHeader,
                'Content-Type': 'application/octet-stream',
              },
            }
          )
          expect(res.status).to.equal(HTTPStatus.CREATED)
        }

        const { body } =
          await testServer.basicAuthClient.apis.Project.getBlobStats({
            project_id: projectId,
            body: { blobHashes },
          })

        expect(body).to.deep.equal({
          projectId,
          textBlobBytes: expectedTextBytes,
          binaryBlobBytes: expectedBinaryBytes,
          totalBytes: expectedTextBytes + expectedBinaryBytes,
          nTextBlobs,
          nBinaryBlobs,
        })
      })
    })
  })

   
  describe.skip('getLatestContent', function () {
    // TODO: remove this endpoint entirely, see
    // https://github.com/overleaf/write_latex/pull/5120#discussion_r244291862
  })

  describe('project with changes', function () {
    let projectId

    beforeEach(async function () {
      // used to provide a limit which forces us to persist all of the changes.
      const farFuture = new Date()
      farFuture.setTime(farFuture.getTime() + 7 * 24 * 3600 * 1000)
      const limits = {
        minChangeTimestamp: farFuture,
        maxChangeTimestamp: farFuture,
      }
      const changes = [
        new Change(
          [new AddFileOperation('test.tex', File.fromString('ab'))],
          new Date(),
          []
        ),
        new Change(
          [new AddFileOperation('other.tex', File.fromString('hello'))],
          new Date(),
          []
        ),
      ]

      projectId = await createEmptyProject()
      await persistChanges(projectId, changes, limits, 0)
    })

    describe('getLatestHashedContent', function () {
      it('returns a snapshot', async function () {
        const response =
          await testServer.basicAuthClient.apis.Project.getLatestHashedContent({
            project_id: projectId,
          })
        expect(response.status).to.equal(HTTPStatus.OK)
        const snapshot = Snapshot.fromRaw(response.obj)
        expect(snapshot.countFiles()).to.equal(2)
        expect(snapshot.getFile('test.tex').getHash()).to.equal(
          testFiles.STRING_AB_HASH
        )
      })
    })

    describe('getChanges', function () {
      it('returns all changes when not given a limit', async function () {
        const response =
          await testServer.basicAuthClient.apis.Project.getChanges({
            project_id: projectId,
          })
        expect(response.status).to.equal(HTTPStatus.OK)
        const { changes, hasMore } = response.obj
        expect(changes.length).to.equal(2)
        const filenames = changes
          .flatMap(change => change.operations)
          .map(operation => operation.pathname)
        expect(filenames).to.deep.equal(['test.tex', 'other.tex'])
        expect(hasMore).to.be.false
      })

      it('returns only requested changes', async function () {
        const response =
          await testServer.basicAuthClient.apis.Project.getChanges({
            project_id: projectId,
            since: 1,
          })
        expect(response.status).to.equal(HTTPStatus.OK)
        const { changes, hasMore } = response.obj
        expect(changes.length).to.equal(1)
        const filenames = changes
          .flatMap(change => change.operations)
          .map(operation => operation.pathname)
        expect(filenames).to.deep.equal(['other.tex'])
        expect(hasMore).to.be.false
      })

      it('rejects negative versions', async function () {
        await expect(
          testServer.basicAuthClient.apis.Project.getChanges({
            project_id: projectId,
            since: -1,
          })
        ).to.be.rejectedWith('request failed with status 400')
      })

      it('rejects out of bounds versions', async function () {
        await expect(
          testServer.basicAuthClient.apis.Project.getChanges({
            project_id: projectId,
            since: 20,
          })
        ).to.be.rejectedWith('request failed with status 400')
      })
    })

    describe('getChangesInCurrentChunk', function () {
      it('returns every change when the project has only one chunk', async function () {
        const response =
          await testServer.basicAuthClient.apis.Project.getChangesInCurrentChunk(
            { project_id: projectId, since: 0 }
          )
        expect(response.status).to.equal(HTTPStatus.OK)
        const filenames = response.obj.changes
          .flatMap(change => change.operations)
          .map(operation => operation.pathname)
        expect(filenames).to.deep.equal(['test.tex', 'other.tex'])
      })

      it('returns only requested changes', async function () {
        const response =
          await testServer.basicAuthClient.apis.Project.getChangesInCurrentChunk(
            { project_id: projectId, since: 1 }
          )
        expect(response.status).to.equal(HTTPStatus.OK)
        const filenames = response.obj.changes
          .flatMap(change => change.operations)
          .map(operation => operation.pathname)
        expect(filenames).to.deep.equal(['other.tex'])
      })

      it('returns changes that are still in the redis buffer', async function () {
        const blobStore = new BlobStore(projectId)
        const blob = await blobStore.putString('buffered')
        const change = new Change(
          [
            new AddFileOperation(
              'buffered.tex',
              File.createLazyFromBlobs(blob)
            ),
          ],
          new Date(),
          []
        )
        await redisBuffer.queueChanges(projectId, new Snapshot(), 2, [change])

        const response =
          await testServer.basicAuthClient.apis.Project.getChangesInCurrentChunk(
            { project_id: projectId, since: 2 }
          )
        expect(response.status).to.equal(HTTPStatus.OK)
        const filenames = response.obj.changes
          .flatMap(change => change.operations)
          .map(operation => operation.pathname)
        expect(filenames).to.deep.equal(['buffered.tex'])
      })

      it('rejects a request that names no version', async function () {
        await expect(
          testServer.basicAuthClient.apis.Project.getChangesInCurrentChunk({
            project_id: projectId,
          })
        ).to.be.rejectedWith('request failed with status 422')
      })

      it('rejects negative versions', async function () {
        await expect(
          testServer.basicAuthClient.apis.Project.getChangesInCurrentChunk({
            project_id: projectId,
            since: -1,
          })
        ).to.be.rejectedWith('request failed with status 422')
      })

      it('rejects a version past the end of the history', async function () {
        await expect(
          testServer.basicAuthClient.apis.Project.getChangesInCurrentChunk({
            project_id: projectId,
            since: 20,
          })
        ).to.be.rejectedWith('request failed with status 400')
      })

      it('answers nothing for the version at the head', async function () {
        const response =
          await testServer.basicAuthClient.apis.Project.getChangesInCurrentChunk(
            { project_id: projectId, since: 2 }
          )
        expect(response.status).to.equal(HTTPStatus.OK)
        expect(response.obj).to.deep.equal({ changes: [] })
      })

      it('returns 404 for an unknown project', async function () {
        await testServer.basicAuthClient.apis.Project.deleteProject({
          project_id: projectId,
        })
        await expectHttpError(
          testServer.basicAuthClient.apis.Project.getChangesInCurrentChunk({
            project_id: projectId,
            since: 0,
          }),
          HTTPStatus.NOT_FOUND
        )
      })
    })

    describe('project with many chunks', function () {
      let projectId, changes

      beforeEach(async function () {
        // used to provide a limit which forces us to persist all of the changes.
        const farFuture = new Date()
        farFuture.setTime(farFuture.getTime() + 7 * 24 * 3600 * 1000)
        const limits = {
          minChangeTimestamp: farFuture,
          maxChangeTimestamp: farFuture,
          maxChunkChanges: 5,
        }
        projectId = await createEmptyProject()
        const blobStore = new BlobStore(projectId)
        const blob = await blobStore.putString('')
        changes = [
          new Change(
            [new AddFileOperation('test.tex', File.createLazyFromBlobs(blob))],
            new Date(),
            []
          ),
        ]

        for (let i = 0; i < 20; i++) {
          const textOperation = new TextOperation()
          textOperation.retain(i)
          textOperation.insert('x')
          changes.push(
            new Change(
              [new EditFileOperation('test.tex', textOperation)],
              new Date(),
              []
            )
          )
        }

        await persistChanges(projectId, changes, limits, 0)
      })

      it('returns the first chunk when not given a limit', async function () {
        const response =
          await testServer.basicAuthClient.apis.Project.getChanges({
            project_id: projectId,
          })

        expect(response.status).to.equal(HTTPStatus.OK)
        expect(response.obj).to.deep.equal({
          changes: changes.slice(0, 5).map(c => c.toRaw()),
          hasMore: true,
        })
      })

      it('returns only requested changes', async function () {
        const response =
          await testServer.basicAuthClient.apis.Project.getChanges({
            project_id: projectId,
            since: 12,
          })
        expect(response.status).to.equal(HTTPStatus.OK)
        expect(response.obj).to.deep.equal({
          changes: changes.slice(12, 15).map(c => c.toRaw()),
          hasMore: true,
        })
      })

      it('returns changes in the latest chunk', async function () {
        const response =
          await testServer.basicAuthClient.apis.Project.getChanges({
            project_id: projectId,
            since: 20,
          })
        expect(response.status).to.equal(HTTPStatus.OK)
        expect(response.obj).to.deep.equal({
          changes: changes.slice(20).map(c => c.toRaw()),
          hasMore: false,
        })
      })

      describe('getChangesInCurrentChunk', function () {
        it('answers a version the current chunk covers', async function () {
          const response =
            await testServer.basicAuthClient.apis.Project.getChangesInCurrentChunk(
              { project_id: projectId, since: 20 }
            )
          expect(response.status).to.equal(HTTPStatus.OK)
          expect(response.obj).to.deep.equal({
            changes: changes.slice(20).map(c => c.toRaw()),
          })
        })

        it('refuses a version an earlier chunk holds', async function () {
          await expect(
            testServer.basicAuthClient.apis.Project.getChangesInCurrentChunk({
              project_id: projectId,
              since: 12,
            })
          ).to.be.rejectedWith('request failed with status 409')
        })

        it('refuses an earlier chunk the redis buffer still holds', async function () {
          // Persisting leaves the last changes in the buffer.
          await redisBuffer.queueChanges(
            projectId,
            new Snapshot(),
            15,
            changes.slice(15)
          )
          await redisBuffer.setPersistedVersion(projectId, changes.length)

          await expect(
            testServer.basicAuthClient.apis.Project.getChangesInCurrentChunk({
              project_id: projectId,
              since: 16,
            })
          ).to.be.rejectedWith('request failed with status 409')
        })

        it('refuses the beginning of the history', async function () {
          await expect(
            testServer.basicAuthClient.apis.Project.getChangesInCurrentChunk({
              project_id: projectId,
              since: 0,
            })
          ).to.be.rejectedWith('request failed with status 409')
        })
      })
    })
  })

  describe('getLatestHistoryRaw', function () {
    it('should handles read', async function () {
      const projectId = fixtures.docs.initializedProject.id
      const response =
        await testServer.pseudoJwtBasicAuthClient.apis.Project.getLatestHistoryRaw(
          {
            project_id: projectId,
            readOnly: 'true',
          }
        )
      expect(response.body).to.deep.equal({
        startVersion: 0,
        endVersion: 1,
        endTimestamp: '2032-01-01T00:00:00.000Z',
      })
    })
  })

  describe('deleteProject', function () {
    it('deletes the project chunks', async function () {
      const projectId = fixtures.docs.initializedProject.id
      const historyResponse =
        await testServer.pseudoJwtBasicAuthClient.apis.Project.getLatestHistory(
          {
            project_id: projectId,
          }
        )
      expect(historyResponse.status).to.equal(HTTPStatus.OK)
      expect(historyResponse.body).to.have.property('chunk')
      const deleteResponse =
        await testServer.basicAuthClient.apis.Project.deleteProject({
          project_id: projectId,
        })
      expect(deleteResponse.status).to.equal(HTTPStatus.NO_CONTENT)
      await expectHttpError(
        testServer.pseudoJwtBasicAuthClient.apis.Project.getLatestHistory({
          project_id: projectId,
        }),
        HTTPStatus.NOT_FOUND
      )
    })

    it('deletes the project blobs', async function () {
      const projectId = fixtures.docs.initializedProject.id
      const token = testServer.createTokenForProject(projectId)
      const authHeaders = { Authorization: `Bearer ${token}` }
      const hash = testFiles.HELLO_TXT_HASH
      const fileContents = await fs.promises.readFile(
        testFiles.path('hello.txt')
      )
      const blobUrl = testServer.url(`/api/projects/${projectId}/blobs/${hash}`)
      const response1 = await fetch(blobUrl, {
        method: 'PUT',
        headers: authHeaders,
        body: fileContents,
      })
      expect(response1.ok).to.be.true
      const response2 = await fetch(blobUrl, { headers: authHeaders })
      const payload = await response2.text()
      expect(payload).to.equal(fileContents.toString())
      const deleteResponse =
        await testServer.basicAuthClient.apis.Project.deleteProject({
          project_id: projectId,
        })
      expect(deleteResponse.status).to.equal(HTTPStatus.NO_CONTENT)
      const response3 = await fetch(blobUrl, { headers: authHeaders })
      expect(response3.status).to.equal(HTTPStatus.NOT_FOUND)
    })

    it('deletes the project from the redis buffer', async function () {
      const projectId = await createEmptyProject()
      const blobStore = new BlobStore(projectId)
      const blob = await blobStore.putString('this is a test')
      const snapshot = new Snapshot()
      const change = new Change(
        [new AddFileOperation('test.tex', File.createLazyFromBlobs(blob))],
        new Date(),
        []
      )

      await redisBuffer.queueChanges(projectId, snapshot, 0, [change])
      const changesBefore = await redisBuffer.getNonPersistedChanges(
        projectId,
        0
      )
      expect(changesBefore.length).to.equal(1)

      const deleteResponse =
        await testServer.basicAuthClient.apis.Project.deleteProject({
          project_id: projectId,
        })
      expect(deleteResponse.status).to.equal(HTTPStatus.NO_CONTENT)

      const changesAfter = await redisBuffer.getNonPersistedChanges(
        projectId,
        0
      )
      expect(changesAfter.length).to.equal(0)

      const finalState = await redisBuffer.getState(projectId)
      expect(finalState).to.deep.equal({
        changes: [],
        expireTime: null,
        headSnapshot: null,
        headVersion: null,
        lastQueuedTime: null,
        persistTime: null,
        persistedVersion: null,
      })
    })

    it('deletes an empty project from the redis buffer', async function () {
      const projectId = await createEmptyProject()
      const deleteResponse =
        await testServer.basicAuthClient.apis.Project.deleteProject({
          project_id: projectId,
        })
      expect(deleteResponse.status).to.equal(HTTPStatus.NO_CONTENT)
      const changesAfter = await redisBuffer.getNonPersistedChanges(
        projectId,
        0
      )
      expect(changesAfter.length).to.equal(0)
    })
  })
})
