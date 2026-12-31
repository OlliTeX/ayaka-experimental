import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { expect } from 'chai'
import sinon from 'sinon'
import { AccessAttemptScreen } from '@/features/token-access/components/access-attempt-screen'
import { RequireAcceptScreen } from '@/features/token-access/components/require-accept-screen'

describe('token access screens', function () {
  beforeEach(function () {
    window.metaAttributesCache.set('ol-user', {
      email: 'test@example.com',
    })
  })

  it('uses the shared invalid-invite screen for an access error', function () {
    render(
      <AccessAttemptScreen
        loadingScreenBrandHeight="0px"
        inflight={false}
        accessError="not_found"
      />
    )

    expect(
      screen.getByRole('heading', {
        name: /sorry, this project isn’t available/i,
      })
    ).to.exist
    expect(screen.queryByRole('button', { name: /join project/i })).to.not.exist
  })

  it('uses the shared invite form and submits the confirmation', function () {
    const sendPostRequest = sinon.spy()
    render(
      <RequireAcceptScreen
        requireAcceptData={{ projectName: 'Test Project' }}
        sendPostRequest={sendPostRequest}
      />
    )

    expect(
      screen.getByRole('heading', {
        name: /you’re joining Test Project as test@example.com/i,
      })
    ).to.exist
    fireEvent.click(screen.getByRole('button', { name: /join project/i }))
    expect(sendPostRequest).to.have.been.calledOnceWithExactly(true)
  })
})
