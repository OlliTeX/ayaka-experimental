import React from 'react'
import { render, waitFor } from '@testing-library/react'
import { expect } from 'chai'
import sinon from 'sinon'
import fetchMock from 'fetch-mock'
import InviteRoot from '@/features/share-project/invite-root'
import { location } from '@/shared/components/location'

describe('InviteRoot redirects', function () {
  beforeEach(function () {
    fetchMock.removeRoutes().clearHistory()
    window.metaAttributesCache.set('ol-project_id', 'project123')
    window.metaAttributesCache.set('ol-projectName', 'Test Project')
    window.metaAttributesCache.set('ol-user', {
      email: 'test@example.com',
    })
    window.location.hash = '#token'
  })

  afterEach(function () {
    sinon.restore()
    fetchMock.removeRoutes().clearHistory()
  })

  it('uses a string redirect returned by share validation', async function () {
    fetchMock.post('express:/project/:projectId/share/validate', {
      status: 200,
      body: { valid: true, redirect: '/restricted' },
    })
    const replace = sinon.stub(location, 'replace')

    render(<InviteRoot />)

    await waitFor(() => {
      expect(replace).to.have.been.calledOnceWithExactly('/restricted')
    })
  })
})
