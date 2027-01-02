import { UserId } from '../../../../../types/user'
import {
  createContext,
  FC,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import useSocketListener from '@/features/ide-react/hooks/use-socket-listener'
import { useConnectionContext } from '@/features/ide-react/context/connection-context'
import { useIdeReactContext } from '@/features/ide-react/context/ide-react-context'
import { useProjectContext } from '@/shared/context/project-context'
import { useEditorPropertiesContext } from '@/features/ide-react/context/editor-properties-context'
import { useUserContext } from '@/shared/context/user-context'
import { FetchError, postJSON } from '@/infrastructure/fetch-json'
import { captureException } from '@/infrastructure/error-reporter'
import { fileTreeIsInHistory } from '@/features/ide-react/editor/ot-migration-stages'
import useEventListener from '@/shared/hooks/use-event-listener'
import {
  ProjectMetadata,
  TrackChangesStateData,
} from '@/shared/context/types/project-metadata'
import { usePermissionsContext } from '@/features/ide-react/context/permissions-context'

export type TrackChangesState = {
  onForGuests: boolean
  onForMembers: Record<UserId, boolean | undefined>
}

export const TrackChangesStateContext = createContext<
  TrackChangesState | undefined
>(undefined)

type SaveTrackChangesRequestBody = {
  on_for?: Record<UserId, boolean | undefined>
  on_for_guests?: boolean
}

type TrackChangesStateActions = {
  saveTrackChanges: (trackChangesBody: SaveTrackChangesRequestBody) => void
  saveTrackChangesForCurrentUser: (trackChanges: boolean) => void
}

const TrackChangesStateActionsContext = createContext<
  TrackChangesStateActions | undefined
>(undefined)

function withEntry(
  state: TrackChangesStateData,
  key: UserId,
  on: boolean
): TrackChangesStateData {
  const next = { ...state }
  if (on) {
    next[key] = true
  } else {
    delete next[key]
  }
  return next
}

export const TrackChangesStateProvider: FC<React.PropsWithChildren> = ({
  children,
}) => {
  const permissions = usePermissionsContext()
  const { socket } = useConnectionContext()
  const { eventEmitter } = useIdeReactContext()
  const { projectId, project, updateProject, features } = useProjectContext()
  const user = useUserContext()
  const { setWantTrackChanges } = useEditorPropertiesContext()

  const serverValue = useMemo<TrackChangesStateData>(() => {
    if (typeof project?.trackChangesState === 'object') {
      return project.trackChangesState
    } else {
      return {}
    }
  }, [project?.trackChangesState])

  // The current user's choice, shown over whatever state the join payload and
  // broadcasts bring until it has been sent and the server's state agrees.
  const [pending, setPending] = useState<boolean>()
  // The latest choice still to be sent, one request at a time so they reach the server in order.
  const queued = useRef<boolean>()
  const sends = useRef(Promise.resolve())
  const [unsent, setUnsent] = useState(false)

  const trackChangesValue = useMemo(
    () =>
      pending === undefined || !user.id
        ? serverValue
        : withEntry(serverValue, user.id, pending),
    [serverValue, pending, user.id]
  )

  useEffect(() => {
    if (
      pending !== undefined &&
      !unsent &&
      user.id &&
      Boolean(serverValue[user.id]) === pending
    ) {
      setPending(undefined)
    }
  }, [pending, unsent, serverValue, user.id])

  useSocketListener(
    socket,
    'toggle-track-changes',
    useCallback(
      (newValue: ProjectMetadata['trackChangesState']) => {
        updateProject({ trackChangesState: newValue })
      },
      [updateProject]
    )
  )

  useEffect(() => {
    // Derived from the permission, not the per-user track-changes map:
    // link-sharing reviewers have no entry in that map.
    const reviewerMustTrack = permissions.trackedWrite && !permissions.write
    setWantTrackChanges(
      reviewerMustTrack || Boolean(trackChangesValue[user.id ?? '__guests__'])
    )
  }, [
    setWantTrackChanges,
    trackChangesValue,
    user.id,
    permissions.trackedWrite,
    permissions.write,
  ])
  const onForGuests = trackChangesValue.__guests__ === true

  const onForMembers = useMemo(() => {
    const onForMembers: Record<UserId, boolean | undefined> = {}
    for (const key of Object.keys(trackChangesValue)) {
      if (key !== '__guests__') {
        onForMembers[key as UserId] = trackChangesValue[key as UserId]
      }
    }
    return onForMembers
  }, [trackChangesValue])

  const saveTrackChanges = useCallback(
    async (trackChangesBody: SaveTrackChangesRequestBody) => {
      postJSON(`/project/${projectId}/track_changes`, {
        body: trackChangesBody,
      }).catch(error => captureException(error))
    },
    [projectId]
  )

  const sendLatest = useCallback(async () => {
    const trackChanges = queued.current
    if (trackChanges === undefined || !user.id) {
      return
    }
    try {
      // Only the user's own entry: the server refuses a body that changes anyone else's.
      await postJSON(`/project/${projectId}/track_changes`, {
        body: { on_for: { [user.id]: trackChanges } },
      })
    } catch (error) {
      if (!(error instanceof FetchError && error.response)) {
        // Unsent: the next join sends it.
        return
      }
      if (queued.current === trackChanges) {
        setPending(undefined)
      }
    }
    if (queued.current === trackChanges) {
      queued.current = undefined
    }
  }, [projectId, user.id])

  const sendQueued = useCallback(() => {
    sends.current = sends.current
      .then(sendLatest)
      .finally(() => setUnsent(queued.current !== undefined))
  }, [sendLatest])

  const saveTrackChangesForCurrentUser = useCallback(
    async (trackChanges: boolean) => {
      if (!fileTreeIsInHistory()) {
        if (user.id) {
          saveTrackChanges({ on_for: { [user.id]: trackChanges } })
        }
        return
      }
      setPending(trackChanges)
      queued.current = trackChanges
      setUnsent(true)
      sendQueued()
    },
    [sendQueued, saveTrackChanges, user.id]
  )

  useEffect(() => {
    eventEmitter.on('project:joined', sendQueued)
    return () => {
      eventEmitter.off('project:joined', sendQueued)
    }
  }, [eventEmitter, sendQueued])

  const actions = useMemo(
    () => ({
      saveTrackChanges,
      saveTrackChangesForCurrentUser,
    }),
    [saveTrackChanges, saveTrackChangesForCurrentUser]
  )

  useEventListener(
    'toggle-track-changes',
    useCallback(() => {
      if (user.id && features.trackChanges && permissions.write) {
        actions.saveTrackChangesForCurrentUser(!onForMembers[user.id])
      }
    }, [
      actions,
      onForMembers,
      permissions.write,
      features.trackChanges,
      user.id,
    ])
  )

  const value = useMemo(
    () => ({ onForGuests, onForMembers }),
    [onForGuests, onForMembers]
  )

  return (
    <TrackChangesStateActionsContext.Provider value={actions}>
      <TrackChangesStateContext.Provider value={value}>
        {children}
      </TrackChangesStateContext.Provider>
    </TrackChangesStateActionsContext.Provider>
  )
}

export const useTrackChangesStateContext = () => {
  return useContext(TrackChangesStateContext)
}

export const useTrackChangesStateActionsContext = () => {
  const context = useContext(TrackChangesStateActionsContext)
  if (!context) {
    throw new Error(
      'useTrackChangesStateActionsContext is only available inside TrackChangesStateProvider'
    )
  }
  return context
}
