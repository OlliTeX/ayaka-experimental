import * as React from 'react'
import { Meta } from '@storybook/react-webpack5'
import { HistorySidebar } from '@/features/ide-react/components/history-sidebar'
import { FullProjectSearchPanel } from '@/features/ide-react/components/rail/full-project-search-panel'
import { RailHelpShowHotkeysModal } from '@/features/ide-react/components/rail/keyboard-shortcuts'
import FileTreeOutlinePanel from '@/features/file-tree/components/file-tree-outline-panel'
import RailPanel from '@/features/ide-react/components/rail/rail-panel'
import { PanelGroup } from 'react-resizable-panels'
import { ReactContextRoot } from '@/features/ide-react/context/react-context-root'

// Module scope: rail windows fetch app APIs on mount; without a session they
// would log 403/401 in Storybook.
// The rail windows connect to the real-time service via socket.io; stub the
// client so the stories render without a live service.
;(window as any).io = (window as any).io ?? (() => {
  const socket: any = {
    on: () => socket,
    off: () => socket,
    emit: () => socket,
    connect: () => socket,
    close: () => socket,
    id: 'storybook',
  }
  return socket
})
// The connection manager logs this via debugConsole when window.io is not the
// socket.io client; storybook has no real-time service, so filter the noise.
// debugConsole captures console.error by reference at module eval, so patch
// the debugConsole object itself.
import { debugConsole } from '@/utils/debugging'
const origDebugError = debugConsole.error
debugConsole.error = (...args: any[]) => {
  if (typeof args[0] === 'string' && args[0].includes('Socket.io javascript not loaded')) {
    return
  }
  origDebugError(...args)
}
const origFetch = window.fetch
window.fetch = async (input: any, init?: any) => {
  const url = typeof input === 'string' ? input : input?.url ?? ''
  if (url.includes('/storybook') || url.includes('webpack_hmr')) {
    return origFetch(input as any, init)
  }
  return new Response(JSON.stringify([]), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}

/**
 * Coverage for the rail bar windows, added 2026-12-21 — these post-date the
 * last storybook update (2026-06-26).
 */
const meta: Meta = {
  title: 'Rail / Windows',
  decorators: [
    Story => {
      window.metaAttributesCache.set('ol-user', {
        email: 'storybook@example.com',
        name: 'Storybook',
      })
      window.metaAttributesCache.set('ol-navbar', {
        sessionUser: { email: 'storybook@example.com', name: 'Storybook' },
        items: [],
      })
      return (
        <ReactContextRoot>
          <Story />
        </ReactContextRoot>
      )
    },
  ],
}

export default meta

export const HistorySidebarStory = (args: any) => (
  <div style={{ height: 400 }}>
    <HistorySidebar {...args} />
  </div>
)

export const FullProjectSearchPanelStory = (args: any) => (
  <div style={{ height: 400 }}>
    <FullProjectSearchPanel {...args} />
  </div>
)

export const HotkeysModal = (args: any) => (
  <RailHelpShowHotkeysModal {...args} show />
)

export const OutlinePanel = (args: any) => (
  <div style={{ height: 400 }}>
    <FileTreeOutlinePanel {...args} />
  </div>
)

export const Panel = (args: any) => (
  <PanelGroup direction="horizontal">
    <RailPanel
      {...args}
      isReviewPanelOpen={false}
      isHistoryView={false}
      focusMode={false}
      railTabs={[]}
    >
      <div>panel content</div>
    </RailPanel>
  </PanelGroup>
)