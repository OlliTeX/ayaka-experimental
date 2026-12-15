import { beforeEach, describe, expect, it, vi } from 'vitest'

// Authorization regression tests for TemplateGalleryManager.createTemplateFromProject.
// Ports the fix from yu-i-i/overleaf-cep ext-ce (b6d3ac3ba2, 2026-12-13):
// the old gate (`template && !templateSource.override`) let any caller
// overwrite an existing template merely by sending a truthy override flag —
// canUserOverrideTemplate's result was computed but discarded on that path.
// The fixed gate requires BOTH canOverride AND override === true.

const { findOneResult, canOverrideResult, generateSpy, saveSpy } = vi.hoisted(() => ({
  findOneResult: { current: null },
  canOverrideResult: { current: { canOverride: false, templateOwnerName: 'someone' } },
  generateSpy: vi.fn(),
  saveSpy: vi.fn(),
}))

vi.mock('../../../app/src/models/Template.mjs', () => {
  class MockTemplate {
    constructor(data) {
      Object.assign(this, data)
      this.save = saveSpy
    }
    static findOne() {
      return { exec: () => Promise.resolve(findOneResult.current) }
    }
  }
  return { Template: MockTemplate }
})
vi.mock('../../../app/src/TemplateGalleryHelper.mjs', () => ({
  validateTemplateInput: vi.fn(),
  renderTemplateHtmlFields: vi.fn(() => Promise.resolve({})),
  uploadTemplateAssets: vi.fn(() => Promise.resolve()),
  deleteTemplateAssets: vi.fn(() => Promise.resolve()),
  canUserOverrideTemplate: vi.fn(() => Promise.resolve(canOverrideResult.current)),
  generateTemplateData: (...args) => generateSpy(...args),
}))

const manager = (await import('../../../app/src/TemplateGalleryManager.mjs')).default

beforeEach(() => {
  vi.clearAllMocks()
  findOneResult.current = null
  canOverrideResult.current = { canOverride: false, templateOwnerName: 'someone' }
  generateSpy.mockResolvedValue({ name: 'tpl', description: 'd' })
})

const existing = { owner: 'someone-else', name: 'tpl' }

describe('createTemplateFromProject authorization (override gate)', () => {
  it('conflicts when a template exists and the user may NOT override — even with override sent', async () => {
    findOneResult.current = existing
    const result = await manager.createTemplateFromProject({
      projectId: 'p1', userId: 'u1', templateSource: { name: 'tpl', override: true },
    })
    expect(result).toMatchObject({ conflict: true, canOverride: false })
    expect(generateSpy).not.toHaveBeenCalled()
    expect(saveSpy).not.toHaveBeenCalled()
  })

  it('confirms canUserOverrideTemplate was consulted (the old code discarded it)', async () => {
    findOneResult.current = existing
    const helper = await import('../../../app/src/TemplateGalleryHelper.mjs')
    await manager.createTemplateFromProject({
      projectId: 'p1', userId: 'u1', templateSource: { name: 'tpl', override: true },
    })
    expect(helper.canUserOverrideTemplate).toHaveBeenCalled()
  })

  it('conflicts for a non-boolean-truthy override (strict === true)', async () => {
    findOneResult.current = existing
    canOverrideResult.current = { canOverride: true, templateOwnerName: 'you' }
    const result = await manager.createTemplateFromProject({
      projectId: 'p1', userId: 'u1', templateSource: { name: 'tpl', override: 1 },
    })
    expect(result).toMatchObject({ conflict: true, canOverride: true })
    expect(generateSpy).not.toHaveBeenCalled()
  })

  it('overwrites when the user may override AND override === true', async () => {
    findOneResult.current = { ...existing, save: saveSpy }
    canOverrideResult.current = { canOverride: true, templateOwnerName: 'you' }
    const result = await manager.createTemplateFromProject({
      projectId: 'p1', userId: 'u1', templateSource: { name: 'tpl', override: true },
    })
    expect(result).not.toMatchObject({ conflict: true })
    expect(generateSpy).toHaveBeenCalled()
  })

  it('still conflicts without an override flag when a template exists', async () => {
    findOneResult.current = existing
    canOverrideResult.current = { canOverride: true, templateOwnerName: 'you' }
    const result = await manager.createTemplateFromProject({
      projectId: 'p1', userId: 'u1', templateSource: { name: 'tpl' },
    })
    expect(result).toMatchObject({ conflict: true })
    expect(generateSpy).not.toHaveBeenCalled()
  })

  it('creates a new template when none exists (no authorization gate)', async () => {
    findOneResult.current = null
    const result = await manager.createTemplateFromProject({
      projectId: 'p1', userId: 'u1', templateSource: { name: 'tpl' },
    })
    expect(result).not.toMatchObject({ conflict: true })
    expect(generateSpy).toHaveBeenCalled()
  })
})
