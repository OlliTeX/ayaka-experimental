import { ReactNode, useCallback, useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import Notification from './notification'
import OLButton from '@/shared/components/ol/ol-button'
import getMeta from '@/utils/meta'
import { FetchError } from '@/infrastructure/fetch-json'
import { debugConsole } from '@/utils/debugging'
import {
  declineAccessRequest,
  grantAccessRequest,
  listProjectAccessRequests,
} from '@/features/share-project-modal/utils/api'
import { useLocation } from '@/shared/hooks/use-location'
import { AccessRequestBanner } from '../../../../../../types/project/dashboard/access-request-banner'

type Request = NonNullable<AccessRequestBanner['request']>
type OnHide = (projectId: string) => void

// One banner per owned project with pending access requests. Acting on a
// banner shows the result in place; dismissing it hides it for this page view
// only.
function AccessRequestBanners() {
  const banners = getMeta('ol-accessRequestBanners') || []
  const [hiddenProjectIds, setHiddenProjectIds] = useState<Set<string>>(
    () => new Set(),
  )

  const hide = useCallback((projectId: string) => {
    setHiddenProjectIds((ids) => new Set(ids).add(projectId))
  }, [])

  return (
    <>
      {banners
        .filter((banner) => !hiddenProjectIds.has(banner.projectId))
        .map((banner) =>
          banner.request ? (
            <SingleRequestBanner
              key={banner.projectId}
              banner={banner}
              request={banner.request}
              onHide={hide}
            />
          ) : (
            <MultipleRequestsBanner
              key={banner.projectId}
              banner={banner}
              onHide={hide}
            />
          ),
        )}
    </>
  )
}

// Several requests: link to the share modal, where the owner can act on each.
// The banner may be older than the requests, so check some are still pending
// before sending the owner there.
function MultipleRequestsBanner({
  banner,
  onHide,
}: {
  banner: AccessRequestBanner
  onHide: OnHide
}) {
  const { t } = useTranslation()
  const { assign } = useLocation()
  const [checking, setChecking] = useState(false)
  const [stale, setStale] = useState(false)
  const { projectId, projectName, count } = banner
  const onDismiss = () => onHide(projectId)

  const handleReview = useCallback(() => {
    setChecking(true)
    listProjectAccessRequests(projectId)
      .then(({ editAccessRequests }) => {
        if (editAccessRequests?.length) {
          assign(shareModalUrl(projectId))
        } else {
          setStale(true)
        }
      })
      .catch((error) => {
        // Can't tell, so let the share modal show the current state.
        debugConsole.error(error)
        assign(shareModalUrl(projectId))
      })
      .finally(() => setChecking(false))
  }, [assign, projectId])

  if (stale) {
    return (
      <Notification
        type="info"
        content={
          <BannerText projectId={projectId}>
            <Trans
              i18nKey="access_requests_already_reviewed"
              values={{ projectName }}
              components={[<ProjectLink key="link" projectId={projectId} />]}
              shouldUnescape
              tOptions={{ interpolation: { escapeValue: true } }}
            />
          </BannerText>
        }
        action={
          <OLButton
            variant="link"
            href={shareModalUrl(projectId)}
            aria-describedby={bannerTextId(projectId)}
          >
            {t('view_sharing_settings')}
          </OLButton>
        }
        onDismiss={onDismiss}
      />
    )
  }

  return (
    <Notification
      type="info"
      content={
        <BannerText projectId={projectId}>
          <Trans
            i18nKey="access_request_banner_multiple"
            values={{ count, projectName }}
            components={[<ProjectLink key="link" projectId={projectId} />]}
            shouldUnescape
            tOptions={{ interpolation: { escapeValue: true } }}
          />
        </BannerText>
      }
      action={
        <OLButton
          variant="secondary"
          onClick={handleReview}
          isLoading={checking}
          loadingLabel={t('loading')}
          aria-describedby={bannerTextId(projectId)}
        >
          {t('review')}
        </OLButton>
      }
      onDismiss={onDismiss}
    />
  )
}

type Outcome =
  | 'granted'
  | 'declined'
  | 'already-handled'
  | 'no-slots'
  | 'no-permission'
  | 'error'

// One request: approve or decline it from the banner.
function SingleRequestBanner({
  banner,
  request,
  onHide,
}: {
  banner: AccessRequestBanner
  request: Request
  onHide: OnHide
}) {
  const { t } = useTranslation()
  const [inflight, setInflight] = useState<'approve' | 'decline' | null>(null)
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const { projectId, projectName } = banner
  const onDismiss = () => onHide(projectId)

  const handleError = useCallback((error: unknown) => {
    const fetchError = error instanceof FetchError ? error : null
    const status = fetchError?.response?.status
    // 409: already accepted or declined. 404: the requester is no longer on
    // the project (e.g. their account was deleted). Either way it's stale.
    // A 403 is only the collaborator limit when the server says so; admin
    // check and CSRF failures are 403s too.
    if (status === 409 || status === 404) {
      setOutcome('already-handled')
    } else if (status === 403) {
      setOutcome(
        fetchError?.data?.errorReason === 'edit_collaborator_limit_reached'
          ? 'no-slots'
          : 'no-permission',
      )
    } else {
      debugConsole.error(error)
      setOutcome('error')
    }
  }, [])

  const handleApprove = useCallback(() => {
    setInflight('approve')
    // Same as the share modal: the requester is always emailed the outcome.
    grantAccessRequest(
      projectId,
      request.userId,
      request.privilegeLevel,
      true,
      'project-list',
    )
      .then(() => setOutcome('granted'))
      .catch(handleError)
      .finally(() => setInflight(null))
  }, [handleError, projectId, request])

  const handleDecline = useCallback(() => {
    setInflight('decline')
    declineAccessRequest(projectId, request.userId, true, 'project-list')
      .then(() => setOutcome('declined'))
      .catch(handleError)
      .finally(() => setInflight(null))
  }, [handleError, projectId, request.userId])

  const errorBanner = (message: string) => (
    <Notification
      type="info"
      content={<BannerText projectId={projectId}>{message}</BannerText>}
      action={<ReviewButton projectId={projectId} />}
      onDismiss={onDismiss}
    />
  )

  switch (outcome) {
    // Confirmations stay visible so the result is clear to everyone,
    // including screen reader users, rather than the banner just vanishing.
    case 'granted':
      return (
        <Notification
          type="info"
          content={t('access_granted')}
          onDismiss={onDismiss}
        />
      )
    case 'declined':
      return (
        <Notification
          type="info"
          content={t('access_request_declined')}
          onDismiss={onDismiss}
        />
      )
    case 'already-handled':
      // TODO: add the second line from the design, "They now have <level>
      // access.", once the response says what access the requester has now.
      return (
        <Notification
          type="info"
          title={t('access_request_banner_already_reviewed')}
          content={null}
          onDismiss={onDismiss}
        />
      )
    case 'no-slots':
      return errorBanner(t('access_request_banner_no_slots'))
    case 'no-permission':
      return errorBanner(t('access_request_banner_no_permission'))
    case 'error':
      return errorBanner(t('generic_something_went_wrong'))
  }

  const values = { requester: request.email, projectName }
  const components = [<ProjectLink key="link" projectId={projectId} />]

  return (
    <Notification
      type="info"
      content={
        <BannerText projectId={projectId}>
          {request.privilegeLevel === 'review' ? (
            <Trans
              i18nKey="access_request_banner_reviewer"
              values={values}
              components={components}
              shouldUnescape
              tOptions={{ interpolation: { escapeValue: true } }}
            />
          ) : (
            <Trans
              i18nKey="access_request_banner_editor"
              values={values}
              components={components}
              shouldUnescape
              tOptions={{ interpolation: { escapeValue: true } }}
            />
          )}
        </BannerText>
      }
      action={
        <div className="d-flex gap-2">
          <OLButton
            variant="ghost"
            onClick={handleDecline}
            isLoading={inflight === 'decline'}
            loadingLabel={t('loading')}
            disabled={inflight !== null}
            aria-describedby={bannerTextId(projectId)}
          >
            {t('decline')}
          </OLButton>
          <OLButton
            variant="secondary"
            onClick={handleApprove}
            isLoading={inflight === 'approve'}
            loadingLabel={t('loading')}
            disabled={inflight !== null}
            aria-describedby={bannerTextId(projectId)}
          >
            {t('approve')}
          </OLButton>
        </div>
      }
      onDismiss={onDismiss}
    />
  )
}

// Banners stack, so their identical buttons are described by their own
// banner's text to tell them apart.
function bannerTextId(projectId: string) {
  return `access-request-banner-${projectId}`
}

function BannerText({
  projectId,
  children,
}: {
  projectId: string
  children: ReactNode
}) {
  return <div id={bannerTextId(projectId)}>{children}</div>
}

function ProjectLink({
  projectId,
  children,
}: {
  projectId: string
  children?: ReactNode
}) {
  return <a href={`/project/${projectId}`}>{children}</a>
}

function shareModalUrl(projectId: string) {
  return `/project/${projectId}?share=1`
}

function ReviewButton({ projectId }: { projectId: string }) {
  const { t } = useTranslation()
  return (
    <OLButton
      variant="secondary"
      href={shareModalUrl(projectId)}
      aria-describedby={bannerTextId(projectId)}
    >
      {t('review')}
    </OLButton>
  )
}

export default AccessRequestBanners
