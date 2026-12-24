import { setupWorkerListener } from './extract-metadata-from-snapshot'

export function createMetadataWorker(): Worker {
  const worker = new Worker(
    /* webpackChunkName: "metadata-worker" */
    new URL('./metadata.worker.ts', import.meta.url),
    { type: 'module' }
  )
  setupWorkerListener(worker)
  return worker
}
