import { expect } from 'chai'
import { render, screen } from '@testing-library/react'
import Compare from '@/features/history/components/change-list/dropdown/menu-item/compare'
import { HistoryContext } from '@/features/history/context/history-context'

describe('Compare menu item', function () {
  it('uses a label tooltip without a hidden duplicate description', function () {
    render(
      <HistoryContext.Provider value={{ setSelection: () => {} } as any}>
        <Compare
          comparisonRange={{} as any}
          icon={<span>icon</span>}
          tooltipDescription="Compare versions"
          closeDropdown={() => {}}
        />
      </HistoryContext.Provider>
    )

    const button = screen.getByRole('button', { name: /Compare versions/ })
    expect(button.getAttribute('aria-label')).to.equal('Compare versions')
    expect(button.getAttribute('aria-describedby')).to.equal(null)
    expect(button.querySelector('.visually-hidden')).to.equal(null)
  })
})
