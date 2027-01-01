import { expect } from 'chai'
import { render, screen } from '@testing-library/react'
import { SpellingSuggestionsLanguage } from '@/features/source-editor/extensions/spelling/spelling-suggestions-language'

describe('SpellingSuggestionsLanguage', function () {
  it('renders the language action as a dropdown list item', function () {
    render(
      <SpellingSuggestionsLanguage
        language={{ name: 'English' }}
        handleClose={() => {}}
      />
    )

    expect(screen.getByRole('menuitem', { name: 'English' })).to.exist
    expect(document.querySelector('li[role="none"]')).to.exist
  })
})
