import Settings from '@overleaf/settings'

import { fetchNothing } from '@overleaf/fetch-utils'

const PROJECT_HISTORY_URL = `http://${Settings.projectHistory.host}:${Settings.projectHistory.port}`

async function resyncProject(projectId: string): Promise<void> {
  await fetchNothing(`${PROJECT_HISTORY_URL}/project/${projectId}/resync`, {
    method: 'POST',
  })
}

export default resyncProject
