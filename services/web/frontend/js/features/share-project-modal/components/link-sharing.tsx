import { useState, useEffect } from 'react'
import { useShareProjectContext } from './share-project-modal'
import { useTranslation } from 'react-i18next'
import { CopyToClipboard } from '@/shared/components/copy-to-clipboard'
import { useProjectContext } from '@/shared/context/project-context'
import { useUserContext } from '@/shared/context/user-context'
import { getJSON } from '../../../infrastructure/fetch-json'
import useAbortController from '@/shared/hooks/use-abort-controller'
import { debugConsole } from '@/utils/debugging'
import getMeta from '@/utils/meta'
import OLRow from '@/shared/components/ol/ol-row'
import OLCol from '@/shared/components/ol/ol-col'
import OLButton from '@/shared/components/ol/ol-button'

type Tokens = {
  readAndWrite: string
  readAndWriteHashPrefix: string
  readAndWritePrefix: string
  readOnly: string
  readOnlyHashPrefix: string
}

export default function LinkSharing() {
  const linkSharingEnabled =
    getMeta('ol-capabilities')?.includes('link-sharing')
  const { projectAccess } = useShareProjectContext()

  if (!linkSharingEnabled || projectAccess !== 'legacyLinkSharing') {
    return null
  }

  return <ReadAndWriteTokenLinks />
}

export function TurnOnLinkSharing({
  onTurnOn,
  disabled,
}: {
  onTurnOn: () => void
  disabled: boolean
}) {
  const { t } = useTranslation()
  return (
    <OLRow className="public-access-level mt-3">
      <OLCol xs={12} className="text-center">
        <strong>{t('link_sharing_is_off_short')}</strong>
        <span>&nbsp;&nbsp;</span>
        <OLButton
          variant="link"
          className="btn-inline-link"
          onClick={onTurnOn}
          disabled={disabled}
        >
          {t('turn_on_link_sharing')}
        </OLButton>
      </OLCol>
    </OLRow>
  )
}

function useProjectTokens() {
  const { projectId } = useProjectContext()
  const [tokens, setTokens] = useState<Tokens | null>(null)
  const { signal } = useAbortController()

  useEffect(() => {
    getJSON(`/project/${projectId}/tokens`, { signal })
      .then(data => setTokens(data))
      .catch(debugConsole.error)
  }, [projectId, signal])

  return tokens
}

function ReadAndWriteTokenLinks() {
  const tokens = useProjectTokens()

  return (
    <OLRow className="public-access-level">
      <OLCol className="access-token-display-area">
        <AccessTokenEditDisplayArea tokens={tokens} />
        <AccessTokenViewDisplayArea tokens={tokens} />
      </OLCol>
    </OLRow>
  )
}

export function ReadOnlyTokenLink() {
  const { t } = useTranslation()
  const tokens = useProjectTokens()

  // `tokens` is null while loading. Without a read-only token the display
  // would never resolve.
  // TODO(#37769): anonymous viewers should not get a Share button at all.
  if (getMeta('ol-anonymous') || (tokens && !tokens.readOnly)) {
    return (
      <OLRow className="public-access-level">
        <OLCol xs={12} className="text-center">
          {t('to_change_access_permissions')}
        </OLCol>
      </OLRow>
    )
  }

  return (
    <OLRow className="public-access-level">
      <OLCol className="access-token-display-area">
        <AccessTokenViewDisplayArea tokens={tokens} />
      </OLCol>
    </OLRow>
  )
}

function AccessToken({
  token,
  tokenHashPrefix,
  path,
  tooltipId,
}: {
  token?: string
  tokenHashPrefix?: string
  path: string
  tooltipId: string
}) {
  const { t } = useTranslation()
  const { isAdmin } = useUserContext()

  if (!token) {
    return (
      <pre className="access-token">
        <span>{t('loading')}…</span>
      </pre>
    )
  }

  let origin = window.location.origin
  if (isAdmin) {
    origin = getMeta('ol-ExposedSettings').siteUrl
  }
  const link = `${origin}${path}${token}${
    tokenHashPrefix ? `#${tokenHashPrefix}` : ''
  }`

  return (
    <div className="access-token">
      <code>{link}</code>
      <CopyToClipboard content={link} tooltipId={tooltipId} kind="button" />
    </div>
  )
}

function AccessTokenEditDisplayArea({ tokens }: { tokens: Tokens | null }) {
  const { t } = useTranslation()

  return (
    <div className="access-token-wrapper">
      <strong className="access-token-wrapper-title">
        {t('anyone_with_link_can_edit')}
      </strong>
      <AccessToken
        token={tokens?.readAndWrite}
        tokenHashPrefix={tokens?.readAndWriteHashPrefix}
        path="/"
        tooltipId="tooltip-copy-link-rw"
      />
    </div>
  )
}

function AccessTokenViewDisplayArea({ tokens }: { tokens: Tokens | null }) {
  const { t } = useTranslation()

  return (
    <div className="access-token-wrapper">
      <strong className="access-token-wrapper-title">
        {t('anyone_with_link_can_view')}
      </strong>
      <AccessToken
        token={tokens?.readOnly}
        tokenHashPrefix={tokens?.readOnlyHashPrefix}
        path="/read/"
        tooltipId="tooltip-copy-link-ro"
      />
    </div>
  )
}
