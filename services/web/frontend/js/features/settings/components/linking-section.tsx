import { ElementType } from 'react'
import { useTranslation } from 'react-i18next'
import importOverleafModules from '../../../../macros/import-overleaf-module.macro'
import { useSSOContext, SSOSubscription } from '../context/sso-context'
import { SSOLinkingWidget } from './linking/sso-widget'
import getMeta from '../../../utils/meta'
import { useBroadcastUser } from '@/shared/hooks/user-channel/use-broadcast-user'
import Notification from '@/shared/components/notification'
// @ts-ignore — the module is webpack-resolved via overleafModuleImports in
// the settings page bundle on this deployment.
import useInstanceFeatures from '../../../../../modules/instance-features/frontend/js/use-instance-features'

const availableIntegrationLinkingWidgets = importOverleafModules(
  'integrationLinkingWidgets'
) as any[]
const availableReferenceLinkingWidgets = importOverleafModules(
  'referenceLinkingWidgets'
) as any[]
const availableLangFeedbackLinkingWidgets = importOverleafModules(
  'langFeedbackLinkingWidgets'
) as any[]

const wakaTimeEnabled = getMeta('ol-ExposedSettings').wakaTimeEnabled

type LinkingWidgetProps = {
  ModuleComponent: any
  isLast: boolean
}

function ModuleLinkingWidget({ ModuleComponent, isLast }: LinkingWidgetProps) {
  return (
    <>
      <ModuleComponent />
      {isLast ? null : <hr />}
    </>
  )
}

type SSOLinkingWidgetContainerProps = {
  subscription: SSOSubscription
  isLast: boolean
}

function SSOLinkingWidgetContainer({
  subscription,
  isLast,
}: SSOLinkingWidgetContainerProps) {
  const { t } = useTranslation()
  const { unlink } = useSSOContext()

  let description = ''
  switch (subscription.providerId) {
    case 'collabratec':
      description = t('linked_collabratec_description')
      break
    case 'google':
      description = `${t('login_with_service', {
        service: subscription.provider.name,
      })}.`
      break
    case 'orcid':
      description = t('oauth_orcid_description')
      break
  }

  return (
    <>
      <SSOLinkingWidget
        providerId={subscription.providerId}
        title={subscription.provider.name}
        description={description}
        helpPath={subscription.provider.descriptionOptions?.link}
        linked={subscription.linked}
        linkPath={subscription.provider.linkPath}
        onUnlink={() => unlink(subscription.providerId)}
      />
      {isLast ? null : <hr />}
    </>
  )
}

// Filter out SSO providers that are not allowed to be linked by managed
// users; allow unlinking them when they are already linked.
export function useVisibleSubscriptions() {
  const { subscriptions } = useSSOContext()
  const hideGoogleSSO = getMeta('ol-cannot-link-google-sso')
  const hideOtherThirdPartySSO = getMeta('ol-cannot-link-other-third-party-sso')
  for (const providerId in subscriptions) {
    const isLinked = subscriptions[providerId].linked
    if (providerId === 'google') {
      if (hideGoogleSSO && !isLinked) {
        delete subscriptions[providerId]
      }
    } else if (hideOtherThirdPartySSO && !isLinked) {
      delete subscriptions[providerId]
    }
  }
  return subscriptions
}

/** owner review 2026-12-22 r2 (G): the project-sync block is its own page
 *  (/user/project-synchronisation) and listed in the Account dropdown. */
export function ProjectSynchronisationSection() {
  useBroadcastUser()
  const { t } = useTranslation()
  const cannotUseAi = getMeta('ol-cannot-use-ai')
  const projectSyncSuccessMessage = getMeta('ol-projectSyncSuccessMessage')
  const projectSyncErrorMessage = getMeta('ol-projectSyncErrorMessage')
  const nextcloudSyncEnabled = getMeta('ol-ExposedSettings').nextcloudSyncEnabled

  const integrationLinkingWidgets = getMeta('ol-hideLinkingWidgets')
    ? []
    : availableIntegrationLinkingWidgets.filter(
        ({ path }) =>
          (wakaTimeEnabled || !path.includes('wakatime')) &&
          (nextcloudSyncEnabled || !path.includes('nextcloud-sync'))
      )
  const oauth2ServerComponents = importOverleafModules('oauth2Server') as {
    import: { default: ElementType }
    path: string
  }[]
  const renderSyncSection =
    getMeta('ol-isSaas') ||
    getMeta('ol-gitBridgeEnabled') ||
    wakaTimeEnabled ||
    nextcloudSyncEnabled
  const allIntegrationLinkingWidgets = integrationLinkingWidgets.concat(
    oauth2ServerComponents
  )
  // cannotUseAi is not read here; kept out on purpose (see lang feedback gate)
  void cannotUseAi

  if (!renderSyncSection || !allIntegrationLinkingWidgets.length) return null

  return (
    <>
      <h3 id="project-sync">{t('project_synchronisation')}</h3>
      {projectSyncSuccessMessage ? (
        <div className="notification-list">
          <Notification type="success" content={projectSyncSuccessMessage} />
        </div>
      ) : null}
      {projectSyncErrorMessage ? (
        <Notification type="error" content={projectSyncErrorMessage} />
      ) : null}
      <div className="settings-widgets-container">
        {allIntegrationLinkingWidgets.map(({ import: importObject }, widgetIndex) => (
          <ModuleLinkingWidget
            key={Object.keys(importObject)[0]}
            ModuleComponent={Object.values(importObject)[0]}
            isLast={widgetIndex === allIntegrationLinkingWidgets.length - 1}
          />
        ))}
      </div>
    </>
  )
}

/** owner review 2026-12-22 r2 (G): reference managers (zotero/mendeley
 *  widgets) are their own page (/user/reference-managers). */
export function ReferenceManagersSection() {
  useBroadcastUser()
  const { t } = useTranslation()
  const { zotero: zoteroEnabled, mendeley: mendeleyEnabled } =
    useInstanceFeatures()
  const referenceLinkingErrorMessage = getMeta('ol-referenceLinkingErrorMessage')
  const referenceLinkingWidgets = getMeta('ol-hideLinkingWidgets')
    ? []
    : availableReferenceLinkingWidgets
  if (!referenceLinkingWidgets.length || !(zoteroEnabled || mendeleyEnabled)) {
    return null
  }
  return (
    <>
      <h3 id="references">{t('reference_managers')}</h3>
      {referenceLinkingErrorMessage ? (
        <div className="notification-list">
          <Notification type="error" content={referenceLinkingErrorMessage} />
        </div>
      ) : null}
      <div className="settings-widgets-container">
        {referenceLinkingWidgets.map(({ import: importObject }, widgetIndex) => (
          <ModuleLinkingWidget
            key={Object.keys(importObject)[0]}
            ModuleComponent={Object.values(importObject)[0]}
            isLast={widgetIndex === referenceLinkingWidgets.length - 1}
          />
        ))}
      </div>
    </>
  )
}

/** True when the settings switcher still has linking content left to show
 *  (SSO linked accounts or AI language-feedback widgets); used to gate the
 *  rail entry so no empty section is offered (owner topic F). */
export function hasSettingsLinkingContent(subscriptionCount: number) {
  const langFeedbackVisible =
    availableLangFeedbackLinkingWidgets.length > 0 &&
    !getMeta('ol-cannot-use-ai') &&
    !getMeta('ol-hideLinkingWidgets')
  return langFeedbackVisible || subscriptionCount > 0
}

/** What remains of the old linking section inside /user/settings: SSO linked
 *  accounts and AI language-feedback widgets. Project sync and reference
 *  managers moved to their own routes (owner topic G). */
function LinkingSection() {
  useBroadcastUser()
  const { t } = useTranslation()
  const subscriptions = useVisibleSubscriptions()
  const ssoErrorMessage = getMeta('ol-ssoErrorMessage')
  const cannotUseAi = getMeta('ol-cannot-use-ai')

  const langFeedbackLinkingWidgets = getMeta('ol-hideLinkingWidgets')
    ? []
    : availableLangFeedbackLinkingWidgets
  const haslangFeedbackLinkingWidgets =
    langFeedbackLinkingWidgets.length && !cannotUseAi
  const hasSSOLinkingSection = Object.keys(subscriptions).length > 0

  if (!haslangFeedbackLinkingWidgets && !hasSSOLinkingSection) return null

  return (
    <>
      {haslangFeedbackLinkingWidgets ? (
        <>
          <h3 id="language-feedback">{t('ai_features')}</h3>
          {langFeedbackLinkingWidgets.map(({ import: { default: widget } }, widgetIndex) => (
            <ModuleLinkingWidget
              key={widgetIndex}
              ModuleComponent={widget}
              isLast={widgetIndex === langFeedbackLinkingWidgets.length - 1}
            />
          ))}
        </>
      ) : null}
      {hasSSOLinkingSection ? (
        <>
          <h3 id="linked-accounts">{t('linked_accounts')}</h3>
          {ssoErrorMessage ? (
            <div className="notification-list">
              <Notification
                type="error"
                content={`${t('sso_link_error')}: ${ssoErrorMessage}`}
              />
            </div>
          ) : null}
          <div className="settings-widgets-container">
            {Object.values(subscriptions).map((subscription, subscriptionIndex) => (
              <SSOLinkingWidgetContainer
                key={subscription.providerId}
                subscription={subscription}
                isLast={subscriptionIndex === Object.keys(subscriptions).length - 1}
              />
            ))}
          </div>
        </>
      ) : null}
      {haslangFeedbackLinkingWidgets || hasSSOLinkingSection ? <hr /> : null}
    </>
  )
}

export default LinkingSection