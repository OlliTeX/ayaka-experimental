import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { expect } from 'chai'
import sinon from 'sinon'
import FileTreeActionButton from '@/features/file-tree/components/file-tree-action-button'

describe('<FileTreeActionButton />', function () {
  it('uses the description as the button accessible name and preserves clicks', function () {
    const onClick = sinon.spy()
    render(
      <FileTreeActionButton
        id="delete-file"
        description="Delete file"
        iconType="delete"
        onClick={onClick}
      />
    )

    const button = screen.getByRole('button', { name: 'Delete file' })
    fireEvent.click(button)
    expect(onClick).to.have.been.calledOnce
  })
})
