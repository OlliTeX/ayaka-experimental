import { useCallback } from 'react'
import {
  listProjectAccessRequests,
  listProjectInvites,
  listProjectMembers,
} from '@/features/share-project-modal/utils/api'
import { useProjectContext } from '@/shared/context/project-context'
import { debugConsole } from '@/utils/debugging'

export default function useRefreshProjectAccess() {
  const { projectId, updateProject } = useProjectContext()

  const refreshMembers = useCallback(() => {
    listProjectMembers(projectId)
      .then(({ members }) => {
        if (members) {
          updateProject({ members })
        }
      })
      .catch(err => {
        debugConsole.error('Error fetching members for project', err)
      })
  }, [projectId, updateProject])

  const refreshAccessRequests = useCallback(() => {
    listProjectAccessRequests(projectId)
      .then(({ editAccessRequests }) => {
        updateProject({ editAccessRequests })
      })
      .catch(err => {
        debugConsole.error('Error fetching access requests for project', err)
      })
  }, [projectId, updateProject])

  const refreshInvites = useCallback(() => {
    listProjectInvites(projectId)
      .then(({ invites }) => {
        if (invites) {
          updateProject({ invites })
        }
      })
      .catch(err => {
        debugConsole.error('Error fetching invites for project', err)
      })
  }, [projectId, updateProject])

  return { refreshMembers, refreshAccessRequests, refreshInvites }
}
