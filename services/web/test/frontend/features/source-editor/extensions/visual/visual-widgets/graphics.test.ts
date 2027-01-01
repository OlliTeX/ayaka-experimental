import { expect } from 'chai'
import { waitFor } from '@testing-library/react'
import sinon from 'sinon'
import path from 'node:path'
import { GraphicsWidget } from '@/features/source-editor/extensions/visual/visual-widgets/graphics'

const pdfJsPath = require.resolve(
  path.join(process.cwd(), 'frontend/js/features/pdf-preview/util/pdf-js.ts')
)

describe('GraphicsWidget PDF.js APIs', function () {
  let originalPdfJs: any

  beforeEach(function () {
    originalPdfJs = require.cache[pdfJsPath]
  })

  afterEach(function () {
    if (originalPdfJs) require.cache[pdfJsPath] = originalPdfJs
    else delete require.cache[pdfJsPath]
    sinon.restore()
  })

  it('destroys the PDF loading task instead of the document proxy', async function () {
    const loadingTaskDestroy = sinon.stub().resolves()
    const documentDestroy = sinon.stub().resolves()
    const widget = new GraphicsWidget('file.pdf', false, null)
    widget.pdfInstance = {
      loadingTask: { destroy: loadingTaskDestroy },
      destroy: documentDestroy,
    } as any

    widget.destroy()

    await waitFor(() => expect(loadingTaskDestroy).to.have.been.calledOnce)
    expect(documentDestroy).not.to.have.been.called
  })

  it('renders with the canvas and viewport arguments', async function () {
    const page = {
      getViewport: sinon.stub().returns({ width: 100, height: 200 }),
      render: sinon.spy(),
    }
    const pdf = {
      getPage: sinon.stub().resolves(page),
      loadingTask: { destroy: sinon.stub().resolves() },
      destroy: sinon.spy(),
    }
    require.cache[pdfJsPath] = {
      id: pdfJsPath,
      filename: pdfJsPath,
      loaded: true,
      exports: {
        __esModule: true,
        loadPdfDocumentFromUrl: () => ({ promise: Promise.resolve(pdf) }),
      },
    } as any
    const widget = new GraphicsWidget('file.pdf', false, null)
    const canvas = document.createElement('canvas')
    const view = { requestMeasure: sinon.spy() } as any

    await widget.renderPDF(view, canvas, 'file.pdf')

    expect(page.render).to.have.been.calledOnce
    const args = page.render.firstCall.args[0]
    expect(args.canvas).to.equal(canvas)
    expect(args.viewport).to.deep.equal({ width: 100, height: 200 })
    expect(args).not.to.have.property('canvasContext')
  })
})
