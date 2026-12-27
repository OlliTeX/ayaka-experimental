import { useTranslation } from 'react-i18next'
import { memo } from 'react'
import classnames from 'classnames'
import { useDetachCompileContext } from '../../../shared/context/detach-compile-context'
import OLTooltip from '@/shared/components/ol/ol-tooltip'
import OLButton from '@/shared/components/ol/ol-button'

const modifierKey = /Mac/i.test(navigator.platform) ? 'Cmd' : 'Ctrl'

function DetachCompileButton() {
  const { t } = useTranslation()
  const {
    compiling,
    startCompile,
    compileVisibleRegion,
    canCompileVisibleRegion,
    hasChanges,
    isNetworkStalled,
  } = useDetachCompileContext()

  const tooltipElement = `${canCompileVisibleRegion ? t('compile_page_tooltip') : t('recompile_pdf')} (${modifierKey} + Enter)`

  return (
    <div className="detach-compile-button-container ms-1">
      <OLTooltip
        id="detach-compile"
        description={tooltipElement}
        tooltipProps={{ className: 'keyboard-tooltip' }}
        overlayProps={{ delay: { show: 500, hide: 0 } }}
      >
        <OLButton
          variant="primary"
          onClick={() =>
            canCompileVisibleRegion ? compileVisibleRegion() : startCompile()
          }
          disabled={isNetworkStalled}
          className={classnames('detach-compile-button', {
            'btn-striped-animated': hasChanges,
            'detach-compile-button-disabled': compiling || isNetworkStalled,
            'compile-button-network-stalled': isNetworkStalled,
          })}
          size="sm"
          isLoading={compiling}
          loadingLabel={t('compiling')}
        >
          {canCompileVisibleRegion ? t('recompile_page') : t('recompile')}
        </OLButton>
      </OLTooltip>
    </div>
  )
}

export default memo(DetachCompileButton)
