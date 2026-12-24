import { useTranslation } from 'react-i18next'
import useSocketListener from '@/features/ide-react/hooks/use-socket-listener'
import useRefreshProjectAccess from '@/features/share-project-modal/hooks/use-refresh-project-access'
import { useProjectContext } from '@/shared/context/project-context'
import { useCanManageAccess } from '@/features/share-project-modal/hooks/use-can-manage-access'
import { useConnectionContext } from '@/features/ide-react/context/connection-context'
import { useModalsContext } from '@/features/ide-react/context/modals-context'
import { useCallback, useEffect, useMemo, useRef } from 'react'
import { debounce } from 'lodash'
import { PublicAccessLevel } from '../../../../../types/public-access-level'
import { useLocation } from '@/shared/hooks/use-location'
import { fileTreeIsInHistory } from '@/features/ide-react/editor/ot-migration-stages'
import type { WorkspacePrivilegeLevel } from '@ol-types/workspaces'

function useSocketListeners() {
  const { t } = useTranslation()
  const { socket } = useConnectionContext()
  const { showGenericMessageModal } = useModalsContext()
  const canManageAccess = useCanManageAccess()
  const { project, updateProject } = useProjectContext()
  const location = useLocation()

  const { refreshMembers, refreshAccessRequests, refreshInvites } =
    useRefreshProjectAccess()

  // batch grants trigger refreshes for each member, so prevent sending one for every person
  // when one would suffice (we handle the whole batch at once, so no possibility of partials)
  const debouncedRefreshMembers = useMemo(
    () => debounce(refreshMembers, 250),
    [refreshMembers]
  )
  useEffect(() => {
    return function cancelPendingRefresh() {
      debouncedRefreshMembers.cancel()
    }
  }, [debouncedRefreshMembers])

  const couldManageAccess = useRef(canManageAccess)
  useEffect(() => {
    if (canManageAccess && !couldManageAccess.current) {
      refreshAccessRequests()
      refreshInvites()
    }
    couldManageAccess.current = canManageAccess
  }, [canManageAccess, refreshAccessRequests, refreshInvites])

  useSocketListener(
    socket,
    'project:access:revoked',
    useCallback(() => {
      showGenericMessageModal(
        t('removed_from_project'),
        t(
          'you_have_been_removed_from_this_project_and_will_be_redirected_to_project_dashboard'
        )
      )

      // redirect to project page before reconnect timer runs out and reloads the page
      const timer = window.setTimeout(() => {
        location.assign('/project')
      }, 5000)

      return () => {
        window.clearTimeout(timer)
      }
    }, [showGenericMessageModal, t, location])
  )

  useSocketListener(
    socket,
    'project:publicAccessLevel:changed',
    useCallback(
      (data: { newAccessLevel?: PublicAccessLevel }) => {
        if (data.newAccessLevel) {
          updateProject({ publicAccessLevel: data.newAccessLevel })
        }
      },
      [updateProject]
    )
  )

  useSocketListener(
    socket,
    'project:collaboratorAccessLevel:changed',
    debouncedRefreshMembers
  )

  const workspace = project?.workspace
  useSocketListener(
    socket,
    'project:workspaceAccessLevel:changed',
    useCallback(
      (data: {
        privilegeLevel?: WorkspacePrivilegeLevel
        defaultPrivilegeLevel?: WorkspacePrivilegeLevel
      }) => {
        if (workspace && data.privilegeLevel) {
          updateProject({
            workspace: {
              ...workspace,
              privilegeLevel: data.privilegeLevel,
              defaultPrivilegeLevel:
                data.defaultPrivilegeLevel ?? workspace.defaultPrivilegeLevel,
            },
          })
        }
      },
      [workspace, updateProject]
    )
  )

  useSocketListener(
    socket,
    'project:membership:changed',
    useCallback(
      (data: {
        members?: boolean
        invites?: boolean
        accessRequests?: boolean
      }) => {
        if (data.members) {
          debouncedRefreshMembers()
        }

        // Only those who can manage access may list access requests; a
        // requester's own `myAccessRequest` comes from the editor bootstrap.
        if (data.accessRequests && canManageAccess) {
          refreshAccessRequests()
        }

        if (data.invites && canManageAccess) {
          refreshInvites()
        }
      },
      [
        canManageAccess,
        debouncedRefreshMembers,
        refreshAccessRequests,
        refreshInvites,
      ]
    )
  )

  useSocketListener(
    socket,
    'rootDocUpdated',
    useCallback(
      (payload: string) => {
        if (fileTreeIsInHistory()) return
        updateProject({ rootDocId: payload })
      },
      [updateProject]
    )
  )

  useSocketListener(
    socket,
    'mainBibliographyDocUpdated',
    useCallback(
      (payload: string) => {
        updateProject({ mainBibliographyDocId: payload })
      },
      [updateProject]
    )
  )

  useSocketListener(
    socket,
    'projectNameUpdated',
    useCallback(
      (payload: string) => {
        updateProject({ name: payload })
      },
      [updateProject]
    )
  )
}

export default useSocketListeners
