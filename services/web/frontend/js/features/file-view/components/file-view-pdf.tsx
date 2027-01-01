import { FC, useCallback, useRef } from 'react'
import useIsMounted from '@/shared/hooks/use-is-mounted'
import { debugConsole } from '@/utils/debugging'
import { BinaryFile } from '@/features/file-view/types/binary-file'
import useFileBlobUrl from '../hooks/use-file-blob-url'

const FileViewPdf: FC<{
  file: BinaryFile
  onLoad: () => void
  onError: () => void
}> = ({ file, onLoad, onError }) => {
  const mountedRef = useIsMounted()
  const renderRef = useRef<object>()

  const url = useFileBlobUrl(file)

  const handleContainer = useCallback(
    async (element: HTMLDivElement | null) => {
      if (!element || !url) {
        // Nothing to render, or nowhere to render it: no render is current.
        renderRef.current = undefined
        return
      }
      // A render the url has moved on from reports nothing: its blob url is revoked as
      // soon as the next one resolves, so it fails, and `FileView` keeps the first
      // error it is told of -- which would leave "no preview" over a file that loads.
      const render = {}
      renderRef.current = render
      const live = {
        get current() {
          return mountedRef.current && renderRef.current === render
        },
      }
      try {
        await renderPdf(element, url, live)
        if (live.current) onLoad()
      } catch (err) {
        debugConsole.error(err)
        if (live.current) onError()
      }
    },
    [mountedRef, url, onLoad, onError]
  )

  if (!url) {
    return null
  }

  return <div className="file-view-pdf" ref={handleContainer} />
}

async function renderPdf(
  element: HTMLDivElement,
  url: string,
  mountedRef: { readonly current: boolean }
) {
  const { loadPdfDocumentFromUrl } =
    await import('@/features/pdf-preview/util/pdf-js')

  // bail out if loading PDF.js took too long
  if (!mountedRef.current) {
    return
  }

  const pdf = await loadPdfDocumentFromUrl(url).promise

  // bail out if loading the PDF took too long
  if (!mountedRef.current) {
    return
  }

  element.textContent = '' // ensure the element is empty

  const scale = window.devicePixelRatio || 1

  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i)

    // bail out if the component has been unmounted
    if (!mountedRef.current) {
      return
    }

    const viewport = page.getViewport({ scale })

    const canvas = document.createElement('canvas')
    canvas.classList.add('pdf-page')
    canvas.width = viewport.width
    canvas.height = viewport.height
    canvas.style.width = `${viewport.width / scale}px`
    canvas.style.height = `${viewport.height / scale}px`

    element.append(canvas)
    page.render({ canvas, viewport })
  }
}

export default FileViewPdf
