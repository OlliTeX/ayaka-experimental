import { useState } from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect } from 'chai'
import sinon from 'sinon'
import { DownloadProjectPDF } from '@/features/ide-react/components/toolbar/download-project'
import { DetachCompileContext } from '@/shared/context/detach-compile-context'
import { EditorProviders } from '../../../../helpers/editor-providers'
import { useCommandRegistry } from '@/features/ide-react/context/command-registry-context'

let commandRegistry: ReturnType<typeof useCommandRegistry>['registry']

function RegistryProbe() {
  commandRegistry = useCommandRegistry().registry
  return null
}

let setContextValue: (value: Record<string, unknown>) => void

function ContextValue({ initial }: { initial: Record<string, unknown> }) {
  const [value, setValue] = useState(initial)
  setContextValue = setValue
  return (
    <DetachCompileContext.Provider value={value as any}>
      <DownloadProjectPDF />
    </DetachCompileContext.Provider>
  )
}

function renderComponent(value: Record<string, unknown>) {
  render(
    <EditorProviders>
      <ContextValue initial={value} />
      <RegistryProbe />
    </EditorProviders>
  )
  return {
    rerender: (next: Record<string, unknown>) =>
      act(() => setContextValue(next)),
  }
}

// react-bootstrap marks a disabled item with a class
function isDisabled(item: HTMLElement) {
  return item.classList.contains('disabled')
}

describe('<DownloadProjectPDF />', function () {
  const urls = {
    pdfUrl: '/build/output.pdf',
    pdfDownloadUrl: '/download/output.pdf',
  }

  function completePdf(downloadId: string) {
    return {
      ...urls,
      isPartialPdf: false,
      pdfFile: { pdfDownloadUrl: urls.pdfDownloadUrl, downloadId },
    }
  }

  let anchorClick: sinon.SinonStub

  beforeEach(function () {
    anchorClick = sinon.stub(HTMLAnchorElement.prototype, 'click')
  })

  afterEach(function () {
    anchorClick.restore()
  })

  function downloadedUrls() {
    return anchorClick.thisValues.map(link => link.getAttribute('href'))
  }

  it('links to the PDF after a full compile', function () {
    renderComponent({ ...urls, isPartialPdf: false })

    const item = screen.getByRole('menuitem', { name: 'Download as PDF' })
    expect(item.getAttribute('href')).to.equal('/download/output.pdf')
    expect(isDisabled(item)).to.equal(false)
  })

  it('keeps a complete PDF downloadable during a compile', function () {
    renderComponent({ ...urls, isPartialPdf: false, compiling: true })

    const item = screen.getByRole('menuitem', { name: 'Download as PDF' })
    expect(item.getAttribute('href')).to.equal('/download/output.pdf')
    expect(isDisabled(item)).to.equal(false)
  })

  it('compiles the whole document then downloads after a visible region compile', function () {
    const startCompile = sinon.stub()
    const { rerender } = renderComponent({
      pdfUrl: urls.pdfUrl,
      isPartialPdf: true,
      startCompile,
    })

    const item = screen.getByRole('menuitem', { name: 'Download as PDF' })
    expect(isDisabled(item)).to.equal(false)
    expect(item.getAttribute('href')).to.not.equal('/download/output.pdf')
    fireEvent.click(item)
    expect(startCompile).to.have.been.calledOnceWith({
      compileTrigger: 'download',
      downloadId: sinon.match.string,
    })

    rerender({ pdfUrl: urls.pdfUrl, isPartialPdf: true, compiling: true })
    expect(downloadedUrls()).to.be.empty

    rerender(completePdf(startCompile.firstCall.args[0].downloadId))
    expect(downloadedUrls()).to.deep.equal(['/download/output.pdf'])
  })

  it('compiles the whole document then downloads from the File menu command', function () {
    const startCompile = sinon.stub()
    const { rerender } = renderComponent({
      pdfUrl: urls.pdfUrl,
      isPartialPdf: true,
      compiling: false,
      startCompile,
    })

    const command = commandRegistry.get('download-pdf')!
    expect(command.disabled).to.equal(false)
    expect(command.href).to.equal(undefined)
    act(() => command.handler!({ location: 'menu-bar' }))
    expect(startCompile).to.have.been.calledOnceWith({
      compileTrigger: 'download',
      downloadId: sinon.match.string,
    })

    rerender(completePdf(startCompile.firstCall.args[0].downloadId))
    expect(downloadedUrls()).to.deep.equal(['/download/output.pdf'])
  })

  it('is disabled while a compile is active after a visible region compile', function () {
    renderComponent({
      pdfUrl: urls.pdfUrl,
      isPartialPdf: true,
      compiling: true,
      startCompile: sinon.stub(),
    })

    const item = screen.getByRole('menuitem', { name: 'Download as PDF' })
    expect(isDisabled(item)).to.equal(true)
  })

  it('is disabled before the first compile', function () {
    renderComponent({ isPartialPdf: false })

    const item = screen.getByRole('menuitem', { name: 'Download as PDF' })
    expect(isDisabled(item)).to.equal(true)
  })
})
