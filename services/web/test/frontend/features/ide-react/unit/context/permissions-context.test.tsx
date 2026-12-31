// Disable prop type checks for test harnesses
import { FC, PropsWithChildren, useMemo } from 'react'
import { render, waitFor } from '@testing-library/react'
import { expect } from 'chai'
import {
  PermissionsProvider,
  usePermissionsContext,
} from '@/features/ide-react/context/permissions-context'
import { ConnectionContext } from '@/features/ide-react/context/connection-context'
import { IdeReactContext } from '@/features/ide-react/context/ide-react-context'
import { SnapshotContext } from '@/features/ide-react/context/snapshot-context'
import { ProjectContext } from '@/shared/context/project-context'
import type { Permissions } from '@/features/ide-react/types/permissions'

const PROJECT_ID = '65b9d7fb2a1b2c3d4e5f6a70'

describe('PermissionsProvider', function () {
  function renderPermissions({
    abandonedWorkSent,
  }: {
    /** Left out to render outside the editor. */
    abandonedWorkSent?: boolean
  } = {}) {
    let latest: Permissions | undefined
    const seen: boolean[] = []

    const Capture: FC = () => {
      latest = usePermissionsContext()
      seen.push(latest.write)
      return null
    }

    const Harness: FC<
      PropsWithChildren<{
        forceDisconnected?: boolean
        abandonedWorkSent?: boolean
      }>
    > = ({ forceDisconnected = false, abandonedWorkSent }) => {
      const connection = useMemo(
        () => ({ connectionState: { forceDisconnected } }) as any,
        [forceDisconnected]
      )
      const project = useMemo(
        () =>
          ({
            projectId: PROJECT_ID,
            project: { _id: PROJECT_ID },
            features: { trackChanges: true },
          }) as any,
        []
      )
      const snapshot = useMemo(
        () => ({ abandonedWorkSent }) as any,
        [abandonedWorkSent]
      )
      const permissions = (
        <PermissionsProvider>
          <Capture />
        </PermissionsProvider>
      )
      return (
        <ConnectionContext.Provider value={connection}>
          <ProjectContext.Provider value={project}>
            <IdeReactContext.Provider
              value={{ permissionsLevel: 'owner' } as any}
            >
              {abandonedWorkSent === undefined ? (
                permissions
              ) : (
                <SnapshotContext.Provider value={snapshot}>
                  {permissions}
                </SnapshotContext.Provider>
              )}
            </IdeReactContext.Provider>
          </ProjectContext.Provider>
        </ConnectionContext.Provider>
      )
    }

    let state = { forceDisconnected: false, abandonedWorkSent }
    const { rerender } = render(<Harness {...state} />)
    const update = (next: Partial<typeof state>) => {
      state = { ...state, ...next }
      rerender(<Harness {...state} />)
    }
    return {
      get: () => latest!,
      seen,
      /** Drop the connection, or bring it back, as the connection context would. */
      setForceDisconnected: (forceDisconnected: boolean) =>
        update({ forceDisconnected }),
      setAbandonedWorkSent: (abandonedWorkSent: boolean) =>
        update({ abandonedWorkSent }),
    }
  }

  beforeEach(function () {
    window.metaAttributesCache.set('ol-project_id', PROJECT_ID)
    window.metaAttributesCache.set('ol-otMigrationStage', 11)
  })

  it('should let the tab edit once other editors’ work is in', async function () {
    const harness = renderPermissions({ abandonedWorkSent: true })
    await waitFor(() => expect(harness.get().write).to.be.true)
  })

  it('should not publish write on the very first render', function () {
    // Captured during render, the only place the difference shows.
    const harness = renderPermissions({ abandonedWorkSent: true })
    expect(harness.seen[0], 'write on the first render').to.be.false
  })

  it('should hold the tab read-only while other editors’ work is being sent', async function () {
    const harness = renderPermissions({ abandonedWorkSent: false })

    await new Promise(resolve => setTimeout(resolve, 50))
    expect(harness.get().write).to.be.false
    expect(harness.get().trackedWrite).to.be.false
    // Still a reader, and still able to comment: only writing is withheld.
    expect(harness.get().read).to.be.true
    expect(harness.get().comment).to.be.true
  })

  it('should let the tab edit once that work has been sent', async function () {
    const harness = renderPermissions({ abandonedWorkSent: false })
    await waitFor(() => expect(harness.get().write).to.be.false)

    harness.setAbandonedWorkSent(true)
    await waitFor(() => expect(harness.get().write).to.be.true)
    expect(harness.get().trackedWrite).to.be.true
  })

  it('should stay read-only across a reconnect while that work is being sent', async function () {
    const harness = renderPermissions({ abandonedWorkSent: false })
    await waitFor(() => expect(harness.get().write).to.be.false)

    harness.setForceDisconnected(true)
    expect(harness.get().write).to.be.false

    harness.setForceDisconnected(false)
    expect(harness.get().write, 'writable again after reconnecting').to.be.false
    expect(harness.get().trackedWrite).to.be.false
  })

  it('should let a tab edit outside the editor, with nothing to wait for', async function () {
    const harness = renderPermissions()
    await waitFor(() => expect(harness.get().write).to.be.true)
  })

  describe('below the stage where the file tree lives in history', function () {
    beforeEach(function () {
      window.metaAttributesCache.set('ol-otMigrationStage', 1)
    })

    it('should be writable from the first render', async function () {
      const harness = renderPermissions({ abandonedWorkSent: true })
      expect(harness.get().write).to.be.true
      await new Promise(resolve => setTimeout(resolve, 50))
      expect(harness.get().write).to.be.true
    })
  })
})
