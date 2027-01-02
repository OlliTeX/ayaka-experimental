import { screen, fireEvent } from '@testing-library/react'
import { expect } from 'chai'
import fetchMock from 'fetch-mock'
import ProjectListTable from '@/features/project-list/components/table/project-list-table'
import { renderWithProjectListContext } from '../../helpers/render-with-context'
import {
  copyableProject,
  archiveableProject,
} from '../../fixtures/projects-data'

const userId = '624333f147cfd8002622a1d3'
const DISMISSED_CLASS = 'dash-actions-dismissed'

// The reveal itself is CSS, so it cannot be asserted here. These cover the
// dismissal bookkeeping that decides which row the CSS applies to.
describe('project list row actions dismissal', function () {
  beforeEach(function () {
    window.metaAttributesCache.set('ol-tags', [])
    window.metaAttributesCache.set('ol-user_id', userId)
    fetchMock.removeRoutes().clearHistory()
  })

  afterEach(function () {
    fetchMock.removeRoutes().clearHistory()
  })

  const renderTable = async () => {
    renderWithProjectListContext(<ProjectListTable />)
    await fetchMock.callHistory.flush(true)
  }

  const rowFor = async (projectName: string) => {
    const link = await screen.findByRole('link', { name: projectName })
    return { link, row: link.closest('tr') }
  }

  it('dismisses the actions for the hovered row on Escape', async function () {
    await renderTable()
    const { link, row } = await rowFor(copyableProject.name)

    fireEvent.mouseOver(link)
    fireEvent.keyDown(link, { key: 'Escape' })

    expect(row?.classList.contains(DISMISSED_CLASS)).to.be.true
  })

  it('ignores keys other than Escape', async function () {
    await renderTable()
    const { link, row } = await rowFor(copyableProject.name)

    fireEvent.mouseOver(link)
    fireEvent.keyDown(link, { key: 'Enter' })

    expect(row?.classList.contains(DISMISSED_CLASS)).to.be.false
  })

  it('leaves the rows alone while the pointer is off the table', async function () {
    await renderTable()
    const { row } = await rowFor(copyableProject.name)

    // Nothing is revealed without a hover, so there is nothing to dismiss.
    fireEvent.keyDown(document.body, { key: 'Escape' })

    expect(row?.classList.contains(DISMISSED_CLASS)).to.be.false
  })

  it('leaves the actions alone while one of them has focus', async function () {
    await renderTable()
    const { link, row } = await rowFor(copyableProject.name)

    // Hiding a focused button would move focus, which is the thing WCAG
    // 1.4.13 tells us not to do.
    const copyButton = screen.getAllByRole('button', { name: 'Copy' })[0]
    fireEvent.mouseOver(link)
    copyButton.focus()
    fireEvent.keyDown(copyButton, { key: 'Escape' })

    expect(row?.classList.contains(DISMISSED_CLASS)).to.be.false
  })

  it('arms the reveal again when the pointer moves to another row', async function () {
    await renderTable()
    const { link, row } = await rowFor(copyableProject.name)

    fireEvent.mouseOver(link)
    fireEvent.keyDown(link, { key: 'Escape' })
    expect(row?.classList.contains(DISMISSED_CLASS)).to.be.true

    const { link: otherLink } = await rowFor(archiveableProject.name)
    fireEvent.mouseOver(otherLink)

    expect(row?.classList.contains(DISMISSED_CLASS)).to.be.false
  })

  it('arms the reveal again when another row takes focus', async function () {
    await renderTable()
    const { link, row } = await rowFor(copyableProject.name)

    fireEvent.mouseOver(link)
    fireEvent.keyDown(link, { key: 'Escape' })
    expect(row?.classList.contains(DISMISSED_CLASS)).to.be.true

    const { link: otherLink } = await rowFor(archiveableProject.name)
    otherLink.focus()

    expect(row?.classList.contains(DISMISSED_CLASS)).to.be.false
  })
})
