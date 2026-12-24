import express from 'express'
const router = express.Router()
import { getAuthHandlers } from '../middleware/security.ts'
import projectImportController from '../controllers/project_import.ts'

const { basic: handleBasicAuth } = getAuthHandlers()

router.post(
  '/projects/:project_id/import',
  handleBasicAuth,
  projectImportController.importSnapshot
)

router.post(
  '/projects/:project_id/legacy_import',
  handleBasicAuth,
  projectImportController.importSnapshot
)

router.post(
  '/projects/:project_id/changes',
  handleBasicAuth,
  projectImportController.importChanges
)

router.post(
  '/projects/:project_id/legacy_changes',
  handleBasicAuth,
  projectImportController.importChanges
)

router.post(
  '/projects/:project_id/changes/apply',
  handleBasicAuth,
  projectImportController.applyChange
)

router.post(
  '/projects/:project_id/set_content',
  handleBasicAuth,
  projectImportController.setContent
)

router.post(
  '/projects/:project_id/flush',
  handleBasicAuth,
  projectImportController.flushChanges
)

router.post(
  '/projects/:project_id/expire',
  handleBasicAuth,
  projectImportController.expireProject
)

export default router
