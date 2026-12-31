import Path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const modulePath = Path.join(import.meta.dirname, '../../../app/js/CommandRunner.js')

describe('CommandRunner', () => {
  afterEach(() => {
    vi.resetModules()
  })

  it('selects DockerRunner when dockerRunner is enabled', async () => {
    const dockerRunner = { default: { name: 'docker' } }
    vi.doMock('@overleaf/settings', () => ({
      default: { clsi: { dockerRunner: true } },
    }))
    vi.doMock('../../../app/js/DockerRunner.mjs', () => dockerRunner)
    vi.doMock('../../../app/js/LocalCommandRunner.js', () => ({
      default: { name: 'local' },
    }))

    const { default: selected } = await import(modulePath)
    expect(selected).toBe(dockerRunner.default)
  })

  it('selects LocalCommandRunner when dockerRunner is disabled', async () => {
    const localRunner = { default: { name: 'local' } }
    vi.doMock('@overleaf/settings', () => ({
      default: { clsi: { dockerRunner: false } },
    }))
    vi.doMock('../../../app/js/DockerRunner.mjs', () => ({
      default: { name: 'docker' },
    }))
    vi.doMock('../../../app/js/LocalCommandRunner.js', () => localRunner)

    const { default: selected } = await import(modulePath)
    expect(selected).toBe(localRunner.default)
  })
})
