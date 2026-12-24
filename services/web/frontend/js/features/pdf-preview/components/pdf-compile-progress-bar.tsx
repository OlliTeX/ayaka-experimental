import { memo } from 'react'
import classNames from 'classnames'
import { useTranslation } from 'react-i18next'
import { useDetachCompileContext as useCompileContext } from '@/shared/context/detach-compile-context'

// While a compile runs in the experiment, an indeterminate bar shows under
// the PDF toolbar: dashed for a page compile and solid for a whole one.
// Other projects render nothing.
function PdfCompileProgressBar() {
  const { t } = useTranslation()
  const { compiling, canChooseVisibleRegionMode, regionCompileRequested } =
    useCompileContext()

  if (!compiling || !canChooseVisibleRegionMode) {
    return null
  }

  return (
    <div className="pdf-compile-progress">
      <div
        className={classNames('pdf-compile-progress-track', {
          'pdf-compile-progress-page': regionCompileRequested,
        })}
        role="progressbar"
        aria-label={t('compiling')}
      >
        <div className="pdf-compile-progress-bar" />
      </div>
    </div>
  )
}

export default memo(PdfCompileProgressBar)
