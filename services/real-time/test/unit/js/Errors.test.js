import { describe, expect, it } from 'vitest'
import Errors from '../../../app/js/Errors.js'

describe('CodedError', function () {
  it('keeps logging context and the original cause out of the client code', function () {
    const cause = new Error('history unavailable')
    const error = new Errors.CodedError(
      'change rejected',
      'InvalidChange',
      { projectId: 'project-1' },
      cause
    )

    expect(error.info).to.deep.equal({
      projectId: 'project-1',
      code: 'InvalidChange',
    })
    expect(error.cause).to.equal(cause)
  })
})
