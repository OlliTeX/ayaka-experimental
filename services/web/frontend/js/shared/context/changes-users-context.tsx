import {
  createContext,
  FC,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react'
import { getJSON } from '@/infrastructure/fetch-json'
import { useProjectContext } from '@/shared/context/project-context'
import { useUserContext } from '@/shared/context/user-context'
import { UserId } from '@ol-types/user'
import { useEditorContext } from '@/shared/context/editor-context'
import { debugConsole } from '@/utils/debugging'
import { captureException } from '@/infrastructure/error-reporter'

export type ChangesUser = {
  id: UserId
  email: string
  first_name?: string
  last_name?: string
}

export type ChangesUsers = Map<UserId, ChangesUser>

export const ChangesUsersContext = createContext<ChangesUsers | undefined>(
  undefined
)

const RefreshChangesUserContext = createContext<
  ((userId: UserId) => void) | undefined
>(undefined)

export const ChangesUsersProvider: FC<React.PropsWithChildren> = ({
  children
}) => {
  const { projectId, project } = useProjectContext()
  const { members, owner } = project || {}
  const { isRestrictedTokenMember } = useEditorContext()
  const user = useUserContext()

  const [changesUsers, setChangesUsers] = useState<ChangesUsers>()
  const fetching = useRef(false)
  const fetchQueued = useRef(false)
  const refreshedUserIds = useRef(new Set<UserId>())

  const fetchChangesUsers = useCallback(() => {
    if (fetching.current) {
      fetchQueued.current = true
      return
    }
    fetching.current = true
    getJSON<ChangesUser[]>(`/project/${projectId}/changes/users`)
      .then(data => setChangesUsers(new Map(data.map(item => [item.id, item]))))
      .catch(error => {
        debugConsole.error(error)
        captureException(error)
      })
      .finally(() => {
        fetching.current = false
        if (fetchQueued.current) {
          fetchQueued.current = false
          fetchChangesUsers()
        }
      })
  }, [projectId])

  useEffect(() => {
    if (isRestrictedTokenMember) {
      return
    }
    fetchChangesUsers()
  }, [fetchChangesUsers, isRestrictedTokenMember])

  // One refresh per unknown author, so one the server never returns is not retried.
  const refreshChangesUser = useCallback(
    (userId: UserId) => {
      if (isRestrictedTokenMember || refreshedUserIds.current.has(userId)) {
        return
      }
      refreshedUserIds.current.add(userId)
      fetchChangesUsers()
    },
    [fetchChangesUsers, isRestrictedTokenMember]
  )

  const value = useMemo(() => {
    if (!owner || !members) {
      return
    }
    const value: ChangesUsers = new Map(changesUsers)
    if (user.id && !value.has(user.id)) {
      value.set(user.id, {
        id: user.id,
        email: user.email,
        first_name: user.first_name,
        last_name: user.last_name
      })
    }
    value.set(owner._id, { ...owner, id: owner._id })
    for (const member of members) {
      value.set(member._id, { ...member, id: member._id })
    }
    return value
  }, [members, owner, changesUsers, user])

  return (
    <ChangesUsersContext.Provider value={value}>
      <RefreshChangesUserContext.Provider value={refreshChangesUser}>
        {children}
      </RefreshChangesUserContext.Provider>
    </ChangesUsersContext.Provider>
  )
}

export const useChangesUsersContext = () => {
  return useContext(ChangesUsersContext)
}

export const useRefreshChangesUser = () => {
  return useContext(RefreshChangesUserContext)
}
