import Settings from '@overleaf/settings'
import { verifyProjectWithErrorContext } from '../storage/lib/backupVerifier.ts'

const HEALTH_CHECK_PROJECTS = Settings.healthCheckProjects

export async function smokeTest() {
  if (!Array.isArray(HEALTH_CHECK_PROJECTS)) {
    throw new Error('expected healthCheckProjects to be an array')
  }
  if (HEALTH_CHECK_PROJECTS.length !== 2) {
    throw new Error('expected 2 healthCheckProjects')
  }
  if (!HEALTH_CHECK_PROJECTS.some(id => id.length === 24)) {
    throw new Error('expected mongo id in healthCheckProjects')
  }
  if (!HEALTH_CHECK_PROJECTS.some(id => id.length < 24)) {
    throw new Error('expected postgres id in healthCheckProjects')
  }

  for (const historyId of HEALTH_CHECK_PROJECTS) {
    await verifyProjectWithErrorContext(historyId)
  }
}
