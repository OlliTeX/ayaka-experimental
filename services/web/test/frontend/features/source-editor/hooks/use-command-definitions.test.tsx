import { expect } from 'chai'
import sinon from 'sinon'
import { renderHook, waitFor } from '@testing-library/react'
import { PropsWithChildren } from 'react'
import { CodeMirrorStateContext } from '@/features/source-editor/components/codemirror-context'

const projectFilesPath = require.resolve(
  '../../../../../frontend/js/features/ide-react/hooks/use-project-files.ts'
)
const indexerPath = require.resolve(
  '../../../../../frontend/js/features/source-editor/utils/command-definitions/command-definition-indexer.ts'
)
const commandNamePath = require.resolve(
  '../../../../../frontend/js/features/source-editor/utils/command-definitions/command-name-at-pos.ts'
)
const hookPath = require.resolve(
  '../../../../../frontend/js/features/source-editor/hooks/use-command-definitions.ts'
)

describe('useContextMenuCommandDefinition', function () {
  let originalProjectFiles: any
  let originalIndexer: any
  let originalCommandName: any
  let originalHook: any
  let files: object
  let refresh: sinon.SinonStub
  let findDefinition: sinon.SinonStub
  let state: {
    tooltip: { pos: number } | null
    field: () => { pos: number } | null
  }
  let Hook: () => {
    commandName: string | null
    commandDefinition: unknown
  }

  beforeEach(async function () {
    originalProjectFiles = require.cache[projectFilesPath]
    originalIndexer = require.cache[indexerPath]
    originalCommandName = require.cache[commandNamePath]
    originalHook = require.cache[hookPath]
    files = { marker: 'project-files' }
    refresh = sinon.stub().resolves()
    findDefinition = sinon.stub().resolves({ name: 'foo' })
    state = {
      tooltip: { pos: 0 },
      field: () => ({ tooltip: state.tooltip }),
    }

    require.cache[projectFilesPath] = {
      id: projectFilesPath,
      filename: projectFilesPath,
      loaded: true,
      exports: {
        __esModule: true,
        useProjectFiles: () => ({ files, refresh }),
      },
    } as any
    require.cache[indexerPath] = {
      id: indexerPath,
      filename: indexerPath,
      loaded: true,
      exports: {
        __esModule: true,
        getCommandDefinitionIndexer: () => ({ findDefinition }),
      },
    } as any
    require.cache[commandNamePath] = {
      id: commandNamePath,
      filename: commandNamePath,
      loaded: true,
      exports: {
        __esModule: true,
        commandNameAtPos: () => 'foo',
      },
    } as any
    delete require.cache[hookPath]
    ;({ useContextMenuCommandDefinition: Hook } = await import(
      '@/features/source-editor/hooks/use-command-definitions'
    ))
  })

  afterEach(function () {
    for (const [path, original] of [
      [projectFilesPath, originalProjectFiles],
      [indexerPath, originalIndexer],
      [commandNamePath, originalCommandName],
      [hookPath, originalHook],
    ] as const) {
      if (original) require.cache[path] = original
      else delete require.cache[path]
    }
    sinon.restore()
  })

  function wrapper({ children }: PropsWithChildren) {
    return (
      <CodeMirrorStateContext.Provider value={state as any}>
        {children}
      </CodeMirrorStateContext.Provider>
    )
  }

  it('loads through project files and clears when the command is no longer active', async function () {
    const { result, rerender } = renderHook(() => Hook(), { wrapper })

    await waitFor(() => expect(result.current.commandDefinition).to.exist)
    expect(refresh).to.have.been.calledOnce
    expect(findDefinition).to.have.been.calledWith(files, 'foo')

    state.tooltip = null
    rerender()
    await waitFor(() =>
      expect(result.current.commandDefinition).to.equal(null)
    )
    expect(refresh).to.have.been.calledOnce
  })
})
