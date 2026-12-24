import { Trans, useTranslation } from 'react-i18next'
import { useDetachCompileContext } from '@/shared/context/detach-compile-context'
import { memo, useMemo } from 'react'
import PdfLogEntry from './pdf-log-entry'
import getMeta from '@/utils/meta'
import { populateEditorRedesignSegmentation } from '@/shared/hooks/use-editor-analytics'
import CompileTimeoutPaywallCard from './compile-timeout-paywall-card'

const extraSearchParams = { itm_content: 'new-editor' }

function TimeoutUpgradePrompt() {
  const { t } = useTranslation()
  const { isProjectOwner } = useDetachCompileContext()

  const { compileTimeout } = getMeta('ol-compileSettings')
  const { enableSubscriptions } = getMeta('ol-ExposedSettings')

  const segmentation = useMemo(
    () =>
      populateEditorRedesignSegmentation({
        'is-owner': isProjectOwner,
        compileTime: compileTimeout,
        location: 'logs',
      }),
    [isProjectOwner, compileTimeout]
  )

  if (enableSubscriptions && isProjectOwner) {
    return (
      <CompileTimeoutPaywallCard
        segmentation={segmentation}
        extraSearchParams={extraSearchParams}
      />
    )
  }

  return (
    <PdfLogEntry
      autoExpand
      headerTitle={t('your_compile_timed_out')}
      formattedContent={
        enableSubscriptions && (
          <>
            <p>
              {t('this_project_exceeded_compile_timeout_limit_on_free_plan')}
            </p>
            <Trans
              i18nKey="tell_the_project_owner_and_ask_them_to_upgrade"
              components={[
                // eslint-disable-next-line react/jsx-key
                <strong />,
              ]}
            />
          </>
        )
      }
      entryAriaLabel={t('your_compile_timed_out')}
      level="error"
    />
  )
}

export default memo(TimeoutUpgradePrompt)
