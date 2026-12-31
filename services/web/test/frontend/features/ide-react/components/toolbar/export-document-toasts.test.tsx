import { render, screen } from '@testing-library/react'
import { expect } from 'chai'
import generators from '@/features/ide-react/components/toolbar/export-document-toasts'

const errorToast = (data?: any) => {
  const entry = generators.find(({ key }) => key === 'export-document:error')
  if (!entry) throw new Error('export-document:error toast not registered')
  return entry.generator(data)
}

describe('export document error toast', function () {
  describe('with no extra details', function () {
    it('hides itself automatically', function () {
      expect(errorToast().autoHide).to.equal(true)
    })

    it('explains that the document contains unsupported formatting', function () {
      render(<>{errorToast().content}</>)
      screen.getByText('We couldn’t export this document')
      screen.getByText(/formatting we weren’t able to convert/)
    })
  })

  describe('with an error message from the server', function () {
    const data = { errorMessage: 'parse error at line 5' }

    it('stays until dismissed', function () {
      expect(errorToast(data).autoHide).to.equal(false)
    })
  })

  describe('when the export timed out', function () {
    const data = {
      errorMessage: 'The conversion timed out.',
      errorCode: 'timeout',
    }

    it('stays until dismissed even without a message', function () {
      expect(errorToast({ errorCode: 'timeout' }).autoHide).to.equal(false)
    })

    it('says the export took too long instead of blaming the formatting', function () {
      render(<>{errorToast(data).content}</>)
      screen.getByText('We couldn’t export this document')
      screen.getByText(
        'The export took too long. Please try again. If it keeps failing, the project may be too large to export.'
      )
      expect(screen.queryByText(/formatting we weren’t able to convert/)).to.be
        .null
      expect(screen.queryByText('Conversion error details')).to.be.null
    })
  })
})
