import { expect } from 'chai'
import sinon from 'sinon'
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import fetchMock from 'fetch-mock'
import AccessRequestBanners from '../../../../../frontend/js/features/project-list/components/notifications/access-request-banners'
import { AccessRequestBanner } from '../../../../../types/project/dashboard/access-request-banner'
import { location } from '@/shared/components/location'

const singleRequest: AccessRequestBanner = {
  projectId: 'project-1',
  projectName: 'Thesis',
  count: 1,
  request: {
    userId: 'user-1',
    email: 'alice@example.com',
    privilegeLevel: 'readAndWrite',
  },
}

const severalRequests: AccessRequestBanner = {
  projectId: 'project-2',
  projectName: 'Lab report',
  count: 3,
}

const grantUrl = '/project/project-1/access-requests/user-1/grant'
const listUrl = '/project/project-2/access-requests'
const declineUrl = '/project/project-1/access-requests/user-1'

const alreadyReviewed = 'You already accepted or declined this request.'

function renderBanners(banners: AccessRequestBanner[]) {
  window.metaAttributesCache.set('ol-accessRequestBanners', banners)
  return render(
    <ul>
      <AccessRequestBanners />
    </ul>,
  )
}

function banners() {
  return screen.queryAllByRole('alert')
}

describe('<AccessRequestBanners />', function () {
  let assignStub: sinon.SinonStub

  beforeEach(function () {
    fetchMock.removeRoutes().clearHistory()
    assignStub = sinon.stub(location, 'assign')
  })

  afterEach(function () {
    fetchMock.removeRoutes().clearHistory()
    assignStub.restore()
  })

  it('renders nothing without banners', function () {
    renderBanners([])
    expect(screen.queryByRole('listitem')).to.be.null
  })

  it('stacks one banner per project', function () {
    renderBanners([singleRequest, severalRequests])
    expect(banners()).to.have.length(2)
    screen.getByText(/alice@example.com has requested editor access to/)
    screen.getByText(/You have 3 access requests for/)
  })

  it('describes each banner’s buttons by that banner’s text', function () {
    renderBanners([singleRequest, severalRequests])
    screen.getByRole('button', {
      name: 'Approve',
      description: 'alice@example.com has requested editor access to ‘Thesis’',
    })
    screen.getByRole('button', {
      name: 'Decline',
      description: 'alice@example.com has requested editor access to ‘Thesis’',
    })
    screen.getByRole('button', {
      name: 'Review',
      description: 'You have 3 access requests for ‘Lab report’',
    })
  })

  it('links to the project for several requests', function () {
    renderBanners([severalRequests])
    expect(
      screen.getByRole('link', { name: 'Lab report' }).getAttribute('href'),
    ).to.equal('/project/project-2')
  })

  it('opens the share modal on Review when requests are still pending', async function () {
    fetchMock.get(listUrl, { editAccessRequests: [{ _id: 'user-2' }] })
    renderBanners([severalRequests])
    fireEvent.click(screen.getByRole('button', { name: 'Review' }))
    await waitFor(() =>
      expect(assignStub).to.have.been.calledWith('/project/project-2?share=1'),
    )
  })

  it('says the requests were already reviewed when none are pending', async function () {
    fetchMock.get(listUrl, { editAccessRequests: [] })
    renderBanners([severalRequests])
    fireEvent.click(screen.getByRole('button', { name: 'Review' }))
    const [banner] = banners()
    await within(banner).findByText(/were already reviewed/)
    expect(
      screen
        .getByRole('link', { name: 'View sharing settings' })
        .getAttribute('href'),
    ).to.equal('/project/project-2?share=1')
    expect(assignStub).not.to.have.been.called
  })

  it('approves a single request at the requested level and confirms it in the banner', async function () {
    fetchMock.post(grantUrl, 204)
    renderBanners([singleRequest])
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
    const [banner] = banners()
    await within(banner).findByText('Access granted')
    expect(screen.queryByRole('button', { name: 'Approve' })).to.be.null
    const body = fetchMock.callHistory.lastCall(grantUrl)?.options.body
    expect(JSON.parse(body as string)).to.deep.equal({
      privilegeLevel: 'readAndWrite',
      notify: true,
      source: 'project-list',
    })
  })

  it('declines a single request and confirms it in the banner', async function () {
    fetchMock.delete(declineUrl, 204)
    renderBanners([singleRequest])
    fireEvent.click(screen.getByRole('button', { name: 'Decline' }))
    const [banner] = banners()
    await within(banner).findByText('Access request declined')
    expect(screen.queryByRole('button', { name: 'Decline' })).to.be.null
    expect(fetchMock.callHistory.called(declineUrl)).to.be.true
  })

  it('says the request was already reviewed on a 409', async function () {
    fetchMock.post(grantUrl, {
      status: 409,
      body: { errorReason: 'access_request_already_handled' },
    })
    renderBanners([singleRequest])
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
    const [banner] = banners()
    await within(banner).findByText(alreadyReviewed)
    expect(screen.queryByRole('button', { name: 'Approve' })).to.be.null
    expect(screen.queryByRole('button', { name: 'Decline' })).to.be.null
  })

  it('treats a requester who is no longer on the project (404) as already reviewed', async function () {
    fetchMock.post(grantUrl, 404)
    renderBanners([singleRequest])
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
    const [banner] = banners()
    await within(banner).findByText(alreadyReviewed)
  })

  it('offers Review instead of Approve when the project has no free slots', async function () {
    fetchMock.post(grantUrl, {
      status: 403,
      body: { errorReason: 'edit_collaborator_limit_reached' },
    })
    renderBanners([singleRequest])
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
    const [banner] = banners()
    await within(banner).findByText(
      /There are no editor slots left on this project/,
    )
    expect(screen.queryByRole('button', { name: 'Approve' })).to.be.null
    expect(
      screen.getByRole('link', { name: 'Review' }).getAttribute('href'),
    ).to.equal('/project/project-1?share=1')
  })

  it('says the owner lacks permission for any other 403', async function () {
    fetchMock.delete(declineUrl, 403)
    renderBanners([singleRequest])
    fireEvent.click(screen.getByRole('button', { name: 'Decline' }))
    const [banner] = banners()
    await within(banner).findByText(
      'You don’t have permission to respond to access requests on this project.',
    )
    expect(within(banner).queryByText(/no editor slots/)).to.be.null
  })

  it('hides a banner when dismissed, without acting on the request', function () {
    renderBanners([singleRequest, severalRequests])
    fireEvent.click(screen.getAllByRole('button', { name: 'Close' })[0])
    expect(banners()).to.have.length(1)
    expect(fetchMock.callHistory.called()).to.be.false
  })
})
