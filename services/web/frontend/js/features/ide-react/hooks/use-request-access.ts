import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useIdeReactContext } from '@/features/ide-react/context/ide-react-context'
import { useProjectContext } from '@/shared/context/project-context'
import { useUserContext } from '@/shared/context/user-context'
import useIsNetworkStalled from '@/features/ide-react/hooks/use-is-network-stalled'
import { RequestedPrivilegeLevel } from '@/shared/context/types/project-metadata'

// Whether the current user can ask the owner for more access, whether they
// already have, and the state of the request modal. Shared by every entry
// point (toolbar button, editor-toolbar toggle, review-mode switcher).
export default function useRequestAccess() {
  const { t } = useTranslation()
  const { permissionsLevel } = useIdeReactContext()
  const { project, updateProject } = useProjectContext()
  const { id: userId } = useUserContext()
  const isNetworkStalled = useIsNetworkStalled()
  const [showModal, setShowModal] = useState(false)

  const openModal = useCallback(() => setShowModal(true), [])
  const closeModal = useCallback(() => setShowModal(false), [])

  // Recorded on the project so every entry point shows it as requested.
  const handleRequested = useCallback(
    (privilegeLevel: RequestedPrivilegeLevel) => {
      updateProject({
        myAccessRequest: {
          privilegeLevel,
          requestedAt: new Date().toISOString(),
        },
      })
      setShowModal(false)
    },
    [updateProject]
  )

  // Once the owner grants *editor* access the requester becomes a named
  // collaborator with nothing left to request, so stop offering it as soon
  // as they show up as an editor in the (live-refetched) members list; their
  // own permissionsLevel only updates on reload. Reviewers are intentionally
  // still offered it: they can request editor access.
  const isNowEditor = Boolean(
    project?.members?.some(
      member => member._id === userId && member.privileges === 'readAndWrite'
    )
  )

  const canRequest =
    (permissionsLevel === 'readOnly' || permissionsLevel === 'review') &&
    Boolean(userId) &&
    // While the network is stalled permissionsLevel can read as readOnly
    // during an out-of-sync/offline lock even though the user really has
    // write access, so offering a request would be misleading.
    // Temporary fix for issue #35882
    !isNetworkStalled &&
    !isNowEditor

  const requestedPrivilegeLevel = project?.myAccessRequest?.privilegeLevel
  const hasRequested = Boolean(requestedPrivilegeLevel)

  const requestedLabel =
    requestedPrivilegeLevel === 'review'
      ? t('reviewer_access_requested')
      : t('edit_access_requested')

  return {
    canRequest,
    hasRequested,
    requestedLabel,
    showModal,
    openModal,
    closeModal,
    handleRequested,
  }
}
