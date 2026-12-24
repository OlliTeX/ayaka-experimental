import importOverleafModules from '../../macros/import-overleaf-module.macro'
import { registerOfflineMode } from './offline-mode'

/**
 * Register offline mode where this build has it; imported for the side
 * effect. Kept apart from `offline-mode.ts` because the macro needs babel, and
 * that file is imported where babel does not run.
 */

const [offlineModule] = importOverleafModules('offlineMode') as
  | [{ import: Parameters<typeof registerOfflineMode>[0] }]
  | []

if (offlineModule) registerOfflineMode(offlineModule.import)
