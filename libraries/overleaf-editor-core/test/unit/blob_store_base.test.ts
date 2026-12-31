import zlib from 'node:zlib'
import { expect, describe, it } from 'vitest'
import { Blob, BlobStoreBase } from '../../index.ts'

class TestBlobStore extends BlobStoreBase {
  contentByHash: any
  fetched: any

  constructor(contentByHash = {}) {
    super()
    this.contentByHash = contentByHash
    this.fetched = []
  }

  async fetchString(hash: string) {
    this.fetched.push(hash)
    if (!(hash in this.contentByHash)) {
      throw new Error(`nothing stored under ${hash}`)
    }
    return this.contentByHash[hash].toString()
  }

  async fetchBytes(hash: string) {
    this.fetched.push(hash)
    if (!(hash in this.contentByHash)) {
      throw new Error(`nothing stored under ${hash}`)
    }
    const content = this.contentByHash[hash]
    return Buffer.isBuffer(content) ? content : Buffer.from(content)
  }
}

const HASH = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678'

describe('BlobStoreBase', function () {
  describe('getString', function () {
    it('fetches the content of a hash something stored', async function () {
      const blobStore = new TestBlobStore({ [HASH]: 'hello world' })

      expect(await blobStore.getString(HASH)).to.equal('hello world')
      expect(blobStore.fetched).to.deep.equal([HASH])
    })

    it('answers the hash of empty content without fetching', async function () {
      // The store below has nothing stored under it and throws when asked, which is
      // the point: the hash says what the content is, so no store has to be asked.
      const blobStore = new TestBlobStore()

      expect(await blobStore.getString(Blob.EMPTY_HASH)).to.equal('')
      expect(blobStore.fetched).to.have.length(0)
    })

    it('passes on what the implementation throws', async function () {
      const blobStore = new TestBlobStore()

      try {
        await blobStore.getString(HASH)
        expect.fail('should have thrown')
      } catch (err) {
        expect((err as Error).message).to.equal(`nothing stored under ${HASH}`)
      }
    })
  })

  describe('getObject', function () {
    it('deserializes the content of the hash', async function () {
      const blobStore = new TestBlobStore({
        [HASH]: '{"comments":[],"trackedChanges":[]}',
      })

      expect(await blobStore.getObject(HASH)).to.deep.equal({
        comments: [],
        trackedChanges: [],
      })
    })

    describe('a blob stored gzipped', function () {
      const RANGES = { comments: [], trackedChanges: [] }

      it('decompresses it rather than failing to parse it', async function () {
        const blobStore = new TestBlobStore({
          [HASH]: zlib.gzipSync(JSON.stringify(RANGES)),
        })

        expect(await blobStore.getObject(HASH)).to.deep.equal(RANGES)
      })

      it('costs one read, the same as a blob that parses', async function () {
        const blobStore = new TestBlobStore({
          [HASH]: zlib.gzipSync(JSON.stringify(RANGES)),
        })

        await blobStore.getObject(HASH)

        expect(blobStore.fetched).to.deep.equal([HASH])
      })
    })

    it('says so when the content is neither JSON nor gzipped JSON', async function () {
      const blobStore = new TestBlobStore({ [HASH]: 'not json at all' })

      try {
        await blobStore.getObject(HASH)
        expect.fail('should have thrown')
      } catch (err) {
        expect((err as Error).message).to.equal(
          'blob is neither JSON nor gzipped JSON'
        )
        expect((err as Error).cause).to.be.an.instanceof(SyntaxError)
      }
    })
  })

  describe('fetchBytes', function () {
    it('names the store that has not implemented it', async function () {
      class IncompleteBlobStore extends BlobStoreBase {}

      try {
        await new IncompleteBlobStore().getObject(HASH)
        expect.fail('should have thrown')
      } catch (err) {
        expect((err as Error).message).to.equal(
          'IncompleteBlobStore does not implement fetchBytes(hash)'
        )
      }
    })
  })

  describe('fetchString', function () {
    it('names the store that has not implemented it', async function () {
      class IncompleteBlobStore extends BlobStoreBase {}

      try {
        await new IncompleteBlobStore().getString(HASH)
        expect.fail('should have thrown')
      } catch (err) {
        expect((err as Error).message).to.equal(
          'IncompleteBlobStore does not implement fetchString(hash)'
        )
      }
    })
  })
})
