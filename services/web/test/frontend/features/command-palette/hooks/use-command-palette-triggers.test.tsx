import { expect } from 'chai'
import { renderHook } from '@testing-library/react'
import path from 'node:path'
import sinon from 'sinon'

const hookPath = require.resolve(
  path.join(
    process.cwd(),
    'frontend/js/features/command-palette/hooks/use-command-palette-triggers.ts'
  )
)
const eventListenerPath = require.resolve(
  path.join(process.cwd(), 'frontend/js/shared/hooks/use-event-listener.js')
)
const settingsPath = require.resolve(
  path.join(process.cwd(), 'frontend/js/shared/context/user-settings-context.tsx')
)
const osPath = require.resolve(
  path.join(process.cwd(), 'frontend/js/shared/utils/os.ts')
)

describe('useCommandPaletteTriggers', function () {
  let originalModules: Array<[string, any]>
  let listener: ((event: KeyboardEvent) => void) | undefined
  let mode: string
  let toggle: sinon.SinonStub
  let Hook: (toggle: (initialQuery: string) => void) => void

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
    listener = undefined
    mode = 'default'
    toggle = sinon.stub()

    stub(eventListenerPath, {
      default: (_event: string, callback: (event: KeyboardEvent) => void) => {
        listener = callback
      },
    })
    stub(settingsPath, {
      useUserSettingsContext: () => ({ userSettings: { mode } }),
    })
    stub(osPath, { isMac: false })

    originalModules.push([hookPath, require.cache[hookPath]])
    delete require.cache[hookPath]
    ;({ default: Hook } = await import(
      '@/features/command-palette/hooks/use-command-palette-triggers'
    ))
  })

  afterEach(function () {
    for (const [modulePath, original] of originalModules.reverse()) {
      if (original) require.cache[modulePath] = original
      else delete require.cache[modulePath]
    }
  })

  function keydown(overrides: Partial<KeyboardEvent> = {}) {
    const event = {
      key: 'p',
      ctrlKey: true,
      metaKey: false,
      shiftKey: false,
      preventDefault: sinon.stub(),
      ...overrides,
    } as unknown as KeyboardEvent
    listener?.(event)
    return event
  }

  it('opens with an empty query for Ctrl-P', function () {
    renderHook(() => Hook(toggle))

    const event = keydown()

    expect(toggle).to.have.been.calledOnceWithExactly('')
    expect(event.preventDefault).to.have.been.calledOnce
  })

  it('opens with the command prefix for shifted Ctrl-P', function () {
    renderHook(() => Hook(toggle))

    keydown({ shiftKey: true })

    expect(toggle).to.have.been.calledOnceWithExactly('>')
  })

  it('leaves Ctrl-P to Emacs previous-line handling', function () {
    mode = 'emacs'
    renderHook(() => Hook(toggle))

    const event = keydown()

    expect(toggle).not.to.have.been.called
    expect(event.preventDefault).not.to.have.been.called
  })
})
