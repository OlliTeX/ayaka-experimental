import { useTranslation } from 'react-i18next'
import { useDetachCompileContext as useCompileContext } from '../../../shared/context/detach-compile-context'
import { useProjectContext } from '@/shared/context/project-context'
import { isSmallDevice } from '@/infrastructure/event-tracking'
import OLTooltip from '@/shared/components/ol/ol-tooltip'
import OLButton from '@/shared/components/ol/ol-button'
import MaterialIcon from '@/shared/components/material-icon'
import { useEditorAnalytics } from '@/shared/hooks/use-editor-analytics'
import usePdfDownload from '../hooks/use-pdf-download'

function PdfHybridDownloadButton() {
  const { showLogs } = useCompileContext()
  const { pdfDownloadUrl, isPartialPdf, disabled, startDownload } =
    usePdfDownload()
  const { sendEvent } = useEditorAnalytics()
  const { projectId } = useProjectContext()
  const { t } = useTranslation()

  if (showLogs) {
    return null
  }
  let description = t('download_pdf')
  if (isPartialPdf) {
    description = t('compile_whole_document_to_download_pdf')
  } else if (!pdfDownloadUrl) {
    description = t('please_compile_pdf_before_download')
  }

  function handleOnClick(e: React.MouseEvent) {
    if (disabled || isPartialPdf) {
      e.preventDefault()
    }
    if (disabled) {
      return
    }
    sendEvent('download-pdf-button-click', {
      projectId,
      location: 'pdf-preview',
      isSmallDevice,
    })
    if (isPartialPdf) {
      startDownload()
    }
  }

  return (
    <OLTooltip
      id="download-pdf"
      type={isPartialPdf || !pdfDownloadUrl ? 'description' : 'label'}
      description={description}
      overlayProps={{ placement: 'bottom' }}
    >
      <OLButton
        onClick={handleOnClick}
        variant="link"
        className="pdf-toolbar-btn"
        draggable={false}
        data-disabled={disabled}
        disabled={disabled}
        download
        href={pdfDownloadUrl || '#'}
        target="_blank"
        style={{ pointerEvents: 'auto' }}
        aria-label={t('download_pdf')}
      >
        <MaterialIcon type="download" />
      </OLButton>
    </OLTooltip>
  )
}

export default PdfHybridDownloadButton
