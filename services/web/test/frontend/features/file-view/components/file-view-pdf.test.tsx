import { expect } from 'chai'
import { render, waitFor } from '@testing-library/react'
import path from 'node:path'
import sinon from 'sinon'
import type { BinaryFile } from '@/features/file-view/types/binary-file'

const componentPath = require.resolve(
  path.join(
    process.cwd(),
    'frontend/js/features/file-view/components/file-view-pdf.tsx'
  )
)
const blobHookPath = require.resolve(
  path.join(process.cwd(), 'frontend/js/features/file-view/hooks/use-file-blob-url.ts')
)
const pdfJsPath = require.resolve(
  path.join(process.cwd(), 'frontend/js/features/pdf-preview/util/pdf-js.ts')
)
const fileTreePathPath = require.resolve(
  path.join(
    process.cwd(),
    'frontend/js/features/file-tree/contexts/file-tree-path.tsx'
  )
)
const debuggingPath = require.resolve(
  path.join(process.cwd(), 'frontend/js/utils/debugging.ts')
)

describe('FileViewPdf', function () {
  const file = {
    id: 'frog.pdf',
    name: 'frog.pdf',
    hash: 'a'.repeat(40),
  } as BinaryFile

  let originalModules: Array<[string, any]>
  let url: string | undefined
  let loadPdfDocumentFromUrl: sinon.SinonStub
  let page: { getViewport: sinon.SinonStub; render: sinon.SinonStub }
  let viewport: { width: number; height: number }
  let debugError: sinon.SinonStub
  let onLoad: sinon.SinonStub
  let onError: sinon.SinonStub
  let FileViewPdf: any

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
    url = 'blob:pdf'
    viewport = { width: 100, height: 200 }
    page = {
      getViewport: sinon.stub().returns(viewport),
      render: sinon.stub(),
    }
    const pdfDocument = {
      numPages: 1,
      getPage: sinon.stub().resolves(page),
    }
    loadPdfDocumentFromUrl = sinon.stub().returns({
      promise: Promise.resolve(pdfDocument),
    })
    debugError = sinon.stub()
    onLoad = sinon.stub()
    onError = sinon.stub()

    stub(blobHookPath, { default: () => url })
    stub(pdfJsPath, { loadPdfDocumentFromUrl })
    stub(fileTreePathPath, {
      useFileTreePathContext: () => ({
        pathInFolder: () => 'frog.pdf',
        previewByPath: () => ({ url: 'server-url' }),
      }),
    })
    stub(debuggingPath, { debugConsole: { error: debugError } })

    originalModules.push([componentPath, require.cache[componentPath]])
    delete require.cache[componentPath]
    ;({ default: FileViewPdf } = await import(
      '@/features/file-view/components/file-view-pdf'
    ))
  })

  afterEach(function () {
    for (const [modulePath, original] of originalModules.reverse()) {
      if (original) require.cache[modulePath] = original
      else delete require.cache[modulePath]
    }
    sinon.restore()
  })

  it('renders nothing until the blob URL is available', function () {
    url = undefined
    const { container } = render(
      <FileViewPdf file={file} onLoad={onLoad} onError={onError} />
    )

    expect(container.querySelector('.file-view-pdf')).to.equal(null)
    expect(loadPdfDocumentFromUrl).not.to.have.been.called
  })

  it('loads the blob URL and renders pages with the current PDF.js API', async function () {
    render(<FileViewPdf file={file} onLoad={onLoad} onError={onError} />)

    await waitFor(() => expect(onLoad).to.have.been.calledOnce)
    expect(loadPdfDocumentFromUrl).to.have.been.calledWith('blob:pdf')
    expect(page.render).to.have.been.calledOnce
    const renderArguments = page.render.firstCall.args[0]
    expect(renderArguments.canvas).to.be.instanceOf(HTMLCanvasElement)
    expect(renderArguments.viewport).to.equal(viewport)
    expect(renderArguments).not.to.have.property('canvasContext')
  })

  it('does not report a load after unmount', async function () {
    let resolveDocument: (document: unknown) => void = () => {}
    loadPdfDocumentFromUrl.returns({
      promise: new Promise(resolve => {
        resolveDocument = resolve
      }),
    })
    const { unmount } = render(
      <FileViewPdf file={file} onLoad={onLoad} onError={onError} />
    )

    unmount()
    resolveDocument({
      numPages: 1,
      getPage: sinon.stub().resolves(page),
    })
    await Promise.resolve()

    expect(onLoad).not.to.have.been.called
    expect(onError).not.to.have.been.called
  })

  it('reports PDF loading errors through onError', async function () {
    loadPdfDocumentFromUrl.returns({
      promise: Promise.reject(new Error('invalid pdf')),
    })
    render(<FileViewPdf file={file} onLoad={onLoad} onError={onError} />)

    await waitFor(() => expect(onError).to.have.been.calledOnce)
    expect(debugError).to.have.been.called
    expect(onLoad).not.to.have.been.called
  })
})
