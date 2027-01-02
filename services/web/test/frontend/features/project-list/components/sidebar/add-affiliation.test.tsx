import { fireEvent, screen, waitFor } from '@testing-library/react'
import { expect } from 'chai'
import sinon from 'sinon'
import fetchMock from 'fetch-mock'
import { renderWithProjectListContext } from '../../helpers/render-with-context'
import AddAffiliation from '../../../../../../frontend/js/features/project-list/components/add-affiliation'
import { Affiliation } from '../../../../../../types/affiliation'
import getMeta from '@/utils/meta'
import * as eventTracking from '@/infrastructure/event-tracking'

describe('Add affiliation widget', function () {
  let sendMBSpy: sinon.SinonSpy
  let originalIntersectionObserver: typeof window.IntersectionObserver
  let observedElements: Element[]

  const validateNonExistence = () => {
    expect(screen.queryByText(/are you at an institution/i)).to.be.null
    expect(screen.queryByRole('link', { name: /add affiliation/i })).to.be.null
  }

  beforeEach(function () {
    sendMBSpy = sinon.spy(eventTracking, 'sendMB')
    observedElements = []

    // jsdom has no layout, so drive the observer callback from the test
    originalIntersectionObserver = window.IntersectionObserver
    const IntersectionObserverStub = class {
      constructor(private readonly callback: IntersectionObserverCallback) {}

      observe(target: Element) {
        observedElements.push(target)
        this.callback(
          [{ target, isIntersecting: true } as IntersectionObserverEntry],
          this as unknown as IntersectionObserver
        )
      }

      unobserve() {}
      disconnect() {}
    }
    globalThis.IntersectionObserver = window.IntersectionObserver =
      IntersectionObserverStub as unknown as typeof window.IntersectionObserver

    fetchMock.removeRoutes().clearHistory()
  })

  afterEach(function () {
    sinon.restore()
    globalThis.IntersectionObserver = window.IntersectionObserver =
      originalIntersectionObserver
    fetchMock.removeRoutes().clearHistory()
  })

  it('renders the component', async function () {
    Object.assign(getMeta('ol-ExposedSettings'), { isOverleaf: true })
    window.metaAttributesCache.set('ol-userAffiliations', [])

    renderWithProjectListContext(<AddAffiliation location="dashboard" />)

    await fetchMock.callHistory.flush(true)
    await waitFor(
      () => expect(fetchMock.callHistory.called('/api/project')).to.be.true
    )

    await screen.findByText(/are you at an institution/i)
    const addAffiliationLink = screen.getByRole('link', {
      name: /add affiliation/i,
    })
    expect(addAffiliationLink.getAttribute('href')).to.equal('/user/settings')
  })

  it('sends a view event with the location once the widget is in view', async function () {
    Object.assign(getMeta('ol-ExposedSettings'), { isOverleaf: true })
    window.metaAttributesCache.set('ol-userAffiliations', [])

    renderWithProjectListContext(<AddAffiliation location="dashboard" />)

    await fetchMock.callHistory.flush(true)
    await screen.findByText(/are you at an institution/i)

    await waitFor(() =>
      expect(
        sendMBSpy.calledWith(
          'affiliation-widget-view',
          sinon.match({ location: 'dashboard' })
        )
      ).to.be.true
    )
  })

  it('does not send a view event when the widget is not in view', async function () {
    Object.assign(getMeta('ol-ExposedSettings'), { isOverleaf: true })
    window.metaAttributesCache.set('ol-userAffiliations', [])

    globalThis.IntersectionObserver = window.IntersectionObserver = class {
      observe(target: Element) {
        observedElements.push(target)
      }

      unobserve() {}
      disconnect() {}
    } as unknown as typeof window.IntersectionObserver

    renderWithProjectListContext(<AddAffiliation location="dashboard" />)

    await fetchMock.callHistory.flush(true)
    await screen.findByText(/are you at an institution/i)

    expect(observedElements).to.have.length(1)
    expect(
      sendMBSpy.calledWith(
        'affiliation-widget-view',
        sinon.match({ location: 'dashboard' })
      )
    ).to.be.false
  })

  it('sends a click event with the location', async function () {
    Object.assign(getMeta('ol-ExposedSettings'), { isOverleaf: true })
    window.metaAttributesCache.set('ol-userAffiliations', [])

    renderWithProjectListContext(<AddAffiliation location="new-project-menu" />)

    await fetchMock.callHistory.flush(true)
    const addAffiliationLink = await screen.findByRole('link', {
      name: /add affiliation/i,
    })

    fireEvent.click(addAffiliationLink)

    expect(
      sendMBSpy.calledWith(
        'affiliation-widget-click',
        sinon.match({ location: 'new-project-menu' })
      )
    ).to.be.true
  })

  it('does not send a view event when not shown', async function () {
    Object.assign(getMeta('ol-ExposedSettings'), { isOverleaf: false })
    window.metaAttributesCache.set('ol-userAffiliations', [])

    renderWithProjectListContext(<AddAffiliation location="dashboard" />)

    await fetchMock.callHistory.flush(true)
    await waitFor(
      () => expect(fetchMock.callHistory.called('/api/project')).to.be.true
    )

    expect(
      sendMBSpy.calledWith(
        'affiliation-widget-view',
        sinon.match({ location: 'dashboard' })
      )
    ).to.be.false
  })

  it('does not render when `isOverleaf` is `false`', async function () {
    Object.assign(getMeta('ol-ExposedSettings'), { isOverleaf: false })
    window.metaAttributesCache.set('ol-userAffiliations', [])

    renderWithProjectListContext(<AddAffiliation location="dashboard" />)

    await fetchMock.callHistory.flush(true)
    await waitFor(
      () => expect(fetchMock.callHistory.called('/api/project')).to.be.true
    )

    validateNonExistence()
  })

  it('does not render when there no projects', async function () {
    Object.assign(getMeta('ol-ExposedSettings'), { isOverleaf: true })
    window.metaAttributesCache.set('ol-userAffiliations', [])

    renderWithProjectListContext(<AddAffiliation location="dashboard" />, {
      projects: [],
    })

    await fetchMock.callHistory.flush(true)
    await waitFor(
      () => expect(fetchMock.callHistory.called('/api/project')).to.be.true
    )

    validateNonExistence()
  })

  it('does not render when there are affiliations', async function () {
    Object.assign(getMeta('ol-ExposedSettings'), { isOverleaf: true })
    window.metaAttributesCache.set('ol-userAffiliations', [{} as Affiliation])

    renderWithProjectListContext(<AddAffiliation location="dashboard" />)

    await fetchMock.callHistory.flush(true)
    await waitFor(
      () => expect(fetchMock.callHistory.called('/api/project')).to.be.true
    )

    validateNonExistence()
  })
})
