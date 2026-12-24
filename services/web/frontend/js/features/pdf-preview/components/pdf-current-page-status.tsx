import { useTranslation } from 'react-i18next'
import { useDetachCompileContext as useCompileContext } from '@/shared/context/detach-compile-context'

export default function PdfCurrentPageStatus() {
  const { t } = useTranslation()
  const {
    canChooseVisibleRegionMode,
    canCompileVisibleRegion,
    compiling,
    regionCompileRequested,
    compileTrigger,
    manualCompileRequested,
    referenceUpdateStatus,
    hasVisibleRegionChain,
    showFullCompileReadyStatus,
    isPartialPdf,
    uncompiled,
  } = useCompileContext()

  if (!canChooseVisibleRegionMode || !canCompileVisibleRegion) {
    return null
  }

  let text: string | null
  if (referenceUpdateStatus === 'failed') {
    text = null
  } else if (referenceUpdateStatus === 'updating-whole-project') {
    text = t('updating_whole_document')
  } else if (referenceUpdateStatus === 'updating') {
    text = t('checking_references')
  } else if (compiling && regionCompileRequested) {
    text =
      compileTrigger === 'scroll'
        ? t('compiling_the_pages_you_are_viewing')
        : t('compiling_pages_in_view')
  } else if (compiling && compileTrigger === 'download') {
    text = t('compiling_whole_document_for_download')
  } else if (compiling && manualCompileRequested) {
    text = t('compiling_whole_document')
  } else if (compiling && !hasVisibleRegionChain) {
    text = t('one_full_compile_first')
  } else if (compiling) {
    text = t('updating_whole_document')
  } else if (uncompiled) {
    text = null
  } else if (showFullCompileReadyStatus) {
    text = t('whole_document_updated')
  } else if (isPartialPdf) {
    text = t('current_page_mode_references_may_be_out_of_date')
  } else {
    text = null
  }

  return (
    <div className="pdf-current-page-status" role="status" aria-live="polite">
      <span>{text}</span>
    </div>
  )
}
