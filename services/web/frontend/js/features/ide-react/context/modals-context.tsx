import {
  createContext,
  useContext,
  FC,
  useCallback,
  useMemo,
  useState,
} from 'react'
import GenericMessageModal, {
  GenericMessageModalOwnProps,
} from '@/features/ide-react/components/modals/generic-message-modal'
import OutOfSyncModal, {
  OutOfSyncModalProps,
} from '@/features/ide-react/components/modals/out-of-sync-modal'
import UnableToSyncModal, {
  UnableToSyncModalData,
} from '@/features/ide-react/components/modals/unable-to-sync-modal'
import ReloadEditorModal, {
  ReloadEditorReason,
} from '@/features/ide-react/components/modals/reload-editor-modal'
import GenericConfirmModal, {
  GenericConfirmModalOwnProps,
} from '../components/modals/generic-confirm-modal'

type ModalsContextValue = {
  genericModalVisible: boolean
  showGenericConfirmModal: (data: GenericConfirmModalOwnProps) => void
  showGenericMessageModal: (
    title: GenericMessageModalOwnProps['title'],
    message: GenericMessageModalOwnProps['message']
  ) => void
  showOutOfSyncModal: (
    editorContent: OutOfSyncModalProps['editorContent']
  ) => void
  showFileTreeOutOfSyncModal: () => void
  showProjectMovedOnModal: () => void
  showUnableToSyncModal: (data: UnableToSyncModalData) => void
}

export const ModalsContext = createContext<ModalsContextValue | undefined>(
  undefined
)

export const ModalsContextProvider: FC<React.PropsWithChildren> = ({
  children,
}) => {
  const [showGenericModal, setShowGenericModal] = useState(false)
  const [showConfirmModal, setShowConfirmModal] = useState(false)
  const [genericMessageModalData, setGenericMessageModalData] =
    useState<GenericMessageModalOwnProps>({ title: '', message: '' })
  const [genericConfirmModalData, setGenericConfirmModalData] =
    useState<GenericConfirmModalOwnProps>({
      title: '',
      message: '',
      onConfirm: () => {},
    })

  const [shouldShowOutOfSyncModal, setShouldShowOutOfSyncModal] =
    useState(false)
  const [outOfSyncModalData, setOutOfSyncModalData] = useState({
    editorContent: '',
  })

  const [shouldShowUnableToSyncModal, setShouldShowUnableToSyncModal] =
    useState(false)
  const [unableToSyncModalData, setUnableToSyncModalData] =
    useState<UnableToSyncModalData>({
      reason: 'offline',
      baseContent: '',
      targetContent: '',
      docName: null,
      rootFolderId: undefined,
      reloadAfterClose: undefined,
    })

  const handleHideGenericModal = useCallback(() => {
    setShowGenericModal(false)
  }, [])

  const handleHideGenericConfirmModal = useCallback(() => {
    setShowConfirmModal(false)
  }, [])

  const handleConfirmGenericConfirmModal = useCallback(() => {
    genericConfirmModalData.onConfirm()
    setShowConfirmModal(false)
  }, [genericConfirmModalData])

  const showGenericMessageModal = useCallback(
    (
      title: GenericMessageModalOwnProps['title'],
      message: GenericMessageModalOwnProps['message']
    ) => {
      setGenericMessageModalData({ title, message })
      setShowGenericModal(true)
    },
    []
  )

  const showGenericConfirmModal = useCallback(
    (data: GenericConfirmModalOwnProps) => {
      setGenericConfirmModalData(data)
      setShowConfirmModal(true)
    },
    []
  )

  const handleHideOutOfSyncModal = useCallback(() => {
    setShouldShowOutOfSyncModal(false)
  }, [])

  const showOutOfSyncModal = useCallback((editorContent: string) => {
    setOutOfSyncModalData({ editorContent })
    setShouldShowOutOfSyncModal(true)
  }, [])

  const [reloadEditorReason, setReloadEditorReason] =
    useState<ReloadEditorReason | null>(null)

  const handleHideReloadEditorModal = useCallback(() => {
    setReloadEditorReason(null)
  }, [])

  const showFileTreeOutOfSyncModal = useCallback(() => {
    setReloadEditorReason('file-tree-out-of-sync')
  }, [])

  const showProjectMovedOnModal = useCallback(() => {
    setReloadEditorReason('project-moved-on')
  }, [])

  const handleHideUnableToSyncModal = useCallback(() => {
    setShouldShowUnableToSyncModal(false)
  }, [])

  const showUnableToSyncModal = useCallback((data: UnableToSyncModalData) => {
    setUnableToSyncModalData(data)
    setShouldShowUnableToSyncModal(true)
    // Both end in a reload, and only this one can let go of kept work.
    setReloadEditorReason(null)
  }, [])

  const value = useMemo<ModalsContextValue>(
    () => ({
      showGenericMessageModal,
      showGenericConfirmModal,
      genericModalVisible: showGenericModal,
      showOutOfSyncModal,
      showFileTreeOutOfSyncModal,
      showProjectMovedOnModal,
      showUnableToSyncModal,
    }),
    [
      showGenericMessageModal,
      showGenericConfirmModal,
      showGenericModal,
      showOutOfSyncModal,
      showFileTreeOutOfSyncModal,
      showProjectMovedOnModal,
      showUnableToSyncModal,
    ]
  )

  return (
    <ModalsContext.Provider value={value}>
      {children}
      <GenericMessageModal
        show={showGenericModal}
        onHide={handleHideGenericModal}
        {...genericMessageModalData}
      />
      <GenericConfirmModal
        show={showConfirmModal}
        onHide={handleHideGenericConfirmModal}
        {...genericConfirmModalData}
        onConfirm={handleConfirmGenericConfirmModal}
      />
      <OutOfSyncModal
        {...outOfSyncModalData}
        show={shouldShowOutOfSyncModal}
        onHide={handleHideOutOfSyncModal}
      />
      <ReloadEditorModal
        reason={reloadEditorReason}
        onHide={handleHideReloadEditorModal}
      />
      <UnableToSyncModal
        {...unableToSyncModalData}
        show={shouldShowUnableToSyncModal}
        onHide={handleHideUnableToSyncModal}
      />
    </ModalsContext.Provider>
  )
}

export function useModalsContext(): ModalsContextValue {
  const context = useContext(ModalsContext)

  if (!context) {
    throw new Error(
      'useModalsContext is only available inside ModalsContextProvider'
    )
  }

  return context
}
