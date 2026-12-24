import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FetchError } from '@/infrastructure/fetch-json'
import { sendMB } from '@/infrastructure/event-tracking'
import OLFormCheckbox from '@/shared/components/ol/ol-form-checkbox'
import { useProjectContext } from '@/shared/context/project-context'
import useCollaboratorSlots, {
  needsNewSlot,
} from '@/features/share-project-modal/hooks/use-collaborator-slots'
import useRefreshProjectAccess from '@/features/share-project-modal/hooks/use-refresh-project-access'
import {
  declineAccessRequests,
  grantAccessRequests,
  MAX_BULK_ACCESS_REQUESTS,
} from '@/features/share-project-modal/utils/api'
import { useShareProjectContext } from './share-project-modal'
import AccessRequestActions from './access-request-actions'
import type { AccessRequestSelection } from './access-requests'
import type { ShareModalScreen } from './share-project-modal-content'

type BulkAction = 'accept' | 'decline'

const SELECTED_COUNT_ID = 'access-requests-selected-count'

export default function AccessRequestsBulkBar({
  selectedRequestIds,
  setSelectedRequestIds,
  setScreen,
}: AccessRequestSelection & {
  setScreen: React.Dispatch<React.SetStateAction<ShareModalScreen>>
}) {
  const { t } = useTranslation()
  const { projectId, project, updateProject } = useProjectContext()
  const { inFlight, monitorRequest, setError, setSuccessActionMessage } =
    useShareProjectContext()
  const { slotsLeft } = useCollaboratorSlots()
  const { refreshMembers, refreshAccessRequests } = useRefreshProjectAccess()
  const selectAllRef = useRef<HTMLInputElement | null>(null)
  // The server's slot count from a refused grant. It only applies to the
  // selection it was refused for, so changing the selection clears it.
  const [refusedForLimit, setRefusedForLimit] = useState<{
    selection: AccessRequestSelection['selectedRequestIds']
    slotsLeft: number
  }>()

  const editAccessRequests = useMemo(
    () => project?.editAccessRequests ?? [],
    [project]
  )
  const selected = editAccessRequests.filter(request =>
    selectedRequestIds.has(request._id)
  )
  const allSelected = selected.length === editAccessRequests.length
  const someSelected = selected.length > 0 && !allSelected

  // react-bootstrap has no prop for the indeterminate state
  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = someSelected
    }
  }, [someSelected])

  const serverSlotsLeft =
    refusedForLimit?.selection === selectedRequestIds
      ? refusedForLimit.slotsLeft
      : undefined
  const availableSlots = Math.min(slotsLeft, serverSlotsLeft ?? Infinity)
  const needingSlots = selected.filter(needsNewSlot).length
  const overSlots = needingSlots > availableSlots
  const acceptableCount =
    selected.length -
    needingSlots +
    Math.max(0, Math.min(needingSlots, availableSlots))
  const overBatchLimit = selected.length > MAX_BULK_ACCESS_REQUESTS

  let warning: string | undefined
  if (overBatchLimit) {
    warning = t('you_can_act_on_up_to_n_requests_at_once', {
      count: MAX_BULK_ACCESS_REQUESTS,
    })
  } else if (overSlots) {
    warning = t('n_can_be_accepted', { count: acceptableCount })
  }

  const handleError = (error: unknown) => {
    const status =
      error instanceof FetchError ? error.response?.status : undefined
    const data = error instanceof FetchError ? error.data : undefined

    if (
      status === 409 &&
      data?.errorReason === 'access_request_already_handled'
    ) {
      // Nothing was applied. Drop the handled rows (pruning deselects them)
      // and leave the rest selected for the owner to confirm again.
      const handledIds = new Set<string>(data.userIds ?? [])
      const remaining = editAccessRequests.filter(
        request => !handledIds.has(request._id)
      )
      updateProject({ editAccessRequests: remaining })
      setError('some_access_requests_already_handled')
      if (remaining.length === 0) {
        setScreen('project-access')
      }
      return
    }

    if (
      status === 403 &&
      data?.errorReason === 'edit_collaborator_limit_reached'
    ) {
      // Shown in the bar instead, next to the selection it applies to
      setError(undefined)
      setRefusedForLimit({
        selection: selectedRequestIds,
        slotsLeft: data.slotsLeft ?? 0,
      })
      refreshMembers()
      return
    }

    if (status === 429) {
      setError('too_many_requests')
    }
    // The batch is all or nothing, so refetching shows which it was; pruning
    // drops anything that was applied from the selection.
    refreshMembers()
    refreshAccessRequests()
  }

  const act = (action: BulkAction) => {
    const userIds = selected.map(request => request._id)
    const sendRequest = () => {
      if (action === 'accept') {
        const grants = selected.map(request => ({
          userId: request._id,
          privilegeLevel: request.privilegeLevel,
        }))
        return grantAccessRequests(projectId, grants, true, 'share-modal')
      }
      return declineAccessRequests(projectId, userIds, true, 'share-modal')
    }
    monitorRequest(sendRequest)
      .then(() => {
        const actedIds = new Set<string>(userIds)
        const remaining = editAccessRequests.filter(
          request => !actedIds.has(request._id)
        )
        updateProject({ editAccessRequests: remaining })
        setSelectedRequestIds(new Set())
        setSuccessActionMessage(
          action === 'accept'
            ? t('requests_accepted', { count: userIds.length })
            : t('requests_declined', { count: userIds.length })
        )
        sendMB('project-access-requests-bulk-actioned', {
          project_id: projectId,
          action,
          count: userIds.length,
        })
        if (remaining.length === 0) {
          setScreen('project-access')
        }
      })
      .catch(handleError)
  }

  return (
    <div
      className="access-requests-bulk-bar flex-grow-1 d-flex align-items-center gap-3"
      role="group"
      aria-label={t('actions_for_selected_requests')}
    >
      <OLFormCheckbox
        id="access-requests-select-all"
        inputRef={selectAllRef}
        label={t('select_all')}
        checked={allSelected}
        disabled={inFlight}
        onChange={event =>
          setSelectedRequestIds(
            event.target.checked
              ? new Set(editAccessRequests.map(request => request._id))
              : new Set()
          )
        }
      />
      <span
        id={SELECTED_COUNT_ID}
        className="ms-auto text-end"
        role="status"
        aria-live="polite"
      >
        {t('n_selected', { count: selected.length })}
        {warning && (
          <>
            {' · '}
            <span className="text-warning">{warning}</span>
          </>
        )}
      </span>
      <AccessRequestActions
        onAccept={() => act('accept')}
        onDecline={() => act('decline')}
        disabled={inFlight}
        acceptDisabled={Boolean(warning)}
        declineDisabled={overBatchLimit}
        describedById={SELECTED_COUNT_ID}
      />
    </div>
  )
}
