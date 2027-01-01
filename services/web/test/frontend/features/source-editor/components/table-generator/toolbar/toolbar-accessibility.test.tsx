import { expect } from 'chai'
import { render, screen } from '@testing-library/react'
import { ToolbarButton } from '@/features/source-editor/components/table-generator/toolbar/toolbar-button'
import { ToolbarButtonMenu } from '@/features/source-editor/components/table-generator/toolbar/toolbar-button-menu'
import { CodeMirrorViewContext } from '@/features/source-editor/components/codemirror-context'
import { TabularProvider } from '@/features/source-editor/components/table-generator/contexts/tabular-context'

describe('table generator toolbar accessibility', function () {
  it('links a disabled button to its disabled label', function () {
    render(
      <CodeMirrorViewContext.Provider value={{} as any}>
        <ToolbarButton
          id="insert-table"
          label="Insert table"
          icon="table"
          disabled
          disabledLabel="Unavailable"
        />
      </CodeMirrorViewContext.Provider>
    )

    const button = screen.getByRole('button', { name: 'Insert table' })
    const descriptionId = button.getAttribute('aria-describedby')
    expect(descriptionId).to.exist
    expect(document.getElementById(descriptionId!)?.textContent).to.equal(
      'Unavailable'
    )
  })

  it('keeps the menu button label available to assistive technology', function () {
    render(
      <TabularProvider>
        <ToolbarButtonMenu id="table-menu" label="Table" icon="table" />
      </TabularProvider>
    )

    expect(
      screen.getByRole('button', { name: 'Table' }).getAttribute('aria-label')
    ).to.equal('Table')
  })
})
