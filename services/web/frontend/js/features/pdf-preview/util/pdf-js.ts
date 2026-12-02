import '@/utils/abortsignal-polyfill'
import * as PDFJS from 'pdfjs-dist'
import type { DocumentInitParameters } from 'pdfjs-dist/types/src/display/api'

export { PDFJS }

const pdfWorker = new Worker(
  /* webpackChunkName: "pdf-worker" */
  new URL('pdfjs-dist/build/pdf.worker.mjs', import.meta.url) // NOTE: .mjs extension
)
// TEMP DEBUG: worker-side failures never reach the main-thread console.
pdfWorker.addEventListener('error', (e: any) =>
  console.error(
    'pdfjs worker error',
    e && e.message,
    e && e.filename,
    e && e.lineno,
    e && e.error
  )
)
pdfWorker.addEventListener('messageerror', (e: any) =>
  console.error('pdfjs worker messageerror', e && e.error)
)
PDFJS.GlobalWorkerOptions.workerPort = pdfWorker

export const imageResourcesPath = '/images/pdfjs-dist/'
const cMapUrl = '/js/pdfjs-dist/cmaps/'
const wasmUrl = '/js/pdfjs-dist/wasm/'
const iccUrl = '/js/pdfjs-dist/iccs/'
const standardFontDataUrl = '/fonts/pdfjs-dist/'

const params = new URLSearchParams(window.location.search)
const disableFontFace = params.get('disable-font-face') === 'true'
const disableStream = process.env.NODE_ENV !== 'test'

export const loadPdfDocumentFromUrl = (
  url: string,
  options: Partial<DocumentInitParameters> = {}
) =>
  PDFJS.getDocument({
    url,
    cMapUrl,
    wasmUrl,
    iccUrl,
    standardFontDataUrl,
    disableFontFace,
    disableAutoFetch: true, // only fetch the data needed for the displayed pages
    disableStream,
    isEvalSupported: false,
    enableXfa: false, // default is false (2021-10-12), but set explicitly to be sure
    ...options,
  })
