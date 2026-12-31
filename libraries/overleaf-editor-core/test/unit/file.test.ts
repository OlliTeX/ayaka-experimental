import { expect, describe, it } from 'vitest'
import sinon from 'sinon'
import FakeBlobStore from './support/fake_blob_store.ts'
import * as ot from '../../index.ts'
import type { FileMetadata } from '../../lib/types.ts'
const File = ot.File
const Blob = ot.Blob

describe('File', function () {
  it('can have attached metadata', function () {
    // no metadata
    let file = File.fromString('foo')
    expect(file.getMetadata()).to.deep.equal({})

    // metadata passed in at construction time (the main-file marker written
    // by the v1 history import)
    file = File.fromString('foo', { main: true })
    expect(file.getMetadata()).to.deep.equal({ main: true })

    // metadata set at runtime
    const linkedFileMetadata: FileMetadata = {
      provider: 'project_file',
      source_project_id: '507f1f77bcf86cd799439011',
      source_entity_path: '/foo.bib',
      importedAt: '2024-08-05T11:53:34.532Z',
    }
    file.setMetadata(linkedFileMetadata)
    expect(file.getMetadata()).to.deep.equal(linkedFileMetadata)
  })

  describe('toRaw', function () {
    it('returns non-empty metadata', function () {
      const metadata = { main: true }
      const file = File.fromHash(File.EMPTY_FILE_HASH, undefined, metadata)
      expect(file.toRaw()).to.deep.equal({
        hash: File.EMPTY_FILE_HASH,
        metadata,
      })

      file.setMetadata({})
      expect(file.toRaw()).to.deep.equal({ hash: File.EMPTY_FILE_HASH })
    })

    it('returns a deep clone of metadata', function () {
      const metadata: FileMetadata = {
        provider: 'url',
        url: 'https://example.com/foo.bib',
        importedAt: '2024-08-05T11:53:34.532Z',
      }
      const file = File.fromHash(File.EMPTY_FILE_HASH, undefined, metadata)
      const raw = file.toRaw()
      const fileMetadata = file.getMetadata()
      const rawMetadata = raw.metadata
      expect(rawMetadata).not.to.equal(fileMetadata)
      expect(rawMetadata).to.deep.equal(fileMetadata)
    })
  })

  describe('store', function () {
    it('does not return empty metadata', async function () {
      const file = File.fromHash(File.EMPTY_FILE_HASH)
      const fakeBlobStore = new FakeBlobStore()
      const raw = await file.store(fakeBlobStore)
      expect(raw).to.deep.equal({ hash: File.EMPTY_FILE_HASH })
    })

    it('returns non-empty metadata', async function () {
      const metadata = { main: true }
      const file = File.fromHash(File.EMPTY_FILE_HASH, undefined, metadata)
      const fakeBlobStore = new FakeBlobStore()
      const raw = await file.store(fakeBlobStore)
      expect(raw).to.deep.equal({
        hash: File.EMPTY_FILE_HASH,
        metadata,
      })
    })

    it('returns a deep clone of metadata', async function () {
      const metadata = { externalFile: { id: 123 } }
      type ExternalFileMetadata = typeof metadata
      const file = File.fromHash(
        File.EMPTY_FILE_HASH,
        undefined,
        metadata as FileMetadata
      )
      const fakeBlobStore = new FakeBlobStore()
      const raw = await file.store(fakeBlobStore)
      ;(raw.metadata as ExternalFileMetadata).externalFile.id = 456
      expect(
        (file.getMetadata() as ExternalFileMetadata).externalFile.id
      ).to.equal(123)
    })
  })

  describe('with string data', function () {
    it('can be created from a string', function () {
      const file = File.fromString('foo')
      expect(file.getContent()).to.equal('foo')
    })
  })

  describe('load', function () {
    const store = (
      getString: () => Promise<string>,
      getBlob: () => Promise<InstanceType<typeof Blob> | null> = async () =>
        null
    ) => ({
      getString: sinon.spy(getString),
      async getObject<T>() {
        return {} as T
      },
      getBlob,
    })

    function blocked() {
      let release: (content: string) => void = () => {}
      const content = new Promise<string>(resolve => {
        release = resolve
      })
      return { release, store: store(() => content) }
    }

    it('fetches once for two loads of the same kind at the same time', async function () {
      const file = File.fromRaw({ hash: 'a'.repeat(40), stringLength: 5 })!
      const first = blocked()
      const second = store(async () => 'other')

      const loads = [
        file.load('eager', first.store),
        file.load('eager', second),
      ]
      first.release('hello')
      await Promise.all(loads)

      expect(file.getContent()).to.equal('hello')
      expect(second.getString).not.to.have.been.called
    })

    it('keeps an edit made between two loads of the same kind', async function () {
      const file = File.fromRaw({ hash: 'a'.repeat(40), stringLength: 5 })!
      const first = blocked()
      const second = blocked()

      const preload = file.load('eager', first.store)
      const open = file.load('eager', second.store)
      first.release('hello')
      await preload
      file.edit(new ot.TextOperation().retain(5).insert('!'))
      second.release('hello')
      await open

      expect(file.getContent()).to.equal('hello!')
    })

    it('lets a load of the same kind fetch for itself when the one running fails', async function () {
      const file = File.fromRaw({ hash: 'a'.repeat(40), stringLength: 5 })!

      const failed = file.load(
        'eager',
        store(async () => {
          throw new Error('fetch failed')
        })
      )
      const retried = file.load(
        'eager',
        store(async () => 'hello')
      )

      await expect(failed).to.be.rejectedWith('fetch failed')
      await retried
      expect(file.getContent()).to.equal('hello')
    })

    it('lets a load of another kind wait for the one running', async function () {
      const file = File.fromRaw({ hash: 'a'.repeat(40), stringLength: 5 })!
      const first = blocked()

      const eager = file.load('eager', first.store)
      const hollow = file.load(
        'hollow',
        store(async () => 'other')
      )
      first.release('hello')
      await Promise.all([eager, hollow])

      expect(file.getContent()).to.be.null
      expect(file.getStringLength()).to.equal(5)
    })

    it('loads again once a load that failed has finished', async function () {
      const file = File.fromRaw({ hash: 'a'.repeat(40), stringLength: 5 })!

      await expect(
        file.load(
          'eager',
          store(async () => {
            throw new Error('fetch failed')
          })
        )
      ).to.be.rejectedWith('fetch failed')
      await file.load(
        'eager',
        store(async () => 'hello')
      )

      expect(file.getContent()).to.equal('hello')
    })

    it('lets a load of another kind go ahead when the one it waits for fails', async function () {
      const file = File.fromRaw({ hash: 'a'.repeat(40), stringLength: 5 })!
      let fail: (error: Error) => void = () => {}
      const fetched = new Promise<string>((resolve, reject) => {
        fail = reject
      })
      const failing = store(() => fetched)

      const eager = file.load('eager', failing)
      const hollow = file.load(
        'hollow',
        store(async () => 'other')
      )
      fail(new Error('fetch failed'))

      await expect(eager).to.be.rejectedWith('fetch failed')
      await hollow
      expect(file.getStringLength()).to.equal(5)
    })

    it('queues a load behind one still waiting after an earlier one has finished', async function () {
      const hash = 'a'.repeat(40)
      const file = File.fromRaw({ hash })!
      let releaseBlob: () => void = () => {}
      const blob = new Promise<InstanceType<typeof Blob>>(resolve => {
        releaseBlob = () => resolve(new Blob(hash, 5, 5))
      })
      const content = blocked()
      const other = store(async () => 'other')

      const lazy = file.load(
        'lazy',
        store(
          async () => 'unused',
          () => blob
        )
      )
      const eager = file.load('eager', content.store)
      releaseBlob()
      await lazy
      const joined = file.load('eager', other)
      content.release('hello')
      await Promise.all([eager, joined])

      expect(file.getContent()).to.equal('hello')
      expect(other.getString).not.to.have.been.called
    })
  })

  describe('loadEager', function () {
    const HASH = 'a'.repeat(40)

    /**
     * A store of blobs named by what they hold. A blob with no string length is
     * what history stores content it cannot hold as a doc under.
     */
    function blobStoreOf(
      blobs: Record<string, { content: string; stringLength?: number }>
    ) {
      return {
        async getBlob(hash: string) {
          const blob = blobs[hash]
          if (blob == null) return null
          return new Blob(
            hash,
            Buffer.byteLength(blob.content),
            blob.stringLength
          )
        },
        async getString(hash: string) {
          const blob = blobs[hash]
          if (blob == null) throw new Error(`no blob: ${hash}`)
          return blob.content
        },
        async getObject(hash: string) {
          return JSON.parse(await this.getString(hash))
        },
      }
    }

    /**
     * chai 3 has no chai-as-promised here.
     */
    async function rejection(promise: Promise<unknown>): Promise<Error> {
      try {
        await promise
      } catch (err) {
        return err as Error
      }
      throw new Error('expected the promise to reject')
    }

    it('answers with the data holding the content', async function () {
      // What the caller gets is the kind of data that has content, rather than
      // the file it has to ask again and handle a null from.
      const file = File.fromHash(HASH)

      const data = await file.loadEager(
        blobStoreOf({ [HASH]: { content: 'hello', stringLength: 5 } })
      )

      expect(data.getContent()).to.equal('hello')
      expect(file.getContent()).to.equal('hello')
    })

    it('answers with the data of a file that already has its content', async function () {
      const file = File.fromString('foo')

      const data = await file.loadEager(new FakeBlobStore())

      expect(data.getContent()).to.equal('foo')
    })

    it('refuses a file that is not an editable doc', async function () {
      // Bytes history addresses by hash: there is no content to answer with.
      const file = File.fromHash(HASH)

      const err = await rejection(
        file.loadEager(blobStoreOf({ [HASH]: { content: 'hello' } }))
      )

      expect(err).to.be.an.instanceof(File.NotEditableError)
    })
  })

  describe('with hollow string data', function () {
    it('can be cloned', function () {
      const file = File.createHollow(null, 0)
      expect(file.getStringLength()).to.equal(0)
      const clone = file.clone()
      expect(clone.getStringLength()).to.equal(0)
    })
  })

  it('getComments() returns an empty comment list', function () {
    const file = File.fromString('foo')
    expect(file.getComments().toRaw()).to.deep.equal([])
  })
})
