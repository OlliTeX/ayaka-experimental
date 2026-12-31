import {
  createContext,
  useContext,
  useEffect,
  FC,
  useCallback,
  useMemo,
  useState,
  useRef,
} from 'react'
import { useIdeReactContext } from '@/features/ide-react/context/ide-react-context'
import { useConnectionContext } from '@/features/ide-react/context/connection-context'
import { captureException } from '@/infrastructure/error-reporter'
import { sendMB } from '@/infrastructure/event-tracking'
import useEventListener from '@/shared/hooks/use-event-listener'
import useSocketListener from '@/features/ide-react/hooks/use-socket-listener'
import { useModalsContext } from '@/features/ide-react/context/modals-context'
import { usePermissionsContext } from '@/features/ide-react/context/permissions-context'
import { useTranslation } from 'react-i18next'
import { IdeEvents } from '@/features/ide-react/create-ide-event-emitter'
import { useProjectFiles } from '@/features/ide-react/hooks/use-project-files'
import { useEditorManagerContext } from './editor-manager-context'
import {
  extractMetaFromSnapshot,
  teardownWorker,
  MetaCache,
} from '../util/extract-metadata-from-snapshot'

export type Command = {
  caption: string
  snippet: string
  meta: string
  score: number
}

export type DocumentMetadata = {
  labels: string[]
  packages: Record<string, Command[]>
  packageNames: string[]
}

type DocumentsMetadata = Record<string, DocumentMetadata>

export const MetadataContext = createContext<
  | {
      commands: Command[]
      labels: Set<string>
      packageNames: Set<string>
    }
  | undefined
>(undefined)

export const MetadataProvider: FC<React.PropsWithChildren> = ({ children }) => {
  const { t } = useTranslation()
  const { eventEmitter, projectJoined } = useIdeReactContext()
  const { socket } = useConnectionContext()
  const permissions = usePermissionsContext()
  const { showGenericMessageModal } = useModalsContext()
  const { files, refresh } = useProjectFiles()
  const { openDocs } = useEditorManagerContext()

  const [documents, setDocuments] = useState<DocumentsMetadata>({})

  const abortControllerRef = useRef<AbortController | null>(null)
  const packageMappingRef = useRef<Record<string, Command[]> | null>(null)
  const clientMetaTimerRef = useRef<number | null>(null)
  const pendingBroadcastRef = useRef(false)
  const broadcastAbortControllerRef = useRef<AbortController | null>(null)
  const metaCacheRef = useRef<MetaCache>(new Map())
  const metadataWorkerRef = useRef<Promise<Worker> | null>(null)

  useEffect(() => {
    return () => {
      window.clearTimeout(clientMetaTimerRef.current ?? undefined)
      abortControllerRef.current?.abort()
      broadcastAbortControllerRef.current?.abort()
      const workerPromise = metadataWorkerRef.current
      metadataWorkerRef.current = null
      if (workerPromise) {
        workerPromise.then(worker => {
          teardownWorker()
          worker.terminate()
        })
      }
    }
  }, [])

  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent('project:metadata', { detail: documents })
    )
  }, [documents])

  const loadProjectMetaFromClient = useCallback(async () => {
    if (!files) {
      return
    }
    try {
      abortControllerRef.current?.abort()
      abortControllerRef.current = new AbortController()
      const signal = abortControllerRef.current.signal

      if (!packageMappingRef.current) {
        const module =
          await import('@/features/source-editor/languages/latex/completions/data/package-mapping.mjs')
        packageMappingRef.current = module.default
      }
      if (signal.aborted) {
        return
      }

      await refresh(signal)

      if (signal.aborted) {
        return
      }

      const t0 = performance.now()
      // Started on first use: a worker torn down while it loads reports an error.
      metadataWorkerRef.current ??=
        import('../util/create-metadata-worker').then(
          ({ createMetadataWorker }) => createMetadataWorker()
        )
      const worker = await metadataWorkerRef.current
      const { result: projectMeta, cache } = await extractMetaFromSnapshot(
        worker,
        files,
        packageMappingRef.current,
        metaCacheRef.current
      )

      if (signal.aborted) {
        return
      }

      metaCacheRef.current = cache
      setDocuments(projectMeta)

      sendMB('frontend-metadata-scan', {
        duration: Math.ceil(performance.now() - t0),
      })
    } catch (error) {
      captureException(error as Error)
    }
  }, [files, refresh])

  const broadcastOnceSaved = useCallback(async () => {
    broadcastAbortControllerRef.current?.abort()
    const controller = new AbortController()
    broadcastAbortControllerRef.current = controller
    try {
      // No timeout: the other clients read the edit from the server.
      await openDocs.awaitBufferedOps(controller.signal)
      if (!controller.signal.aborted) {
        socket.emit('broadcastMetadataUpdated', () => {})
      }
    } catch (error) {
      captureException(error as Error)
    }
  }, [openDocs, socket])

  const scheduleLoadMetaFromClient = useCallback(
    (shouldBroadcast: boolean) => {
      if (shouldBroadcast) {
        pendingBroadcastRef.current = true
      }

      if (clientMetaTimerRef.current != null) {
        window.clearTimeout(clientMetaTimerRef.current)
      }

      clientMetaTimerRef.current = window.setTimeout(() => {
        clientMetaTimerRef.current = null
        const broadcast = pendingBroadcastRef.current
        pendingBroadcastRef.current = false
        // Apart from extracting, so other clients re-extract even if this
        // extraction times out or fails.
        if (broadcast) {
          broadcastOnceSaved()
        }
        loadProjectMetaFromClient()
      }, 2000)
    },
    [broadcastOnceSaved, loadProjectMetaFromClient]
  )

  useEffect(() => {
    const handleEntityDeleted = ({
      detail: [entity],
    }: CustomEvent<IdeEvents['entity:deleted']>) => {
      if (entity.type === 'doc') {
        // No broadcast: entity:deleted fires on every client.
        scheduleLoadMetaFromClient(false)
      }
    }

    eventEmitter.on('entity:deleted', handleEntityDeleted)

    return () => {
      eventEmitter.off('entity:deleted', handleEntityDeleted)
    }
  }, [eventEmitter, scheduleLoadMetaFromClient])

  useEffect(() => {
    if (!socket) {
      return
    }

    const handleMetadataUpdated = (senderId: string) => {
      if (senderId === socket.publicId) {
        // We sent this broadcast, so we've already done the extraction
        return
      }
      scheduleLoadMetaFromClient(false)
    }

    socket.on('metadata:updated', handleMetadataUpdated)
    return () => {
      socket.removeListener('metadata:updated', handleMetadataUpdated)
    }
  }, [socket, scheduleLoadMetaFromClient])

  // TODO: remove with the doc metadata route, once no web server from before
  // client-only extraction can answer it with broadcastDocMeta.
  const handleBroadcastDocMeta = useCallback(() => {
    scheduleLoadMetaFromClient(false)
  }, [scheduleLoadMetaFromClient])

  useSocketListener(socket, 'broadcastDocMeta', handleBroadcastDocMeta)

  const handleMetadataOutdated = useCallback(() => {
    scheduleLoadMetaFromClient(true)
  }, [scheduleLoadMetaFromClient])

  useEventListener('editor:metadata-outdated', handleMetadataOutdated)

  const canWrite = permissions.write || permissions.trackedWrite

  useEffect(() => {
    if (projectJoined && canWrite && files) {
      loadProjectMetaFromClient()
    }
  }, [projectJoined, canWrite, files, loadProjectMetaFromClient])

  useEffect(() => {
    const handleProjectJoined = ({
      detail: [{ project }],
    }: CustomEvent<IdeEvents['project:joined']>) => {
      if (project.deletedByExternalDataSource) {
        showGenericMessageModal(
          t('project_renamed_or_deleted'),
          t('project_renamed_or_deleted_detail')
        )
      }
    }

    eventEmitter.once('project:joined', handleProjectJoined)

    return () => {
      eventEmitter.off('project:joined', handleProjectJoined)
    }
  }, [eventEmitter, showGenericMessageModal, t])

  const value = useMemo(() => {
    const docs = Object.values(documents)

    return {
      commands: docs.flatMap(doc => Object.values(doc.packages).flat()),
      labels: new Set(docs.flatMap(doc => doc.labels)),
      packageNames: new Set(docs.flatMap(doc => doc.packageNames)),
    }
  }, [documents])

  return (
    <MetadataContext.Provider value={value}>
      {children}
    </MetadataContext.Provider>
  )
}

export function useMetadataContext() {
  const context = useContext(MetadataContext)

  if (!context) {
    throw new Error(
      'useMetadataContext is only available inside MetadataProvider'
    )
  }

  return context
}
