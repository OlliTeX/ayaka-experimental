import { expect } from 'chai'
import { fireEvent, screen } from '@testing-library/react'
import ShowHistoryButton from '@/features/ide-react/components/toolbar/show-history-button'
import { useLayoutContext } from '@/shared/context/layout-context'
import { renderWithEditorContext } from '../../../../helpers/render-with-context'

function ViewProbe() {
  const { view } = useLayoutContext()
  return <output data-testid="history-view">{view}</output>
}

describe('<ShowHistoryButton />', function () {
  it('renders responsive controls with an accessible tooltip and toggles history', async function () {
    renderWithEditorContext(
      <>
        <ShowHistoryButton />
        <ViewProbe />
      </>
    )

    const buttons = await screen.findAllByRole('button', { name: 'History' })
    expect(buttons).to.have.length(2)
    const [textButton, iconButton] = buttons
    expect(textButton.textContent).to.contain('History')
    expect(iconButton.getAttribute('aria-label')).to.equal('History')

    fireEvent.mouseOver(iconButton)
    expect((await screen.findByRole('tooltip')).textContent).to.equal('History')

    fireEvent.click(iconButton)
    expect((await screen.findByTestId('history-view')).textContent).to.equal(
      'history'
    )
  })
})
