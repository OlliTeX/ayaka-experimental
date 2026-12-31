// Fields the suites add to vitest's per-test context, declared together
// because every suite shares the one context object.

import type { SinonStub } from 'sinon'
// Load vitest before the augmentation below, so it applies to the hooks'
// context regardless of file order.
import type {} from 'vitest'

import type { HistoryV1BlobStore } from '../lib/client/blob_store.ts'
import type { HistoryV1Client } from '../lib/client/client.ts'
import type { BlobStore, TrackedChangeRawData } from '../lib/types.ts'

/** A module of stubs, as vi.doMock hands one back in place of the real thing. */
type StubbedModule<K extends string> = Record<K, SinonStub>

declare module 'vitest' {
  // Merged into vitest's own interface, so no-unused-vars sees it as unused.
  interface TestContext {
    // hash_file_data.test.ts and lazy_string_file_data.test.ts
    fileHash: string
    rangesHash: string
    blobStore: BlobStore & Record<keyof BlobStore, SinonStub>

    // doc_updater_compatible_ranges.test.ts
    content: string
    trackedChanges: TrackedChangeRawData[]

    /** @overleaf/logger, as test/setup.ts mocks it for every suite */
    logger: StubbedModule<
      'debug' | 'log' | 'info' | 'warn' | 'err' | 'error' | 'fatal'
    > & { logger: { serializers: object } }

    // client/client.test.ts
    FetchUtils: StubbedModule<
      'fetchJson' | 'fetchNothing' | 'fetchStream' | 'fetchString'
    >
    fs: StubbedModule<'createReadStream'>
    fsPromises: StubbedModule<'stat'>
    metrics: StubbedModule<'inc' | 'count'>
    /** Stubbed setTimeout from node:timers/promises, used for retry delays. */
    sleep: SinonStub
    /** The streams createReadStream handed out, oldest first. */
    readStreams: Array<{ fsPath: string }>
    client: HistoryV1Client
    errors: typeof import('../lib/client/errors.ts')

    // client/blob_store.test.ts
    stubClient: StubbedModule<
      | 'getBlobString'
      | 'getBlobBuffer'
      | 'headBlob'
      | 'putBlobFromString'
      | 'putBlobFromFile'
    >
    historyBlobStore: HistoryV1BlobStore
    /** A temporary directory, removed after each test that writes into it. */
    dir: string
    write: (name: string, content: string | Buffer) => Promise<string>
  }
}
