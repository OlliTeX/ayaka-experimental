import '@/utils/abortsignal-polyfill'
import '@/utils/pdfjs-polyfills'
import * as PDFJS from 'pdfjs-dist'
import type { DocumentInitParameters } from 'pdfjs-dist/types/src/display/api'
import getMeta from '@/utils/meta'

export { PDFJS }

const pdfWorker = new Worker(
  /* webpackChunkName: "pdf-worker" */
  new URL('./pdf.worker.ts', import.meta.url)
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

const assetUrl = (path: string) =>
  new URL(
    path,
    new URL(getMeta('ol-baseAssetPath'), window.location.href)
  ).toString()

export const getImageResourcesPath = () => assetUrl('images/pdfjs-dist/')

const params = new URLSearchParams(window.location.search)
const disableFontFace = params.get('disable-font-face') === 'true'
const disableStream = process.env.NODE_ENV !== 'test'

export const loadPdfDocumentFromUrl = (
  url: string,
  options: Partial<DocumentInitParameters> = {}
) =>
  PDFJS.getDocument({
    url,
    cMapUrl: assetUrl('js/pdfjs-dist/cmaps/'),
    wasmUrl: assetUrl('js/pdfjs-dist/wasm/'),
    iccUrl: assetUrl('js/pdfjs-dist/iccs/'),
    standardFontDataUrl: assetUrl('fonts/pdfjs-dist/'),
    disableFontFace,
    disableAutoFetch: true, // only fetch the data needed for the displayed pages
    disableStream,
    enableXfa: false, // default is false (2021-10-12), but set explicitly to be sure
    ...options,
  })
