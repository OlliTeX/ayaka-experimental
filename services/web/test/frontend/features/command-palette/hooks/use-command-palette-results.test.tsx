import { expect } from 'chai'
import { renderHook, waitFor } from '@testing-library/react'
import path from 'node:path'

const sourcesPath = require.resolve(
  path.join(
    process.cwd(),
    'frontend/js/features/command-palette/hooks/use-command-palette-sources.ts'
  )
)
const debouncePath = require.resolve(
  path.join(process.cwd(), 'frontend/js/shared/hooks/use-debounce.ts')
)
const hookPath = require.resolve(
  path.join(
    process.cwd(),
    'frontend/js/features/command-palette/hooks/use-command-palette-results.ts'
  )
)

describe('useCommandPaletteResults', function () {
  let originalSources: any
  let originalDebounce: any
  let originalHook: any
  let Hook: (query: string) => Array<{ score: number }>

  beforeEach(async function () {
    originalSources = require.cache[sourcesPath]
    originalDebounce = require.cache[debouncePath]
    originalHook = require.cache[hookPath]
    const source = {
      prefix: '',
      search: () =>
        Array.from({ length: 60 }, (_, index) => ({ score: index })),
    }
    const sources = [source]
    require.cache[sourcesPath] = {
      id: sourcesPath,
      filename: sourcesPath,
      loaded: true,
      exports: {
        __esModule: true,
        default: () => sources,
      },
    } as any
    require.cache[debouncePath] = {
      id: debouncePath,
      filename: debouncePath,
      loaded: true,
      exports: { __esModule: true, default: (query: string) => query },
    } as any
    delete require.cache[hookPath]
    ;({ default: Hook } = await import(
      '@/features/command-palette/hooks/use-command-palette-results'
    ))
  })

  afterEach(function () {
    for (const [path, original] of [
      [sourcesPath, originalSources],
      [debouncePath, originalDebounce],
      [hookPath, originalHook],
    ] as const) {
      if (original) require.cache[path] = original
      else delete require.cache[path]
    }
  })

  it('limits results to 50 after sorting by score', async function () {
    const { result } = renderHook(() => Hook('query'))

    await waitFor(() => expect(result.current).to.have.length(50))
    expect(result.current[0].score).to.equal(59)
    expect(result.current[49].score).to.equal(10)
  })
})
