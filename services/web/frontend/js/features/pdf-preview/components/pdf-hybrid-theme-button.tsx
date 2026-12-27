import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { useDetachCompileContext as useCompileContext } from '../../../shared/context/detach-compile-context'
import OLIconButton from '@/shared/components/ol/ol-icon-button'

export const PdfHybridThemeButton = () => {
  const { t } = useTranslation()
  const {
    pdfViewer,
    darkModePdf,
    setDarkModePdf,
    activeOverallTheme,
    showLogs,
  } = useCompileContext()

  const onClick = useCallback(() => {
    setDarkModePdf(!darkModePdf)
  }, [darkModePdf, setDarkModePdf])

  if (activeOverallTheme !== 'dark') {
    return null
  }

  if (pdfViewer !== 'pdfjs') {
    // We can't affect the theme of the embedded viewer
    return null
  }

  if (showLogs) {
    // Don't show the button when logs are shown
    return null
  }

  const tooltipText = darkModePdf
    ? t('showing_pdf_preview_with_inverted_colors')
    : t('invert_pdf_preview_colors')

  return (
    <OLIconButton
      icon="invert_colors"
      accessibilityLabel={tooltipText}
      variant="link"
      active={darkModePdf}
      className="pdf-toolbar-btn toolbar-item theme-toggle-btn"
      onClick={onClick}
      style={{ position: 'relative' }}
      tooltip={{ overlayProps: { placement: 'bottom' } }}
    />
  )
}
