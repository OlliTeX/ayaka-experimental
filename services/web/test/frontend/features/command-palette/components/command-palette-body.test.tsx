import { expect } from 'chai'
import { render } from '@testing-library/react'
import path from 'node:path'
import sinon from 'sinon'

const bodyPath = require.resolve(
  path.join(
    process.cwd(),
    'frontend/js/features/command-palette/components/command-palette-body.tsx'
  )
)
const modalPath = require.resolve(
  path.join(process.cwd(), 'frontend/js/shared/components/ol/ol-modal.tsx')
)
const resultsPath = require.resolve(
  path.join(
    process.cwd(),
    'frontend/js/features/command-palette/hooks/use-command-palette-results.ts'
  )
)
const analyticsPath = require.resolve(
  path.join(process.cwd(), 'frontend/js/shared/hooks/use-editor-analytics.ts')
)
const splitTestPath = require.resolve(
  path.join(process.cwd(), 'frontend/js/shared/components/split-test-badge.tsx')
)

describe('CommandPaletteBody initial query', function () {
  let originalModules: Array<[string, any]>
  let modalProps: Record<string, any>
  let Body: any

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
    modalProps = {}

    stub(modalPath, {
      OLModal: (props: any) => {
        modalProps = props
        return <div>{props.children}</div>
      },
      OLModalBody: (props: any) => <div>{props.children}</div>,
    })
    stub(resultsPath, { default: () => [] })
    stub(analyticsPath, {
      useEditorAnalytics: () => ({ sendEvent: sinon.stub() }),
    })
    stub(splitTestPath, { default: () => null })

    originalModules.push([bodyPath, require.cache[bodyPath]])
    delete require.cache[bodyPath]
    ;({ default: Body } = await import(
      '@/features/command-palette/components/command-palette-body'
    ))
  })

  afterEach(function () {
    for (const [modulePath, original] of originalModules.reverse()) {
      if (original) require.cache[modulePath] = original
      else delete require.cache[modulePath]
    }
  })

  it('focuses the input at the end of the initial query', function () {
    const { container } = render(
      <Body show onHide={sinon.stub()} initialQuery=">" />
    )

    const input = container.querySelector('input') as HTMLInputElement
    expect(input.value).to.equal('>')
    expect(document.activeElement).to.equal(input)
    expect(input.selectionStart).to.equal(1)
    expect(input.selectionEnd).to.equal(1)
    expect(modalProps.initialFocus).to.equal(false)
    expect(modalProps.themed).to.equal(true)
  })
})
