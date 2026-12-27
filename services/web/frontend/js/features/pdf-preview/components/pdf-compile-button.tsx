import { Trans, useTranslation } from 'react-i18next'
import { memo, useCallback } from 'react'
import classNames from 'classnames'
import getMeta from '../../../utils/meta'
import { useDetachCompileContext as useCompileContext } from '../../../shared/context/detach-compile-context'
import { useStopOnFirstError } from '../../../shared/hooks/use-stop-on-first-error'
import * as eventTracking from '../../../infrastructure/event-tracking'
import OLTooltip from '@/shared/components/ol/ol-tooltip'
import {
  OLDropdownToggleCustom,
  OLDropdown,
  OLDropdownDivider,
  OLDropdownHeader,
  OLDropdownItem,
  OLDropdownMenu,
  OLDropdownToggle,
} from '@/shared/components/ol/ol-dropdown-menu'
import OLButton from '@/shared/components/ol/ol-button'
import OLButtonGroup from '@/shared/components/ol/ol-button-group'
import MaterialIcon from '@/shared/components/material-icon'
import { useLayoutContext } from '@/shared/context/layout-context'
import { useCommandProvider } from '@/features/ide-react/hooks/use-command-provider'
import { useProjectContext } from '@/shared/context/project-context'
import { useProjectSettingsContext } from '@/features/ide-settings/context/project-settings-context'
import { usePermissionsContext } from '@/features/ide-react/context/permissions-context'
import { useSetCompilationSettingWithEvent } from '@/features/ide-settings/hooks/use-set-compilation-setting'
import { useUserContext } from '@/shared/context/user-context'
import { useSplitTestContext } from '@/shared/context/split-test-context'
import { isSplitTestEnabled } from '@/utils/splitTestUtils'

const modifierKey = /Mac/i.test(navigator.platform) ? 'Cmd' : 'Ctrl'

function sendEventAndSet<T extends boolean>(
  value: T,
  setter: (value: T) => void,
  settingName: string
) {
  eventTracking.sendMB('recompile-setting-changed', {
    setting: settingName,
    settingVal: value,
  })
  setter(value)
}

function CompileOptions({
  onRecompileFromScratch,
  openProjectSettings,
}: {
  onRecompileFromScratch: () => void
  openProjectSettings: () => void
}) {
  const {
    autoCompile,
    compiling,
    draft,
    setAutoCompile,
    setDraft,
    stopOnFirstError,
    isNetworkStalled,
    canCompileVisibleRegion,
    canChooseVisibleRegionMode,
    rootDocInFolder,
    setVisibleRegionMode,
  } = useCompileContext()
  const { enableStopOnFirstError, disableStopOnFirstError } =
    useStopOnFirstError({ eventSource: 'dropdown' })

  const setVisibleRegionModeWithEvent = useCallback(
    (value: boolean) => {
      eventTracking.sendMB('recompile-setting-changed', {
        setting: 'visible-region-mode',
        settingVal: value ? 'page' : 'document',
      })
      setVisibleRegionMode(value)
    },
    [setVisibleRegionMode]
  )

  const { features, project } = useProjectContext()

  const optimizedCompileEnabled = getMeta('ol-canUseOptimizedCompiles')
  const { optimizedCompiles, setOptimizedCompiles } =
    useProjectSettingsContext()
  const { write } = usePermissionsContext()
  const changeOptimizedCompiles = useSetCompilationSettingWithEvent(
    'optimize-compiles',
    setOptimizedCompiles
  )

  const { id } = useUserContext()
  const projectOwnerId = project?.owner?._id
  const currentUserIsOwner = projectOwnerId === id
  const showUpgradePrompt = getMeta('ol-showUpgradePrompt')

  const { t } = useTranslation()

  // covers both priority and alpha
  const hasPremiumCompile = features?.compileGroup !== 'standard'
  const useRedesignedCompileMenu =
    canChooseVisibleRegionMode ||
    (hasPremiumCompile && isSplitTestEnabled('compile-visible-region'))

  const { splitTestInfo } = useSplitTestContext()
  const visibleRegionFeedbackUrl =
    splitTestInfo['compile-visible-region']?.badgeInfo?.url ||
    '/labs/participate'

  // The two compile modes (Normal / Fast [draft]) are mutually exclusive.
  const setCompileMode = useCallback(
    (mode: 'normal' | 'draft') => {
      eventTracking.sendMB('recompile-setting-changed', {
        setting: 'compile-mode',
        settingVal: mode,
      })
      setDraft(mode === 'draft')
    },
    [setDraft]
  )

  const canOptimizeCompiles =
    optimizedCompileEnabled && write && hasPremiumCompile
  const toggleFasterCompiles = (
    <li role="none">
      <OLDropdownItem
        as="button"
        onClick={() => changeOptimizedCompiles(!optimizedCompiles)}
        leadingIcon={
          optimizedCompiles ? 'check' : <OLDropdownItem.EmptyLeadingIcon />
        }
        disabled={!canOptimizeCompiles}
      >
        {t('reuse_unchanged_images')}
      </OLDropdownItem>
    </li>
  )

  const upgradeInterstitialHref =
    '/user/subscription/choose-your-plan?itm_referrer=faster-compiles&paywall-type=faster-compiles'
  const upgradeForFasterCompiles = currentUserIsOwner && showUpgradePrompt && (
    <li role="none">
      <OLDropdownItem
        leadingIcon="bolt"
        href={upgradeInterstitialHref}
        onClick={() =>
          eventTracking.sendMB('upgrade-button-click', {
            source: 'faster-compiles',
          })
        }
        role="menuitem"
        target="_blank"
        rel="noopener noreferrer"
        className="compile-upgrade-cta"
      >
        {t('upgrade_for_faster_compiles')}
      </OLDropdownItem>
    </li>
  )

  const compileFeedbackOption = (
    <li role="none" className="dropdown-item-text compile-feedback-row">
      <span>
        <Trans
          i18nKey="this_is_new_give_feedback"
          components={{
            a: (
              // eslint-disable-next-line jsx-a11y/anchor-has-content
              <a
                href={visibleRegionFeedbackUrl}
                target="_blank"
                rel="noopener noreferrer"
              />
            ),
          }}
        />
      </span>
    </li>
  )

  const visibleRegionModeOptions = (
    <>
      <li role="none">
        <OLDropdownItem
          as="button"
          onClick={() => setVisibleRegionModeWithEvent(false)}
          leadingIcon={
            !canCompileVisibleRegion ? (
              'check'
            ) : (
              <OLDropdownItem.EmptyLeadingIcon />
            )
          }
        >
          {t('whole_document')}
        </OLDropdownItem>
      </li>
      <li role="none">
        <OLDropdownItem
          as="button"
          onClick={() => setVisibleRegionModeWithEvent(true)}
          disabled={!canChooseVisibleRegionMode || rootDocInFolder}
          className={
            !canChooseVisibleRegionMode || rootDocInFolder
              ? 'compile-page-unavailable'
              : undefined
          }
          description={
            !canChooseVisibleRegionMode
              ? t('current_page_compile_unavailable')
              : rootDocInFolder
                ? t('not_yet_available_when_main_document_in_folder')
                : t('current_page_compile_description')
          }
          trailingIcon={
            !canChooseVisibleRegionMode || rootDocInFolder ? (
              <MaterialIcon type="science" unfilled />
            ) : undefined
          }
          leadingIcon={
            canCompileVisibleRegion ? (
              'check'
            ) : (
              <OLDropdownItem.EmptyLeadingIcon />
            )
          }
        >
          {t('current_page')}
        </OLDropdownItem>
      </li>
      {canChooseVisibleRegionMode && !rootDocInFolder && compileFeedbackOption}
    </>
  )

  const autoCompileModeOption = (
    <li role="none">
      <OLDropdownItem
        as="button"
        onClick={() =>
          sendEventAndSet(!autoCompile, setAutoCompile, 'auto-compile')
        }
        leadingIcon={
          autoCompile ? 'check' : <OLDropdownItem.EmptyLeadingIcon />
        }
      >
        {t('auto_compile')}
      </OLDropdownItem>
    </li>
  )

  const draftModeOption = (
    <li role="none">
      <OLDropdownItem
        as="button"
        onClick={() => setCompileMode(draft ? 'normal' : 'draft')}
        leadingIcon={draft ? 'check' : <OLDropdownItem.EmptyLeadingIcon />}
      >
        {t('skip_images_draft_mode')}
      </OLDropdownItem>
    </li>
  )

  const stopOnFirstErrorOption = (
    <>
      <li role="none">
        <OLDropdownItem
          as="button"
          onClick={enableStopOnFirstError}
          leadingIcon={
            stopOnFirstError ? 'check' : <OLDropdownItem.EmptyLeadingIcon />
          }
        >
          {t('stop_on_first_error')}
        </OLDropdownItem>
      </li>
      <li role="none">
        <OLDropdownItem
          as="button"
          onClick={disableStopOnFirstError}
          leadingIcon={
            !stopOnFirstError ? 'check' : <OLDropdownItem.EmptyLeadingIcon />
          }
        >
          {t('try_to_compile_despite_errors')}
        </OLDropdownItem>
      </li>
    </>
  )

  const recompileFromScratchOption = (
    <li role="none">
      <OLDropdownItem
        as="button"
        onClick={onRecompileFromScratch}
        disabled={compiling || isNetworkStalled}
        aria-disabled={compiling || isNetworkStalled}
      >
        {t('clear_cache_and_recompile')}
      </OLDropdownItem>
    </li>
  )

  const openProjectSettingsOption = (
    <li role="none">
      <OLDropdownItem
        as="button"
        onClick={openProjectSettings}
        disabled={compiling}
        aria-disabled={compiling}
      >
        {t('settings')}
        <MaterialIcon
          type="open_in_new"
          className="ide-settings-tab-link-external px-1"
        />
      </OLDropdownItem>
    </li>
  )

  const visibleRegionDropdown = (
    <>
      <OLDropdownHeader>{t('what_to_compile')}</OLDropdownHeader>
      {visibleRegionModeOptions}
      <OLDropdownDivider />
      <OLDropdownHeader>{t('error_handling')}</OLDropdownHeader>
      {stopOnFirstErrorOption}
      <OLDropdownDivider />
      {autoCompileModeOption}
      {draftModeOption}
      {!hasPremiumCompile && upgradeForFasterCompiles}
      <OLDropdownDivider />
      {recompileFromScratchOption}
      {openProjectSettingsOption}
    </>
  )

  const originalCompileDropdown = (
    <>
      {hasPremiumCompile ? (
        <>
          {autoCompileModeOption}
          <OLDropdownDivider />
          <OLDropdownHeader>{t('speed')}</OLDropdownHeader>
          {draftModeOption}
          {toggleFasterCompiles}
          <OLDropdownDivider />
          <OLDropdownHeader>{t('error_handling')}</OLDropdownHeader>
          {stopOnFirstErrorOption}
          <OLDropdownDivider />
          {recompileFromScratchOption}
          {openProjectSettingsOption}
        </>
      ) : (
        <>
          {upgradeForFasterCompiles}
          {upgradeForFasterCompiles && <OLDropdownDivider />}
          <OLDropdownHeader>{t('error_handling')}</OLDropdownHeader>
          {stopOnFirstErrorOption}
          <OLDropdownDivider />
          {autoCompileModeOption}
          {draftModeOption}
          <OLDropdownDivider />
          {recompileFromScratchOption}
          {openProjectSettingsOption}
        </>
      )}
    </>
  )

  return (
    <>
      {useRedesignedCompileMenu
        ? visibleRegionDropdown
        : originalCompileDropdown}
    </>
  )
}

function DuringCompileActions({
  openProjectSettings,
}: {
  openProjectSettings: () => void
}) {
  const { compiling, stopCompile } = useCompileContext()
  const { t } = useTranslation()

  return (
    <>
      <li role="none">
        <OLDropdownItem
          as="button"
          onClick={() => stopCompile()}
          disabled={!compiling}
          aria-disabled={!compiling}
          variant="danger"
        >
          {t('stop_compile')}
        </OLDropdownItem>
      </li>
      <OLDropdownDivider />
      <li role="none">
        <OLDropdownItem
          as="button"
          onClick={openProjectSettings}
          disabled={!compiling}
          aria-disabled={!compiling}
        >
          {t('settings')}
          <MaterialIcon
            type="open_in_new"
            className="ide-settings-tab-link-external px-4"
          />
        </OLDropdownItem>
      </li>
    </>
  )
}

function PdfCompileButton() {
  const {
    animateCompileDropdownArrow,
    compiling,
    hasChanges,
    startCompile,
    stopCompile,
    recompileFromScratch,
    isNetworkStalled,
    compileVisibleRegion,
    canCompileVisibleRegion,
    regionCompileRequested,
  } = useCompileContext()

  const { t } = useTranslation()

  const wholeCompileActive =
    canCompileVisibleRegion && compiling && !regionCompileRequested

  const { detachRole } = useLayoutContext()

  const openProjectSettings = useCallback(() => {
    window.dispatchEvent(
      new CustomEvent('ui.toggle-settings', { detail: true })
    )
    window.dispatchEvent(
      new CustomEvent('ui.focus-setting', { detail: 'compiler' })
    )
  }, [])

  const fromScratchWithEvent = useCallback(() => {
    eventTracking.sendMB('recompile-setting-changed', {
      setting: 'from-scratch',
    })
    recompileFromScratch()
  }, [recompileFromScratch])

  const tooltipElement = `${canCompileVisibleRegion ? t('compile_page_tooltip') : t('recompile_pdf')} (${modifierKey} + Enter)`

  const dropdownToggleClassName = classNames(
    {
      'detach-compile-button-animate': animateCompileDropdownArrow,
      'btn-striped-animated': hasChanges,
      'compile-button-network-stalled': isNetworkStalled,
    },
    'no-left-border',
    'dropdown-button-toggle',
    'compile-dropdown-toggle'
  )

  const buttonClassName = classNames(
    'align-items-center py-0 no-left-radius px-3',
    'compile-button',
    {
      'btn-striped-animated': hasChanges,
      'compile-button-network-stalled': isNetworkStalled,
      'compile-button-whole-compile-active': wholeCompileActive,
    }
  )

  useCommandProvider(
    () => [
      {
        id: 'compile',
        handler: () => startCompile(),
        label: t('recompile'),
        disabled: compiling || isNetworkStalled,
      },
      {
        id: 'stop-compile',
        handler: () => stopCompile(),
        label: t('stop_compile'),
        disabled: !compiling,
      },
      {
        id: 'recompile-from-scratch',
        handler: fromScratchWithEvent,
        label: t('clear_cache_and_recompile'),
        disabled: compiling || isNetworkStalled,
      },
      ...(canCompileVisibleRegion
        ? [
            {
              id: 'compile-visible-region',
              handler: () => compileVisibleRegion(),
              label: t('compile_visible_region'),
              disabled: compiling || isNetworkStalled,
            },
          ]
        : []),
    ],
    [
      startCompile,
      t,
      compiling,
      stopCompile,
      fromScratchWithEvent,
      isNetworkStalled,
      canCompileVisibleRegion,
      compileVisibleRegion,
    ]
  )

  return (
    <>
      <OLDropdown as={OLButtonGroup} className="compile-button-group">
        <OLTooltip
          description={tooltipElement}
          id="compile"
          tooltipProps={{ className: 'keyboard-tooltip' }}
          overlayProps={{
            delay: { show: 500, hide: 0 },
            placement: detachRole === 'detached' ? 'bottom' : undefined,
          }}
        >
          <OLButton
            variant="primary"
            disabled={isNetworkStalled}
            aria-disabled={wholeCompileActive || undefined}
            isLoading={compiling && !wholeCompileActive}
            onClick={() => {
              if (wholeCompileActive) {
                return
              }
              if (canCompileVisibleRegion) {
                compileVisibleRegion()
              } else {
                startCompile()
              }
            }}
            className={buttonClassName}
            loadingLabel={`${t('compiling')}…`}
          >
            {canCompileVisibleRegion ? t('recompile_page') : t('recompile')}
          </OLButton>
        </OLTooltip>

        <OLDropdownToggle
          as={OLDropdownToggleCustom}
          split
          variant="primary"
          id="pdf-recompile-dropdown"
          size="sm"
          aria-label={t('toggle_compile_options_menu')}
          disabled={isNetworkStalled}
          className={dropdownToggleClassName}
        />

        <OLDropdownMenu>
          {!compiling && (
            <CompileOptions
              onRecompileFromScratch={fromScratchWithEvent}
              openProjectSettings={openProjectSettings}
            />
          )}
          {compiling && (
            <DuringCompileActions openProjectSettings={openProjectSettings} />
          )}
        </OLDropdownMenu>
      </OLDropdown>
      {canCompileVisibleRegion && (
        <OLTooltip
          type="label"
          description={t('recompile_whole_pdf')}
          shortcut={`${modifierKey} + Shift + Enter`}
          id="compile-whole"
          tooltipProps={{ className: 'keyboard-tooltip' }}
          overlayProps={{
            delay: { show: 500, hide: 0 },
            placement: detachRole === 'detached' ? 'bottom' : undefined,
          }}
        >
          <OLButton
            variant="secondary"
            size="sm"
            disabled={(compiling && !wholeCompileActive) || isNetworkStalled}
            isLoading={wholeCompileActive}
            loadingLabel={`${t('compiling')}…`}
            onClick={() =>
              startCompile({ compileTrigger: 'whole-document-button' })
            }
            className="compile-button-whole"
          >
            <MaterialIcon type="restart_alt" />
          </OLButton>
        </OLTooltip>
      )}
    </>
  )
}

export default memo(PdfCompileButton)
