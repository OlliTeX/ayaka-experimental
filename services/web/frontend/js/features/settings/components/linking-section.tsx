import { useState, ElementType } from 'react'
import ZoteroLogo from '@/shared/svgs/zotero-logo'
import MendeleyLogo from '@/shared/svgs/mendeley-logo'
import GithubLogo from '@/shared/svgs/github-logo'
import GitlabLogo from '@/shared/svgs/gitlab-logo'
import GiteaLogo from '@/shared/svgs/gitea-logo'
import DropboxLogo from '@/shared/svgs/dropbox-logo'
import WakaTimeLogo from '@/shared/svgs/wakatime-logo'
import GitLogoOrange from '@/shared/svgs/git-logo-orange'
import { useRailSwitcherEntries } from '@/shared/components/sidebar/rail-switcher-entries'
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

/** owner review 2026-12-22 r4: the sync / reference-manager pages split their
 *  widgets into rail switcher entries, one per provider. The label comes from
 *  the module directory in the widget path, so new providers get a sensible
 *  entry without touching this map. */
const MODULE_LABELS: Record<string, string> = {
  'github-sync': 'GitHub',
  'gitlab-sync': 'GitLab',
  'gitea-sync': 'Gitea',
  dropbox: 'Dropbox',
  wakatime: 'WakaTime',
  'nextcloud-sync': 'Nextcloud',
  webdav: 'WebDAV',
  'git-bridge': 'Git integration',
  // the oauth2-server module's linking card is titled "Git integration"
  'oauth2-server': 'Git integration',
  zotero: 'Zotero',
  mendeley: 'Mendeley',
}

function widgetGroupLabel(path?: string): string {
  const m = path?.match(/modules\/([^/]+)\//)
  const name = m ? m[1] : ''
  return MODULE_LABELS[name] || name || 'Other'
}

/** Unique group labels, in widget order. */
/** owner r11 (J/K): provider logos serve as the rail glyphs */
function providerLogoNode(label: string) {
  const l = label.toLowerCase()
  if (l.includes('zotero')) return <ZoteroLogo size={20} />
  if (l.includes('mendeley')) return <MendeleyLogo size={20} />
  if (l.includes('github')) return <GithubLogo size={20} />
  if (l.includes('gitlab')) return <GitlabLogo size={20} />
  if (l.includes('gitea')) return <GiteaLogo size={20} />
  if (l.includes('dropbox')) return <DropboxLogo size={20} />
  if (l.includes('wakatime')) return <WakaTimeLogo size={20} />
  if (l.includes('git')) return <GitLogoOrange size={20} />
  return null
}

function groupLabels(widgets: { path?: string }[]): string[] {
  const labels: string[] = []
  for (const w of widgets) {
    const l = widgetGroupLabel(w.path)
    if (!labels.includes(l)) labels.push(l)
  }
  return labels
}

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
  const cannotUseAi = getMeta('ol-cannot-use-ai')
  const projectSyncSuccessMessage = getMeta('ol-projectSyncSuccessMessage')
  const projectSyncErrorMessage = getMeta('ol-projectSyncErrorMessage')
  const nextcloudSyncEnabled = getMeta('ol-ExposedSettings').nextcloudSyncEnabled

  // owner r21 (C2): Dropbox must depend on the server-wide app id/secret.
  // useInstanceFeatures().dropbox is false until Settings.dropbox carries real
  // credentials, so the (dead) rail entry + widget are filtered out here —
  // same pattern as the wakatime/nextcloud/webdav gates below.
  const { dropbox } = useInstanceFeatures()
  const webdavEnabled = getMeta('ol-ExposedSettings').webdavEnabled
  const integrationLinkingWidgets = getMeta('ol-hideLinkingWidgets')
    ? []
    : availableIntegrationLinkingWidgets.filter(
        ({ path }) =>
          (wakaTimeEnabled || !path.includes('wakatime')) &&
          (nextcloudSyncEnabled || !path.includes('nextcloud-sync')) &&
          // audit 2026-12-22 r4: the webdav router is env-gated (WEBDAV_ENABLED);
          // without it the widget would fetch /user/webdav/status and 404
          (webdavEnabled || !path.includes('modules/webdav/')) &&
          (dropbox || !path.includes('modules/dropbox/'))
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

  // owner review 2026-12-22 r4: one rail switcher entry per provider group;
  // the content column shows only the active group.
  const groups = groupLabels(allIntegrationLinkingWidgets)
  const [activeGroup, setActiveGroup] = useState('')
  const active = groups.includes(activeGroup) ? activeGroup : groups[0] || ''
  useRailSwitcherEntries(
    groups.map(g => ({ id: g, label: g, icon: 'sync', iconNode: providerLogoNode(g) })),
    active,
    id => setActiveGroup(id)
  )

  if (!renderSyncSection || !allIntegrationLinkingWidgets.length) return null

  const visible = allIntegrationLinkingWidgets.filter(
    w => widgetGroupLabel(w.path) === active
  )

  return (
    <>
      {projectSyncSuccessMessage ? (
        <div className="notification-list">
          <Notification type="success" content={projectSyncSuccessMessage} />
        </div>
      ) : null}
      {projectSyncErrorMessage ? (
        <div className="notification-list">
          <Notification type="error" content={projectSyncErrorMessage} />
        </div>
      ) : null}
      <div className="settings-widgets-container">
        {visible.map((widget, widgetIndex) => (
          <ModuleLinkingWidget
            key={widget.path || `widget-${widgetIndex}`}
            ModuleComponent={Object.values(widget.import)[0]}
            isLast={widgetIndex === visible.length - 1}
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
  const { zotero: zoteroEnabled, mendeley: mendeleyEnabled } =
    useInstanceFeatures()
  const referenceLinkingErrorMessage = getMeta('ol-referenceLinkingErrorMessage')
  // owner r21 (C2): a reference manager is offered only when its server-wide
  // OAuth client id/secret is configured. Filtering the widget list (the source
  // for groups -> rail entries -> content) removes the dead rail entry that
  // useRailSwitcherEntries would otherwise publish before the early return.
  const referenceLinkingWidgets = getMeta('ol-hideLinkingWidgets')
    ? []
    : availableReferenceLinkingWidgets.filter(w => {
        const g = widgetGroupLabel(w.path)
        if (g === 'Zotero') return zoteroEnabled
        if (g === 'Mendeley') return mendeleyEnabled
        return true
      })

  // owner review 2026-12-22 r4: rail switcher per reference manager
  const groups = groupLabels(referenceLinkingWidgets)
  const [activeGroup, setActiveGroup] = useState('')
  const active = groups.includes(activeGroup) ? activeGroup : groups[0] || ''
  useRailSwitcherEntries(
    groups.map(g => ({ id: g, label: g, icon: 'book', iconNode: providerLogoNode(g) })),
    active,
    id => setActiveGroup(id)
  )

  if (!referenceLinkingWidgets.length || !(zoteroEnabled || mendeleyEnabled)) {
    return null
  }

  const visible = referenceLinkingWidgets.filter(
    w => widgetGroupLabel(w.path) === active
  )

  return (
    <>
      {referenceLinkingErrorMessage ? (
        <div className="notification-list">
          <Notification type="error" content={referenceLinkingErrorMessage} />
        </div>
      ) : null}
      <div className="settings-widgets-container">
        {visible.map((widget, widgetIndex) => (
          <ModuleLinkingWidget
            key={widget.path || `widget-${widgetIndex}`}
            ModuleComponent={Object.values(widget.import)[0]}
            isLast={widgetIndex === visible.length - 1}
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