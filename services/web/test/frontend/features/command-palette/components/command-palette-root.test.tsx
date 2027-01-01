import { expect } from 'chai'
import { act, render } from '@testing-library/react'
import path from 'node:path'

const rootPath = require.resolve(
  path.join(
    process.cwd(),
    'frontend/js/features/command-palette/components/command-palette-root.tsx'
  )
)
const bodyPath = require.resolve(
  path.join(
    process.cwd(),
    'frontend/js/features/command-palette/components/command-palette-body.tsx'
  )
)
const triggersPath = require.resolve(
  path.join(
    process.cwd(),
    'frontend/js/features/command-palette/hooks/use-command-palette-triggers.ts'
  )
)
const layoutPath = require.resolve(
  path.join(process.cwd(), 'frontend/js/shared/context/layout-context.tsx')
)
const commandProviderPath = require.resolve(
  path.join(
    process.cwd(),
    'frontend/js/features/ide-react/hooks/use-command-provider.ts'
  )
)

describe('CommandPaletteRoot initial query', function () {
  let originalModules: Array<[string, any]>
  let triggerToggle: (initialQuery: string) => void
  let generateCommands: () => Array<{ handler: () => void }>
  let bodyProps: Record<string, any>
  let Root: any

  function stub(modulePath: string, exports: Record<string, unknown>) {
    originalModules.push([modulePath, require.cache[modulePath]])
    require.cache[modulePath] = {
      id: modulePath,
      filename: modulePath,
      loaded: true,
      exports: { __esModule: true, ...exports },
    } as any
  }

  beforeEach(async function () {
    originalModules = []
    triggerToggle = () => {}
    generateCommands = () => []
    bodyProps = {}

    stub(layoutPath, { useLayoutContext: () => ({ view: 'editor' }) })
    stub(commandProviderPath, {
      useCommandProvider: (generate: () => Array<{ handler: () => void }>) => {
        generateCommands = generate
      },
    })
    stub(triggersPath, {
      default: (toggle: (initialQuery: string) => void) => {
        triggerToggle = toggle
      },
    })
    stub(bodyPath, {
      default: (props: Record<string, any>) => {
        bodyProps = props
        return <div />
      },
    })

    originalModules.push([rootPath, require.cache[rootPath]])
    delete require.cache[rootPath]
    ;({ default: Root } = await import(
      '@/features/command-palette/components/command-palette-root'
    ))
  })

  afterEach(function () {
    for (const [modulePath, original] of originalModules.reverse()) {
      if (original) require.cache[modulePath] = original
      else delete require.cache[modulePath]
    }
  })

  it('passes the shortcut query and resets it for a normal launch', function () {
    render(<Root />)

    act(() => triggerToggle('>'))
    expect(bodyProps.initialQuery).to.equal('>')
    expect(bodyProps.show).to.equal(true)

    act(() => bodyProps.onHide())
    act(() => generateCommands()[0].handler())

    expect(bodyProps.initialQuery).to.equal('')
    expect(bodyProps.show).to.equal(true)
  })
})
