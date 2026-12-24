import { useCallback, useEffect, useRef } from 'react'
import { v4 as uuid } from 'uuid'
import { useDetachCompileContext as useCompileContext } from '@/shared/context/detach-compile-context'
import { downloadFileFromUrl } from '@/utils/download-file'

// Downloading from a partial PDF compiles the whole document first. Call
// startDownload to do that and download the result once it is ready.
export default function usePdfDownload() {
  // pdfDownloadUrl is only set for a complete PDF
  const { pdfDownloadUrl, isPartialPdf, pdfFile, startCompile, compiling } =
    useCompileContext()

  // Only the PDF from the compile this click started carries its id, so a
  // failed or dropped compile downloads nothing.
  const pendingDownloadId = useRef<string>()
  useEffect(() => {
    if (
      pendingDownloadId.current &&
      pdfFile?.downloadId === pendingDownloadId.current
    ) {
      pendingDownloadId.current = undefined
      // Navigating to the URL would fire beforeunload, which the detached PDF
      // window reports to the editor as its closing.
      downloadFileFromUrl(pdfFile.pdfDownloadUrl, '')
    }
  }, [pdfFile])

  const startDownload = useCallback(() => {
    const downloadId = uuid()
    pendingDownloadId.current = downloadId
    startCompile({ compileTrigger: 'download', downloadId })
  }, [startCompile])

  // a complete PDF stays downloadable while another compile runs
  const disabled = isPartialPdf ? compiling : !pdfDownloadUrl

  return { pdfDownloadUrl, isPartialPdf, disabled, startDownload }
}
