import { useCommandProvider } from '@/features/ide-react/hooks/use-command-provider'
import DropdownMenuItem from '@/shared/components/dropdown/dropdown-menu-item'
import OLTooltip from '@/shared/components/ol/ol-tooltip'
import { isSmallDevice, sendMB } from '@/infrastructure/event-tracking'
import usePdfDownload from '@/features/pdf-preview/hooks/use-pdf-download'
import { useProjectContext } from '@/shared/context/project-context'
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { useEditorAnalytics } from '@/shared/hooks/use-editor-analytics'

export const DownloadProjectZip = () => {
  const { t } = useTranslation()
  const { projectId } = useProjectContext()
  const sendDownloadEvent = useCallback(() => {
    sendMB('download-zip-button-click', {
      projectId,
      location: 'project-name-dropdown',
      isSmallDevice,
    })
  }, [projectId])

  useCommandProvider(
    () => [
      {
        id: 'download-as-source-zip',
        href: `/project/${projectId}/download/zip`,
        label: t('download_as_source_zip'),
      },
    ],
    [t, projectId]
  )

  return (
    <DropdownMenuItem
      href={`/project/${projectId}/download/zip`}
      target="_blank"
      rel="noreferrer"
      onClick={sendDownloadEvent}
    >
      {t('download_as_source_zip')}
    </DropdownMenuItem>
  )
}

export const DownloadProjectPDF = () => {
  const { t } = useTranslation()
  // pdfDownloadUrl is only set for a complete PDF, so a partial one has no
  // link to open: downloading it compiles the whole document first
  const { pdfDownloadUrl, isPartialPdf, disabled, startDownload } =
    usePdfDownload()
  const { projectId } = useProjectContext()
  const { sendEvent } = useEditorAnalytics()
  const download = useCallback(
    (location?: string) => {
      sendEvent('download-pdf-button-click', {
        projectId,
        location,
        isSmallDevice,
      })
      if (isPartialPdf) {
        startDownload()
      }
    },
    [isPartialPdf, projectId, sendEvent, startDownload]
  )

  useCommandProvider(
    () => [
      {
        id: 'download-pdf',
        disabled,
        href: pdfDownloadUrl,
        handler: ({ location }) => {
          download(location)
        },
        label: t('download_as_pdf'),
      },
    ],
    [t, disabled, pdfDownloadUrl, download]
  )

  const button = (
    <DropdownMenuItem
      href={pdfDownloadUrl}
      target="_blank"
      rel="noreferrer"
      onClick={() => download('project-name-dropdown')}
      disabled={disabled}
    >
      {t('download_as_pdf')}
    </DropdownMenuItem>
  )

  if (disabled || isPartialPdf) {
    return (
      <OLTooltip
        id="tooltip-download-pdf-unavailable"
        description={
          isPartialPdf
            ? t('compile_whole_document_to_download_pdf')
            : t('please_compile_pdf_before_download')
        }
        overlayProps={{ placement: 'right', delay: 0 }}
      >
        <span>{button}</span>
      </OLTooltip>
    )
  } else {
    return button
  }
}
