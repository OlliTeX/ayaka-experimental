import {
  BasePlugin,
  type PluginOptions,
  type Uppy,
  type UppyFile,
} from '@uppy/core'

export type StoreUpload = (file: UppyFile, signal: AbortSignal) => Promise<void>

export function uploadPathname(
  folderPath: string,
  file: { name: string; meta: { relativePath?: unknown } }
): string {
  const { relativePath } = file.meta
  // NOTE: Uppy sends a "null" string for `relativePath` when the file is not nested in a folder
  const within =
    typeof relativePath === 'string' && relativePath !== 'null'
      ? relativePath.replace(/^\//, '').split('/').slice(0, -1)
      : []
  return [folderPath, ...within, file.name].filter(Boolean).join('/')
}

export class StoreUploadError extends Error {
  constructor(readonly code: string) {
    super(code)
  }
}

type HistoryUploadOptions = PluginOptions & { store: StoreUpload }

/** What XHRUpload posts: the server refuses fields it does not know. */
export const SERVER_UPLOAD_FIELDS = [
  'name',
  'type',
  'relativePath',
  'targetFolderId',
]

export class HistoryUpload extends BasePlugin<HistoryUploadOptions> {
  private readonly store: StoreUpload
  private batch = new AbortController()

  // Optional only as Uppy's `use` types a plugin's options.
  constructor(uppy: Uppy, opts?: HistoryUploadOptions) {
    super(uppy, opts)
    if (!opts) throw new Error('HistoryUpload needs a store')
    this.id = 'HistoryUpload'
    this.type = 'uploader'
    this.store = opts.store
  }

  install() {
    this.uppy.addUploader(this.upload)
    this.uppy.on('cancel-all', this.cancel)
  }

  uninstall() {
    this.uppy.removeUploader(this.upload)
    this.uppy.off('cancel-all', this.cancel)
  }

  private cancel = () => {
    this.batch.abort()
  }

  private upload = async (fileIDs: string[]) => {
    this.batch = new AbortController()
    const { signal } = this.batch
    for (const id of fileIDs) {
      if (signal.aborted) return
      const file = this.uppy.getFile(id)
      if (!file) continue
      const removed = new AbortController()
      const onRemoved = (gone: UppyFile) => {
        if (gone.id === id) removed.abort()
      }
      const onCancelled = () => removed.abort()
      this.uppy.on('file-removed', onRemoved)
      signal.addEventListener('abort', onCancelled)
      this.uppy.emit('upload-start', [file])
      try {
        await this.store(file, removed.signal)
        this.uppy.emit('upload-success', this.uppy.getFile(id), {
          status: 200,
          body: {},
        })
      } catch (error) {
        if (signal.aborted) return
        if (removed.signal.aborted) continue
        const code =
          error instanceof StoreUploadError
            ? error.code
            : 'generic_something_went_wrong'
        this.uppy.emit('upload-error', file, error as Error, {
          status: 422,
          body: { error: code },
        })
      } finally {
        this.uppy.off('file-removed', onRemoved)
        signal.removeEventListener('abort', onCancelled)
      }
    }
  }
}
