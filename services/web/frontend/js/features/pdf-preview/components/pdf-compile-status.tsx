import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocalCompileContext } from '@/shared/context/local-compile-context'
import type { CompileResult } from '../../../../../types/compile'

function PdfCompileStatusMessage() {
  const { compileResult } = useLocalCompileContext()
  const { t } = useTranslation()

  // Remember the previous compile's result, to compare an autocompile's against
  const [results, setResults] = useState<(CompileResult | undefined)[]>([])
  const [current, previous] = results
  if (
    compileResult &&
    compileResult.status !== 'compiling' &&
    compileResult !== current
  ) {
    setResults([compileResult, current])
  }

  if (!compileResult) {
    return null
  }

  const {
    status,
    isAutoCompileOnChange,
    errors = 0,
    warnings = 0,
  } = compileResult

  const failedMessage = () => {
    if (errors > 0 && warnings === 1) {
      return t('compile_failed_with_errors_and_warning', { count: errors })
    }

    if (errors > 0 && warnings > 1) {
      return t('compile_failed_with_errors_and_warnings', {
        count: errors,
        warnings,
      })
    }

    if (errors > 0) {
      return t('compile_failed_with_errors', { count: errors })
    }

    if (warnings > 0) {
      return t('compile_failed_with_warnings', { count: warnings })
    }

    return t('compile_failed')
  }

  if (status === 'compiling') {
    return isAutoCompileOnChange ? null : t('compiling')
  }

  if (
    isAutoCompileOnChange &&
    previous?.status === status &&
    previous.errors === compileResult.errors &&
    previous.warnings === compileResult.warnings
  ) {
    return null
  }

  switch (status) {
    case 'success':
    case 'stopped-on-first-error':
      break
    case 'terminated':
      return t('terminated')
    case 'timedout':
      return t('compile_timed_out')
    case 'autocompile-backoff':
      return null
    default:
      return failedMessage()
  }

  if (errors > 0 && warnings === 1) {
    return t('compile_finished_with_errors_and_warning', { count: errors })
  }

  if (errors > 0 && warnings > 1) {
    return t('compile_finished_with_errors_and_warnings', {
      count: errors,
      warnings,
    })
  }

  if (errors > 0) {
    return t('compile_finished_with_errors', { count: errors })
  }

  if (warnings > 0) {
    return t('compile_finished_with_warnings', { count: warnings })
  }

  return t('compile_finished')
}

// Mounted in the editor layout rather than the PDF pane, which isn't rendered
// in the editor tab while the PDF is detached
export default function PdfCompileStatus() {
  // Keep the live region mounted so screen readers announce changes to its text
  return (
    <div className="visually-hidden" role="status">
      <PdfCompileStatusMessage />
    </div>
  )
}
