import { useEffect, useState } from 'react'
import ViewOnlyAccessModalContent from './view-only-access-modal-content'
import customLocalStorage from '@/infrastructure/local-storage'
import { useProjectContext } from '@/shared/context/project-context'
import useCollaboratorSlots from '@/features/share-project-modal/hooks/use-collaborator-slots'
import { useEditorContext } from '@/shared/context/editor-context'
import { useIdeReactContext } from '@/features/ide-react/context/ide-react-context'
import { sendMB } from '@/infrastructure/event-tracking'
import { OLModal } from '@/shared/components/ol/ol-modal'

const ViewOnlyAccessModal = () => {
  const [show, setShow] = useState(false)

  const { isProjectOwner, isPendingEditor, isLinkSharingDowngraded } =
    useEditorContext()
  const { permissionsLevel } = useIdeReactContext()
  const { projectId, project } = useProjectContext()
  const { isUnlimited } = useCollaboratorSlots()
  const members = project?.members

  const handleHide = () => {
    setShow(false)
  }

  // show the view-only access modal if the user is an editor on a project over
  // its collaborator limit (once every week). This covers both named pending
  // editors and link-sharing members who have been downgraded to view-only.
  useEffect(() => {
    const showModalCooldownHours = 24 * 7 // 7 days
    const shouldShowToRestrictedEditor = () => {
      if (isProjectOwner || isUnlimited) {
        return false
      }
      return isPendingEditor || isLinkSharingDowngraded
    }

    if (shouldShowToRestrictedEditor()) {
      const localStorageKey = `last-shown-view-only-access-modal.${projectId}`
      const lastShownNeedEditModalTime =
        customLocalStorage.getItem(localStorageKey)
      if (
        !lastShownNeedEditModalTime ||
        lastShownNeedEditModalTime + showModalCooldownHours * 60 * 60 * 1000 <
          Date.now()
      ) {
        setShow(true)
        customLocalStorage.setItem(localStorageKey, Date.now())
        sendMB('notification-prompt', {
          name: 'link-sharing-collaborator-limit',
        })
      }
    }
  }, [
    isUnlimited,
    isProjectOwner,
    isPendingEditor,
    isLinkSharingDowngraded,
    members,
    permissionsLevel,
    projectId,
  ])

  return show ? (
    <OLModal
      animation
      show={show}
      onHide={() => {
        sendMB('notification-dismiss', {
          name: 'link-sharing-collaborator-limit',
        })
        handleHide()
      }}
      id="editor-over-limit-modal"
    >
      <ViewOnlyAccessModalContent handleHide={handleHide} />
    </OLModal>
  ) : null
}

export default ViewOnlyAccessModal
