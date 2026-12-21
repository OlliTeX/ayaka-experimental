import '../_early-fetch-mock'
import * as React from 'react'
import { Meta } from '@storybook/react-webpack5'
// Module scope: editor modals fetch app APIs on mount; without a session they
// would log 403/401 in Storybook.
const origFetch = window.fetch
window.fetch = async (input: any, init?: any) => {
  const url = typeof input === 'string' ? input : input?.url ?? ''
  if (url.includes('webpack_hmr')) {
    return origFetch(input as any, init)
  }
  return new Response(JSON.stringify({}), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}
import GenericConfirmModal from '@/features/ide-react/components/modals/generic-confirm-modal'
import GenericMessageModal from '@/features/ide-react/components/modals/generic-message-modal'
import OutOfSyncModal from '@/features/ide-react/components/modals/out-of-sync-modal'
import UnableToSyncModal from '@/features/ide-react/components/modals/unable-to-sync-modal'
import ProjectConvertedFromDocumentModal from '@/features/ide-react/components/modals/project-converted-from-document-modal'

/**
 * Coverage for the editor modal components, added 2026-12-21 — the June
 * storybook modals were deleted as stale; these are re-created against the
 * current components.
 */
const meta: Meta = {
  title: 'Editor Modals',
}

export default meta

export const Confirm = (args: any) => (
  <GenericConfirmModal
    {...args}
    title="Confirm action"
    message="Are you sure?"
    onConfirm={() => {}}
  />
)

export const Message = (args: any) => (
  <GenericMessageModal {...args} title="Notice" message="Something happened." />
)

export const OutOfSync = (args: any) => (
  <OutOfSyncModal {...args} show editorContent="content" onHide={() => {}} />
)

export const UnableToSync = (args: any) => (
  <UnableToSyncModal
    {...args}
    show
    baseContent="base"
    targetContent="target"
    docName={null}
    rootFolderId={undefined}
    onHide={() => {}}
  />
)

export const ProjectConvertedFromDocument = (args: any) => (
  <ProjectConvertedFromDocumentModal {...args} onHide={() => {}} />
)