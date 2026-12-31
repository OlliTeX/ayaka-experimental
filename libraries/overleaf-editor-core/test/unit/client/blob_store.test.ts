import { expect, describe, afterEach, beforeEach, it } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import sinon from 'sinon'
import { Blob, File } from '../../../index.ts'
import { blobHashFromString } from '../../../lib/blob_utils.ts'
import { HistoryV1BlobStore } from '../../../lib/client/blob_store.ts'
import type { HistoryV1Client } from '../../../lib/client/client.ts'

const HISTORY_ID = '42'
const HASH = 'a'.repeat(40)

describe('HistoryV1BlobStore', () => {
  beforeEach(async ctx => {
    ctx.stubClient = {
      getBlobString: sinon.stub().resolves(''),
      getBlobBuffer: sinon.stub().resolves(Buffer.alloc(0)),
      headBlob: sinon.stub().resolves(false),
      putBlobFromString: sinon.stub().resolves(),
      putBlobFromFile: sinon.stub().resolves(),
    }
    ctx.historyBlobStore = new HistoryV1BlobStore(
      ctx.stubClient as unknown as HistoryV1Client,
      HISTORY_ID
    )
  })

  describe('getString', () => {
    it('answers for the empty blob without a request', async ctx => {
      expect(
        await ctx.historyBlobStore.getString(File.EMPTY_FILE_HASH)
      ).to.equal('')
      expect(ctx.stubClient.getBlobString).to.not.have.been.called
    })

    it('reads the blob from history', async ctx => {
      ctx.stubClient.getBlobString.resolves('hello world\n')
      expect(await ctx.historyBlobStore.getString(HASH)).to.equal(
        'hello world\n'
      )
      expect(ctx.stubClient.getBlobString).to.have.been.calledWith(
        HISTORY_ID,
        HASH
      )
    })
  })

  describe('getObject', () => {
    it('parses the blob as JSON', async ctx => {
      ctx.stubClient.getBlobBuffer.resolves(
        Buffer.from('{"trackedChanges":[]}')
      )
      expect(await ctx.historyBlobStore.getObject(HASH)).to.deep.equal({
        trackedChanges: [],
      })
    })

    it('reads the blob as bytes, not as text', async ctx => {
      // Text is a decode, and a decode of anything that is not UTF-8 is lossy.
      ctx.stubClient.getBlobBuffer.resolves(Buffer.from('{}'))

      await ctx.historyBlobStore.getObject(HASH)

      expect(ctx.stubClient.getBlobString).to.not.have.been.called
    })

    /**
     * Some ranges blobs are stored gzipped and history-v1 serves them as is, so
     * a reader over HTTP has to gunzip them itself.
     */
    describe('a blob stored gzipped', () => {
      const RANGES = { trackedChanges: [{ range: { pos: 0, length: 3 } }] }

      beforeEach(ctx => {
        // history-v1 sets no Content-Encoding, so nothing upstream gunzips it.
        ctx.stubClient.getBlobBuffer.resolves(
          zlib.gzipSync(JSON.stringify(RANGES))
        )
      })

      it('gunzips it rather than failing to parse it', async ctx => {
        expect(await ctx.historyBlobStore.getObject(HASH)).to.deep.equal(RANGES)
      })

      it('costs one request, the same as a blob that parses', async ctx => {
        await ctx.historyBlobStore.getObject(HASH)

        expect(ctx.stubClient.getBlobBuffer).to.have.been.calledOnceWith(
          HISTORY_ID,
          HASH
        )
      })
    })

    it('says so when the blob is neither JSON nor gzipped JSON', async ctx => {
      ctx.stubClient.getBlobBuffer.resolves(Buffer.from('not json at all'))

      await expect(ctx.historyBlobStore.getObject(HASH)).to.be.rejectedWith(
        /neither JSON nor gzipped JSON/
      )
    })
  })

  describe('getBlob', () => {
    it('refuses rather than looking the blob up', async ctx => {
      await expect(ctx.historyBlobStore.getBlob(HASH)).to.be.rejectedWith(
        /without its blob metadata/
      )
    })

    it('refuses for the empty blob too', async ctx => {
      // A bare hash reaching here is the bug, whichever hash it is.
      await expect(ctx.historyBlobStore.getBlob(File.EMPTY_FILE_HASH)).to.be
        .rejected
    })
  })

  describe('putString', () => {
    // Multi-byte content: the byte length and the string length differ.
    const CONTENT = 'héllo'
    const CONTENT_HASH = blobHashFromString(CONTENT)

    it('uploads the content without asking whether history has it', async ctx => {
      await ctx.historyBlobStore.putString(CONTENT)
      expect(ctx.stubClient.headBlob).to.not.have.been.called
      expect(ctx.stubClient.putBlobFromString).to.have.been.calledWith(
        HISTORY_ID,
        CONTENT_HASH,
        CONTENT
      )
    })

    it('returns a blob describing the stored content', async ctx => {
      const blob = await ctx.historyBlobStore.putString(CONTENT)
      expect(blob).to.be.an.instanceOf(Blob)
      expect(blob.getHash()).to.equal(CONTENT_HASH)
      expect(blob.getByteLength()).to.equal(6)
      expect(blob.getStringLength()).to.equal(5)
    })

    it('leaves the string length undefined for content history cannot edit', async ctx => {
      const blob = await ctx.historyBlobStore.putString('a\u0000b')
      expect(blob.getStringLength()).to.be.undefined
    })

    it('uploads before returning, so the change can reference the blob', async ctx => {
      let uploaded = false
      ctx.stubClient.putBlobFromString.callsFake(async () => {
        uploaded = true
      })
      await ctx.historyBlobStore.putString(CONTENT)
      expect(uploaded).to.be.true
    })
  })

  describe('putFile', () => {
    // blobForFile classifies by reading the bytes, so these are real files.
    const TEXT = 'hello world\n'

    beforeEach(async ctx => {
      ctx.dir = await fs.mkdtemp(path.join(os.tmpdir(), 'blob-store-test-'))
      ctx.write = async (name: string, content: string | Buffer) => {
        const fsPath = path.join(ctx.dir, name)
        await fs.writeFile(fsPath, content)
        return fsPath
      }
    })

    afterEach(async ctx => {
      await fs.rm(ctx.dir, { recursive: true, force: true })
    })

    it('uploads the file, without asking whether history has it', async ctx => {
      const fsPath = await ctx.write('main.tex', TEXT)

      const blob = await ctx.historyBlobStore.putFile(fsPath)

      expect(ctx.stubClient.headBlob).to.not.have.been.called
      expect(ctx.stubClient.putBlobFromFile).to.have.been.calledWith(
        HISTORY_ID,
        blobHashFromString(TEXT),
        fsPath
      )
      expect(blob.getHash()).to.equal(blobHashFromString(TEXT))
      expect(blob.getByteLength()).to.equal(Buffer.byteLength(TEXT))
      expect(blob.getStringLength()).to.equal(TEXT.length)
    })

    it('leaves the string length undefined for a file that is not text', async ctx => {
      const fsPath = await ctx.write(
        'figure.dat',
        Buffer.from([0x00, 0x01, 0xff])
      )

      const blob = await ctx.historyBlobStore.putFile(fsPath)

      expect(blob.getByteLength()).to.equal(3)
      expect(blob.getStringLength()).to.be.undefined
    })
  })

  describe('putObject', () => {
    it('stores the serialized object', async ctx => {
      const ranges = { comments: [], trackedChanges: [] }
      const json = JSON.stringify(ranges)

      const blob = await ctx.historyBlobStore.putObject(ranges)
      expect(ctx.stubClient.putBlobFromString).to.have.been.calledWith(
        HISTORY_ID,
        blobHashFromString(json),
        json
      )
      expect(blob.getByteLength()).to.equal(Buffer.byteLength(json))
    })
  })
})
