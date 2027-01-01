import {
  Dispatch,
  SetStateAction,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react'
import { debugConsole } from '@/utils/debugging'
import { useEditorSession } from '@/features/ide-react/context/editor-session-context'
import { useIdeReactContext } from '@/features/ide-react/context/ide-react-context'
import type { Threads } from '../context/threads-context'
import { ThreadsLoader, ThreadsUpdate } from '../utils/threads-loader'

export type ThreadsStatus = {
  /** Neither chat nor the device had the threads to give. */
  loadFailed: boolean
  /** The device refused the threads, so a load that cannot reach chat would not have them. */
  keepFailed: boolean
}

export function useKeptThreads({
  enabled,
  projectId,
  data,
  setData,
}: {
  enabled: boolean
  projectId: string
  data: Threads | undefined
  setData: Dispatch<SetStateAction<Threads | undefined>>
}): { status: ThreadsStatus; update: (update: ThreadsUpdate) => void } {
  const { threads: threadCache } = useEditorSession()
  const { eventEmitter } = useIdeReactContext()

  const [loadFailed, setLoadFailed] = useState(false)
  const [keepFailed, setKeepFailed] = useState(false)

  const loader = useMemo(
    () => new ThreadsLoader(projectId, threadCache, setData, setLoadFailed),
    [projectId, threadCache, setData]
  )

  const update = useCallback(
    (update: ThreadsUpdate) => {
      if (enabled) {
        loader.update(update)
      } else {
        setData(update)
      }
    },
    [enabled, loader, setData]
  )

  useEffect(() => {
    if (!enabled) {
      return
    }
    loader.load()
    // The panel mounts once the project has joined, so a join it sees follows a
    // connection that dropped, over which updates may have been missed.
    const handleProjectJoined = () => loader.load()
    eventEmitter.on('project:joined', handleProjectJoined)
    return () => {
      eventEmitter.off('project:joined', handleProjectJoined)
      loader.stop()
    }
  }, [enabled, eventEmitter, loader])

  useEffect(() => {
    if (!enabled || !data || !loader.showsChatsAnswer) {
      return
    }
    threadCache.keep(data).then(
      () => setKeepFailed(false),
      error => {
        debugConsole.error(error)
        setKeepFailed(true)
      }
    )
  }, [enabled, data, threadCache, loader])

  const status = useMemo(
    () => ({ loadFailed, keepFailed }),
    [loadFailed, keepFailed]
  )
  return { status, update }
}
