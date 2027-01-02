import { act, renderHook, waitFor } from '@testing-library/react'
import { expect } from 'chai'
import fetchMock from 'fetch-mock'
import { FC, PropsWithChildren } from 'react'
import {
  EditorProviders,
  PROJECT_ID,
  USER_ID,
} from '../../../helpers/editor-providers'
import {
  TrackChangesStateProvider,
  useTrackChangesStateActionsContext,
  useTrackChangesStateContext,
} from '@/features/review-panel/context/track-changes-state-context'
import { useEditorPropertiesContext } from '@/features/ide-react/context/editor-properties-context'
import { useIdeReactContext } from '@/features/ide-react/context/ide-react-context'
import { useProjectContext } from '@/shared/context/project-context'
import { PermissionsLevel } from '@/features/ide-react/types/permissions'
import { TrackChangesStateData } from '@/shared/context/types/project-metadata'
import { UserId } from '../../../../../types/user'
import { Project } from '../../../../../types/project'
import { FileTreeDataContext } from '@/shared/context/file-tree-data-context'
import { SnapshotContext } from '@/features/ide-react/context/snapshot-context'

const MockSnapshotProvider: FC<PropsWithChildren> = ({ children }) => (
  <SnapshotContext.Provider
    value={
      {
        historyOt: true,
        historyOtReady: true,
        abandonedWorkSent: true,
        fileTreeFromHistory: true,
        snapshot: undefined,
        snapshotVersion: 0,
      } as any
    }
  >
    {children}
  </SnapshotContext.Provider>
)

const MockFileTreeDataProvider: FC<PropsWithChildren> = ({ children }) => (
  <FileTreeDataContext.Provider
    value={
      {
        fileTreeData: undefined,
        fileCount: 0,
        fileTreeReadOnly: true,
        hasFolders: false,
        selectedEntities: [],
        setSelectedEntities: () => {},
        dispatchRename: () => {},
        dispatchMove: () => {},
        dispatchDelete: () => {},
        dispatchCreateFolder: () => {},
        dispatchCreateDoc: () => {},
        dispatchCreateFile: () => {},
      } as any
    }
  >
    {children}
  </FileTreeDataContext.Provider>
)

function makeWrapper(
  permissionsLevel: PermissionsLevel
): FC<PropsWithChildren> {
  const scope = {
    editor: {
      sharejs_doc: {
        getTrackingChanges: () => false,
        getInflightOp: () => null,
        getPendingOp: () => null,
        setTrackChangesUserId: () => {},
      },
    },
  }
  const Wrapper: FC<PropsWithChildren> = ({ children }) => (
    <EditorProviders
      permissionsLevel={permissionsLevel}
      features={{ trackChanges: true }}
      scope={scope}
      providers={{
        SnapshotProvider: MockSnapshotProvider,
        FileTreeDataProvider: MockFileTreeDataProvider,
      }}
    >
      <TrackChangesStateProvider>{children}</TrackChangesStateProvider>
    </EditorProviders>
  )
  Wrapper.displayName = 'TestWrapper'
  return Wrapper
}

describe('TrackChangesStateProvider', function () {
  it('forces track changes on for a reviewer with no per-user track-changes entry', async function () {
    const { result } = renderHook(() => useEditorPropertiesContext(), {
      wrapper: makeWrapper('review'),
    })
    await waitFor(() => expect(result.current.wantTrackChanges).to.be.true)
  })

  it('does not force track changes on for an editor with no per-user track-changes entry', async function () {
    const { result } = renderHook(() => useEditorPropertiesContext(), {
      wrapper: makeWrapper('readAndWrite'),
    })
    await waitFor(() => expect(result.current).not.to.be.undefined)
    expect(result.current.wantTrackChanges).to.be.false
  })

  describe('in a project whose file tree is not in history', function () {
    const URL = `/project/${PROJECT_ID}/track_changes`

    beforeEach(function () {
      fetchMock.removeRoutes().clearHistory()
    })

    afterEach(function () {
      fetchMock.removeRoutes().clearHistory()
    })

    it('sends the choice once and does not resend it when the project is joined again', async function () {
      fetchMock.post(URL, { throws: new TypeError('Failed to fetch') })
      const { result } = renderHook(
        () => ({
          actions: useTrackChangesStateActionsContext(),
          wantTrackChanges: useEditorPropertiesContext().wantTrackChanges,
          eventEmitter: useIdeReactContext().eventEmitter,
        }),
        { wrapper: makeWrapper('readAndWrite') }
      )

      act(() => {
        result.current.actions.saveTrackChangesForCurrentUser(true)
      })
      await waitFor(() =>
        expect(fetchMock.callHistory.calls(URL)).to.have.length(1)
      )
      expect(
        JSON.parse(fetchMock.callHistory.calls(URL)[0].options.body as string)
      ).to.deep.equal({ on_for: { [USER_ID]: true } })
      expect(result.current.wantTrackChanges).to.be.false

      act(() => {
        result.current.eventEmitter.emit('project:joined', {
          project: {} as Project,
          permissionsLevel: 'readAndWrite',
        })
      })
      expect(fetchMock.callHistory.calls(URL)).to.have.length(1)
    })
  })

  describe('in a project whose file tree is in history', function () {
    const URL = `/project/${PROJECT_ID}/track_changes`
    const OTHER_USER_ID = '0123456789abcdef01234567' as UserId

    beforeEach(function () {
      window.metaAttributesCache.set('ol-otMigrationStage', 11)
      fetchMock.removeRoutes().clearHistory()
    })

    afterEach(function () {
      fetchMock.removeRoutes().clearHistory()
    })

    function renderTrackChangesState() {
      return renderHook(
        () => ({
          actions: useTrackChangesStateActionsContext(),
          state: useTrackChangesStateContext(),
          wantTrackChanges: useEditorPropertiesContext().wantTrackChanges,
          eventEmitter: useIdeReactContext().eventEmitter,
          updateProject: useProjectContext().updateProject,
        }),
        { wrapper: makeWrapper('readAndWrite') }
      )
    }

    type Rendered = ReturnType<typeof renderTrackChangesState>['result']

    function receiveServerState(
      result: Rendered,
      trackChangesState: TrackChangesStateData | false
    ) {
      act(() => {
        result.current.updateProject({ trackChangesState })
      })
    }

    function rejoin(
      result: Rendered,
      trackChangesState: TrackChangesStateData
    ) {
      receiveServerState(result, trackChangesState)
      act(() => {
        result.current.eventEmitter.emit('project:joined', {
          project: {} as Project,
          permissionsLevel: 'readAndWrite',
        })
      })
    }

    it('switches mode immediately when the request cannot be sent', async function () {
      fetchMock.post(URL, { throws: new TypeError('Failed to fetch') })
      const { result } = renderTrackChangesState()

      act(() => {
        result.current.actions.saveTrackChangesForCurrentUser(true)
      })

      await waitFor(() => expect(result.current.wantTrackChanges).to.be.true)
      await waitFor(() =>
        expect(fetchMock.callHistory.calls(URL)).to.have.length(1)
      )
      expect(result.current.wantTrackChanges).to.be.true
    })

    it("sends only the current user's entry", async function () {
      fetchMock.post(URL, 204)
      const { result } = renderTrackChangesState()
      receiveServerState(result, { [OTHER_USER_ID]: true })

      act(() => {
        result.current.actions.saveTrackChangesForCurrentUser(true)
      })

      await waitFor(() =>
        expect(fetchMock.callHistory.calls(URL)).to.have.length(1)
      )
      const [call] = fetchMock.callHistory.calls(URL)
      expect(JSON.parse(call.options.body as string)).to.deep.equal({
        on_for: { [USER_ID]: true },
      })
    })

    it('keeps the unsent choice over stale server state while showing other users changes', async function () {
      fetchMock.post(URL, { throws: new TypeError('Failed to fetch') })
      const { result } = renderTrackChangesState()

      act(() => {
        result.current.actions.saveTrackChangesForCurrentUser(true)
      })
      receiveServerState(result, { [OTHER_USER_ID]: true })

      await waitFor(() =>
        expect(result.current.state?.onForMembers).to.deep.equal({
          [USER_ID]: true,
          [OTHER_USER_ID]: true,
        })
      )
      expect(result.current.wantTrackChanges).to.be.true
    })

    it('resends the unsent choice when the project is joined again', async function () {
      fetchMock.post(URL, { throws: new TypeError('Failed to fetch') })
      const { result } = renderTrackChangesState()

      act(() => {
        result.current.actions.saveTrackChangesForCurrentUser(true)
      })
      await waitFor(() =>
        expect(fetchMock.callHistory.calls(URL)).to.have.length(1)
      )

      fetchMock.removeRoutes().post(URL, 204)
      rejoin(result, {})

      await waitFor(() =>
        expect(fetchMock.callHistory.calls(URL)).to.have.length(2)
      )
      expect(result.current.wantTrackChanges).to.be.true
    })

    it('sends nothing on joining again when no choice is unsent', async function () {
      fetchMock.post(URL, 204)
      const { result } = renderTrackChangesState()

      rejoin(result, {})

      expect(fetchMock.callHistory.calls(URL)).to.have.length(0)
    })

    it('stops resending once the server state agrees', async function () {
      fetchMock.post(URL, 204)
      const { result } = renderTrackChangesState()

      act(() => {
        result.current.actions.saveTrackChangesForCurrentUser(true)
      })
      await waitFor(() =>
        expect(fetchMock.callHistory.calls(URL)).to.have.length(1)
      )
      receiveServerState(result, { [USER_ID]: true })

      rejoin(result, {})

      expect(fetchMock.callHistory.calls(URL)).to.have.length(1)
      await waitFor(() => expect(result.current.wantTrackChanges).to.be.false)
    })

    it('sends one request at a time, ending with the latest choice', async function () {
      fetchMock.post(URL, 204, { delay: 50 })
      const { result } = renderTrackChangesState()

      act(() => {
        result.current.actions.saveTrackChangesForCurrentUser(true)
      })
      await waitFor(() =>
        expect(fetchMock.callHistory.calls(URL)).to.have.length(1)
      )
      act(() => {
        result.current.actions.saveTrackChangesForCurrentUser(true)
        result.current.actions.saveTrackChangesForCurrentUser(false)
      })
      expect(fetchMock.callHistory.calls(URL)).to.have.length(1)

      await waitFor(() =>
        expect(fetchMock.callHistory.calls(URL)).to.have.length(2)
      )
      const calls = fetchMock.callHistory.calls(URL)
      expect(JSON.parse(calls[1].options.body as string)).to.deep.equal({
        on_for: { [USER_ID]: false },
      })
    })

    it('sends the latest unsent choice on joining again even when the stale server state matches it', async function () {
      fetchMock.post(URL, { throws: new TypeError('Failed to fetch') })
      const { result } = renderTrackChangesState()

      act(() => {
        result.current.actions.saveTrackChangesForCurrentUser(true)
      })
      await waitFor(() =>
        expect(fetchMock.callHistory.calls(URL)).to.have.length(1)
      )
      act(() => {
        result.current.actions.saveTrackChangesForCurrentUser(false)
      })
      await waitFor(() =>
        expect(fetchMock.callHistory.calls(URL)).to.have.length(2)
      )

      fetchMock.removeRoutes().post(URL, 204)
      rejoin(result, {})

      await waitFor(() =>
        expect(fetchMock.callHistory.calls(URL)).to.have.length(3)
      )
      const calls = fetchMock.callHistory.calls(URL)
      expect(JSON.parse(calls[2].options.body as string)).to.deep.equal({
        on_for: { [USER_ID]: false },
      })
    })

    it('shows the server state again when the server refuses the choice', async function () {
      fetchMock.post(URL, 403)
      const { result } = renderTrackChangesState()

      act(() => {
        result.current.actions.saveTrackChangesForCurrentUser(true)
      })

      await waitFor(() => expect(result.current.wantTrackChanges).to.be.false)
      rejoin(result, {})
      expect(fetchMock.callHistory.calls(URL)).to.have.length(1)
    })
  })
})
