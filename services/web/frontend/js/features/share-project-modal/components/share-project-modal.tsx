import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react'
import ShareProjectModalContent from './share-project-modal-content'
import { useProjectContext } from '@/shared/context/project-context'
import { useSplitTestContext } from '@/shared/context/split-test-context'
import { sendMB } from '@/infrastructure/event-tracking'
import { useEditorContext } from '@/shared/context/editor-context'
import { useCanManageAccess } from '@/features/share-project-modal/hooks/use-can-manage-access'
import customLocalStorage from '@/infrastructure/local-storage'
import { FetchError } from '@/infrastructure/fetch-json'
import {
  getSharingLink,
  SharingLinkData,
} from '@/features/share-project-modal/utils/api'
import { useConnectionContext } from '@/features/ide-react/context/connection-context'
import useSocketListener from '@/features/ide-react/hooks/use-socket-listener'
import useCollaboratorSlots from '@/features/share-project-modal/hooks/use-collaborator-slots'

export type ProjectAccessType =
  | 'legacyLinkSharing'
  | 'onlyInvitedPeople'
  | `anyoneInXyzWithTheLink.${string}`
  | 'anyoneWithTheLink'

export type ShareProjectContextValue = {
  monitorRequest: <T extends Promise<unknown>>(request: () => T) => T
  inFlight: boolean
  error: string | undefined
  setError: React.Dispatch<
    React.SetStateAction<ShareProjectContextValue['error']>
  >
  successActionMessage: string | undefined
  setSuccessActionMessage: React.Dispatch<
    React.SetStateAction<string | undefined>
  >
  projectAccess: ProjectAccessType | undefined
  setProjectAccess: React.Dispatch<
    React.SetStateAction<ProjectAccessType | undefined>
  >
  sharingLinkData: SharingLinkData | null
  setSharingLinkData: (data: SharingLinkData | null) => void
  copySharingLinkButtonRef: React.RefObject<HTMLButtonElement>
}

const SHOW_MODAL_COOLDOWN_PERIOD = 24 * 60 * 60 * 1000 // 24 hours

const ShareProjectContext = createContext<ShareProjectContextValue | undefined>(
  undefined
)

export function useShareProjectContext() {
  const context = useContext(ShareProjectContext)

  if (!context) {
    throw new Error(
      'useShareProjectContext is only available inside ShareProjectProvider'
    )
  }

  return context
}

type ShareProjectModalProps = {
  handleHide: () => void
  show: boolean
  handleOpen: () => void
  animation?: boolean
}

const ShareProjectModal = React.memo(function ShareProjectModal({
  handleHide,
  show,
  handleOpen,
  animation = true,
}: ShareProjectModalProps) {
  const [inFlight, setInFlight] =
    useState<ShareProjectContextValue['inFlight']>(false)
  const [error, setError] = useState<ShareProjectContextValue['error']>()
  const [sharingLinkData, setSharingLinkData] =
    useState<SharingLinkData | null>(null)
  const copySharingLinkButtonRef = useRef<HTMLButtonElement>(null)
  const [projectAccess, setProjectAccess] = useState<
    ProjectAccessType | undefined
  >()
  const [successActionMessage, setSuccessActionMessage] = useState<
    string | undefined
  >()

  const { project, projectId } = useProjectContext()
  const { isProjectOwner } = useEditorContext()
  const canManageAccess = useCanManageAccess()
  const { publicAccessLevel } = project || {}
  const { hasExceededCollaboratorLimit, haveAnyEditorsBeenDowngraded } =
    useCollaboratorSlots()

  const { splitTestVariants } = useSplitTestContext()

  // show the new share modal if project owner
  // is over collaborator limit or has pending editors (once every 24 hours)
  useEffect(() => {
    if (
      isProjectOwner &&
      (hasExceededCollaboratorLimit || haveAnyEditorsBeenDowngraded)
    ) {
      const localStorageKey = `last-shown-share-modal.${projectId}`
      const lastShownShareModalTime =
        customLocalStorage.getItem(localStorageKey)
      if (
        !lastShownShareModalTime ||
        lastShownShareModalTime + SHOW_MODAL_COOLDOWN_PERIOD < Date.now()
      ) {
        handleOpen()
        customLocalStorage.setItem(localStorageKey, Date.now())
      }
    }
  }, [
    isProjectOwner,
    hasExceededCollaboratorLimit,
    haveAnyEditorsBeenDowngraded,
    handleOpen,
    projectId,
  ])

  // send tracking event when the modal is opened
  useEffect(() => {
    if (show) {
      sendMB('share-modal-opened', {
        splitTestVariant: splitTestVariants['null-test-share-modal'],
        project_id: projectId,
        // NOTE: always true since the sharing-updates split test was removed; kept so analytics stays backwards compatible
        sharingUpdates: true,
        isProjectOwner,
      })
    }
  }, [splitTestVariants, projectId, show, isProjectOwner])

  // reset error when the modal is opened
  useEffect(() => {
    if (show) {
      setError(undefined)
    }
  }, [show])

  const latestSharingLinkRequest = useRef(0)
  const handleShow = useCallback(async () => {
    const request = ++latestSharingLinkRequest.current
    if (!canManageAccess) {
      setSharingLinkData(null)
      setProjectAccess(undefined)
      return
    }

    if (publicAccessLevel === 'tokenBased') {
      setSharingLinkData(null)
      setProjectAccess('legacyLinkSharing')
      return
    }

    try {
      const data = await getSharingLink(projectId)
      if (request !== latestSharingLinkRequest.current) {
        return
      }

      setSharingLinkData(data)

      if (!data.privileges) {
        setProjectAccess('onlyInvitedPeople')
      } else if (data.subscriptionId) {
        setProjectAccess(`anyoneInXyzWithTheLink.${data.subscriptionId}`)
      } else {
        setProjectAccess('anyoneWithTheLink')
      }
    } catch (error) {
      if (request !== latestSharingLinkRequest.current) {
        return
      }
      if (error instanceof FetchError && error.response?.status === 404) {
        setSharingLinkData(null)
        setProjectAccess('onlyInvitedPeople')
        return
      }

      const errorData = (error as { data?: Record<string, string> })?.data
      setError(
        errorData?.errorReason ||
          errorData?.error ||
          'generic_something_went_wrong'
      )
    }
  }, [publicAccessLevel, projectId, canManageAccess])

  useEffect(() => {
    if (show) {
      handleShow()
    }
  }, [show, handleShow])

  const { socket } = useConnectionContext()
  useSocketListener(
    socket,
    'project:membership:changed',
    useCallback(
      (data: { linkSharing?: boolean }) => {
        if (show && data?.linkSharing) {
          handleShow()
        }
      },
      [show, handleShow]
    )
  )

  // close the modal if not in flight
  const cancel = useCallback(() => {
    if (!inFlight) {
      handleHide()
      setSuccessActionMessage(undefined)
    }
  }, [handleHide, inFlight])

  // update `error` and `inFlight` while sending a request
  const monitorRequest = useCallback((request: () => any) => {
    setError(undefined)
    setSuccessActionMessage(undefined)
    setInFlight(true)

    return request()
      .catch((error: { data?: Record<string, string> }) => {
        setError(
          error.data?.errorReason ||
            error.data?.error ||
            'generic_something_went_wrong'
        )
        throw error
      })
      .finally(() => {
        setInFlight(false)
      })
  }, [])

  if (!project) {
    return null
  }

  return (
    <ShareProjectContext.Provider
      value={{
        monitorRequest,
        inFlight,
        error,
        setError,
        successActionMessage,
        setSuccessActionMessage,
        projectAccess,
        setProjectAccess,
        sharingLinkData,
        setSharingLinkData,
        copySharingLinkButtonRef,
      }}
    >
      <ShareProjectModalContent
        animation={animation}
        cancel={cancel}
        show={show}
        projectName={project.name}
      />
    </ShareProjectContext.Provider>
  )
})

export default ShareProjectModal
