import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { expect } from 'chai'
import LanguagePicker from '@/shared/components/language-picker'

describe('LanguagePicker accessibility', function () {
  beforeEach(function () {
    window.metaAttributesCache.set('ol-i18n', { currentLangCode: 'en' })
    window.metaAttributesCache.set('ol-footer', {
      translatedLanguages: { en: 'English', fr: 'Français' },
      subdomainLang: {
        en: { lngCode: 'en', url: 'overleaf.com' },
        fr: { lngCode: 'fr', url: 'fr.overleaf.com' },
      },
    })
  })

  it('marks the active language and sets each link language', function () {
    render(<LanguagePicker showHeader />)
    fireEvent.click(screen.getByRole('button', { name: /select a language/i }))

    const english = screen.getByRole('menuitem', { name: 'English' })
    const french = screen.getByRole('menuitem', { name: 'Français' })
    expect(english.getAttribute('aria-current')).to.equal('true')
    expect(english.getAttribute('lang')).to.equal('en')
    expect(french.hasAttribute('aria-current')).to.equal(false)
    expect(french.getAttribute('lang')).to.equal('fr')
  })
})
