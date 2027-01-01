import { expect } from 'chai'
import { screen, render } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import getMeta from '@/utils/meta'
import CookieBanner from '@/shared/components/cookie-banner'

describe('<CookieBanner />', function () {
  beforeEach(function () {
    Object.assign(getMeta('ol-ExposedSettings'), {
      gaTokenV4: 'G-TEST',
    })
  })

  afterEach(function () {
    delete getMeta('ol-ExposedSettings').gaTokenV4
    delete (navigator as any).globalPrivacyControl
    document.cookie = 'oa=; max-age=0'
  })

  it('is hidden when GPC is on', function () {
    Object.defineProperty(navigator, 'globalPrivacyControl', {
      configurable: true,
      value: true,
    })

    render(<CookieBanner />)

    expect(screen.queryByRole('region')).to.be.null
  })

  it('is shown with no oa cookie and GPC off', function () {
    render(<CookieBanner />)

    screen.getByRole('region')
  })

  it('is hidden after a choice is made', async function () {
    render(<CookieBanner />)

    screen.getByRole('region')

    await userEvent.click(
      screen.getByRole('button', { name: 'Accept all cookies' })
    )

    expect(screen.queryByRole('region')).to.be.null
  })
})
