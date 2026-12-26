import Settings from '@overleaf/settings'
import { expressify } from '@overleaf/promise-utils'
import Features from '../../../../app/src/infrastructure/Features.mjs'
import AuthenticationController from '../../../../app/src/Features/Authentication/AuthenticationController.mjs'
import SessionManager from '../../../../app/src/Features/Authentication/SessionManager.mjs'
import UserGetter from '../../../../app/src/Features/User/UserGetter.mjs'
import { isConfigured } from '../../../workbench/app/src/WorkbenchAiClient.mjs'
import { resolveWorkbenchLane } from '../../../workbench/app/src/LlmBridge.mjs'
import { isFeatureOn } from './UserFeatures.mjs'

// Reports which features this user can use: those the instance has, unless an
// admin turned them off for the user (user.features, the admin panel's
// switches). The bundled UI of each feature hides itself by this answer.
// (Need login to avoid abuse)
// 1. githubSync: whether GitHub Sync is enabled
//    (env var GITHUB_SYNC_ENABLED; via Features.hasFeature, same as git-bridge)
//    gitlabSync: whether GitLab Sync is enabled (env var GITLAB_SYNC_ENABLED;
//    the gitlab-sync module sets Settings.gitlabSync only when enabled)
//    giteaSync: whether Gitea Sync is enabled (env var GITEA_SYNC_ENABLED;
//    the gitea-sync module sets Settings.giteaSync only when enabled)
//    *SyncOAuthLink: whether the OAuth "Link" button is offered for that
//    provider (<PROVIDER>_SYNC_OAUTH_LINK_ENABLED=false hides the button and
//    makes the router skip the OAuth start route)
//    dropbox: whether Dropbox sync is enabled (env var DROPBOX_ENABLED;
//    the dropbox module sets Settings.dropbox only when enabled)
//    gitBridge: whether git-bridge is enabled (env var GIT_BRIDGE_ENABLED)
// 2. zotero / mendeley: whether each reference-manager integration is usable
//    on this instance. Site requirement: a provider's UI (settings
//    "Reference managers" section, editor Integrations card, picker menu
//    entries) is hidden whenever its OAuth client id and/or secret is not
//    configured — with credentials missing the Link button can never work.
//    Credentials therefore gate both providers, read from the seeded
//    Settings (the modules seed them at boot from the env vars, keeping any
//    pre-seeded site_settings value) so this flag stays consistent with the
//    modules' route gates and the bib-editor module's /bib/services gate.

export function referenceManagerFeatureFlags({ zoteroCredentials, mendeleyCredentials }) {
  return {
    zotero: Boolean(zoteroCredentials),
    mendeley: Boolean(mendeleyCredentials),
  }
}

function referenceManagerCredentials(id) {
  const s = Settings[id]
  if (!s) return false
  if (id === 'mendeley') {
    return (
      s.enabled !== false && !!(s.clientID || s.clientId) && !!s.clientSecret
    )
  }
  return !!(s.clientKey || s.clientID) && !!s.clientSecret
}
// AI is per user through its own /workbench/access.

export default {
  apply(webRouter) {
    webRouter.get(
      '/system/features',
      AuthenticationController.requireLogin(),
      expressify(async (req, res) => {
        const userId = SessionManager.getLoggedInUserId(req.session)
        const user = await UserGetter.promises.getUser(userId, { features: 1 })
        // overleaf-lab (2026-11, BYO phase 1): `ai` is USER-SCOPED — true when
        // the operator gateway is configured OR this user can resolve an LLM
        // lane (BYO row / site provider). The workbench UI gates its composer
        // on this flag (useInstanceFeatures -> useAiAccess), so without this
        // change BYO users get an inert (disabled) composer even though
        // /workbench/chat itself works.
        let ai = isConfigured()
        if (!ai && userId) {
          try {
            ai = Boolean(await resolveWorkbenchLane(userId))
          } catch {
            ai = false
          }
        }
        res.json({
          ai,
          githubSync:
            Features.hasFeature('github-sync') && isFeatureOn(user, 'github'),
          gitlabSync:
            Boolean(Settings.gitlabSync) && isFeatureOn(user, 'gitlab'),
          giteaSync: Boolean(Settings.giteaSync) && isFeatureOn(user, 'gitea'),
          githubSyncOAuthLink: Boolean(Settings.githubSync?.oauthLinkEnabled),
          gitlabSyncOAuthLink: Boolean(Settings.gitlabSync?.oauthLinkEnabled),
          giteaSyncOAuthLink: Boolean(Settings.giteaSync?.oauthLinkEnabled),
          // owner r21 (C1): like zotero/mendeley, Dropbox is gated on the
          // server-wide app id + app secret being present, not merely on the
          // module being enabled — an empty key must read as "not configured"
          // so the entry stays hidden until real credentials are seeded.
          dropbox:
            Boolean(
              Settings.dropbox?.appKey && Settings.dropbox?.appSecret
            ) && isFeatureOn(user, 'dropbox'),
          webdav: Boolean(Settings.webdav),
          ...referenceManagerFeatureFlags({
            zoteroCredentials:
              referenceManagerCredentials('zotero') &&
              isFeatureOn(user, 'zotero'),
            mendeleyCredentials:
              referenceManagerCredentials('mendeley') &&
              isFeatureOn(user, 'mendeley'),
          }),
          gitBridge:
            Features.hasFeature('git-bridge') && isFeatureOn(user, 'gitBridge'),
        })
      })
    )
  },
}
