import React from 'react'
import { render, screen } from '@testing-library/react'
import { expect } from 'chai'
import { EditorProviders } from '../../helpers/editor-providers'
import { useEditorContext } from '@/shared/context/editor-context'

function LinkSharingDowngradedValue() {
  const { isLinkSharingDowngraded } = useEditorContext()
  return (
    <span data-testid="link-sharing-downgraded">
      {String(isLinkSharingDowngraded)}
    </span>
  )
}

describe('EditorContext link-sharing state', function () {
  it('exposes the server-provided downgraded link-sharing state', function () {
    window.metaAttributesCache.set('ol-isLinkSharingDowngraded', true)

    render(
      <EditorProviders>
        <LinkSharingDowngradedValue />
      </EditorProviders>
    )

    expect(screen.getByTestId('link-sharing-downgraded').textContent).to.equal(
      'true'
    )
  })
})
