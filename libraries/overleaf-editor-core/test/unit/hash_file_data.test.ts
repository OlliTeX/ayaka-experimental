import HashFileData from '../../lib/file_data/hash_file_data.ts'
import { expect, describe, beforeEach, it } from 'vitest'
import StringFileData from '../../lib/file_data/string_file_data.ts'
import sinon from 'sinon'
import Blob from '../../lib/blob.ts'

describe('HashFileData', function () {
  beforeEach(function (ctx) {
    ctx.fileHash = 'a5675307b61ec2517330622a6e649b4ca1ee5612'
    ctx.rangesHash = '380de212d09bf8498065833dbf242aaf11184316'
    ctx.blobStore = {
      getString: sinon.stub(),
      getObject: sinon.stub(),
      getBlob: sinon.stub(),
      putString: sinon.stub(),
      putObject: sinon.stub(),
    }
  })

  describe('constructor', function () {
    it('should create a new instance of HashFileData from content hash and ranges hash', function (ctx) {
      const fileData = new HashFileData(ctx.fileHash, ctx.rangesHash)

      expect(fileData).to.be.instanceOf(HashFileData)
      expect(fileData.getHash()).to.equal(ctx.fileHash)
      expect(fileData.getRangesHash()).to.equal(ctx.rangesHash)
    })

    it('should create a new instance of HashFileData with no ranges hash', function (ctx) {
      const fileData = new HashFileData(ctx.fileHash)
      expect(fileData).to.be.instanceOf(HashFileData)
      expect(fileData.getHash()).to.equal(ctx.fileHash)
      expect(fileData.getRangesHash()).to.be.undefined
    })
  })

  describe('fromRaw', function () {
    it('should create a new instance of HashFileData from raw data', function (ctx) {
      const raw = { hash: ctx.fileHash, rangesHash: ctx.rangesHash }
      const fileData = HashFileData.fromRaw(raw)

      expect(fileData).to.be.instanceOf(HashFileData)
      expect(fileData.getHash()).to.equal(raw.hash)
      expect(fileData.getRangesHash()).to.equal(raw.rangesHash)
    })

    it('should create a new instance of HashFileData from raw data without ranges hash', function (ctx) {
      const raw = { hash: ctx.fileHash }
      const fileData = HashFileData.fromRaw(raw)

      expect(fileData).to.be.instanceOf(HashFileData)
      expect(fileData.getHash()).to.equal(raw.hash)
      expect(fileData.getRangesHash()).to.equal(undefined)
    })
  })

  describe('toRaw', function () {
    it('should include ranges hash when present', function (ctx) {
      const fileData = new HashFileData(ctx.fileHash, ctx.rangesHash)
      const raw = fileData.toRaw()
      expect(raw).to.deep.equal({
        hash: ctx.fileHash,
        rangesHash: ctx.rangesHash,
      })
    })

    it('should omit ranges hash when not present', function (ctx) {
      const fileData = new HashFileData(ctx.fileHash)
      const raw = fileData.toRaw()
      expect(raw).to.deep.equal({
        hash: ctx.fileHash,
      })
    })
  })

  describe('toEager', function () {
    it('should convert HashFileData to StringFileData including ranges', async function (ctx) {
      const trackedChanges = [
        {
          range: { pos: 5, length: 10 },
          tracking: {
            userId: 'foo',
            type: 'insert',
            ts: '2024-01-01T00:00:00.000Z',
          },
        },
      ]
      const comments = [
        {
          id: 'comment-1',
          ranges: [{ pos: 1, length: 4 }],
        },
      ]
      const fileData = new HashFileData(ctx.fileHash, ctx.rangesHash)
      ctx.blobStore.getString.withArgs(ctx.fileHash).resolves('content')
      ctx.blobStore.getObject.withArgs(ctx.rangesHash).resolves({
        trackedChanges,
        comments,
      })
      ctx.blobStore.getBlob
        .withArgs(ctx.rangesHash)
        .resolves(new Blob(ctx.rangesHash, 20, 20))
      ctx.blobStore.getBlob
        .withArgs(ctx.fileHash)
        .resolves(new Blob(ctx.fileHash, 20, 20))
      const eagerFileData = await fileData.toEager(ctx.blobStore)
      expect(eagerFileData).to.be.instanceOf(StringFileData)
      expect(eagerFileData.getContent()).to.equal('content')
      expect(eagerFileData.trackedChanges.toRaw()).to.deep.equal(trackedChanges)
      expect(eagerFileData.getComments().toRaw()).to.deep.equal(comments)
    })

    it('should convert HashFileData to StringFileData without ranges', async function (ctx) {
      const fileData = new HashFileData(ctx.fileHash, undefined)
      ctx.blobStore.getString.withArgs(ctx.fileHash).resolves('content')
      ctx.blobStore.getBlob
        .withArgs(ctx.fileHash)
        .resolves(new Blob(ctx.fileHash, 20, 20))
      const eagerFileData = await fileData.toEager(ctx.blobStore)
      expect(eagerFileData).to.be.instanceOf(StringFileData)
      expect(eagerFileData.getContent()).to.equal('content')
      expect(eagerFileData.trackedChanges.toRaw()).to.deep.equal([])
      expect(eagerFileData.getComments().toRaw()).to.deep.equal([])
    })
  })
})
