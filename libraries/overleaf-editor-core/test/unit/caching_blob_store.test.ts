import { expect, describe, beforeEach, it } from 'vitest'
import { CachingBlobStore } from '../../lib/caching_blob_store.ts'
import InMemoryBlobStore from './support/in_memory_blob_store.ts'

describe('CachingBlobStore', function () {
  let inner: InMemoryBlobStore

  beforeEach(function () {
    inner = new InMemoryBlobStore()
  })

  it('reads a blob once', async function () {
    const blob = await inner.putString('content')
    const store = new CachingBlobStore(inner)
    expect(await store.getString(blob.getHash())).to.equal('content')
    expect(await store.getString(blob.getHash())).to.equal('content')
    expect(inner.reads).to.deep.equal([blob.getHash()])
  })

  it('does not read back what it stored', async function () {
    const store = new CachingBlobStore(inner)
    const blob = await store.putString('content')
    expect(await store.getString(blob.getHash())).to.equal('content')
    expect(inner.reads).to.deep.equal([])
  })

  it('forgets the oldest text once over its bound', async function () {
    const store = new CachingBlobStore(inner, { maxBytes: 8 })
    const first = await store.putString('aaaa')
    const second = await store.putString('bbbb')
    await store.putString('cccc')
    await store.getString(second.getHash())
    await store.getString(first.getHash())
    expect(inner.reads).to.deep.equal([first.getHash()])
  })

  it('does not hold text larger than its bound', async function () {
    const store = new CachingBlobStore(inner, { maxBytes: 2 })
    const blob = await store.putString('too long')
    await store.getString(blob.getHash())
    expect(inner.reads).to.deep.equal([blob.getHash()])
  })

  it('passes objects through', async function () {
    const store = new CachingBlobStore(inner)
    const blob = await store.putObject({ a: 1 })
    expect(await store.getObject(blob.getHash())).to.deep.equal({ a: 1 })
  })
})
