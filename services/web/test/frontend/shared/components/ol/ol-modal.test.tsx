import React, { createRef } from 'react'
import { render, screen } from '@testing-library/react'
import { expect } from 'chai'
import {
  OLModal,
  OLModalBody,
  OLModalHeader,
  OLModalTitle,
} from '@/shared/components/ol/ol-modal'

describe('OLModal accessibility', function () {
  it('links the dialog to its title and forwards the body ref', function () {
    const bodyRef = createRef<HTMLDivElement>()
    render(
      <OLModal show onHide={() => {}}>
        <OLModalHeader>
          <OLModalTitle>Accessible title</OLModalTitle>
        </OLModalHeader>
        <OLModalBody ref={bodyRef}>Body content</OLModalBody>
      </OLModal>
    )

    const dialog = screen.getByRole('dialog')
    const title = screen.getByRole('heading', { name: 'Accessible title' })
    expect(title.id).to.not.equal('')
    expect(dialog.getAttribute('aria-labelledby')).to.equal(title.id)
    expect(bodyRef.current).to.not.equal(null)
    expect(bodyRef.current?.textContent).to.equal('Body content')
  })
})
