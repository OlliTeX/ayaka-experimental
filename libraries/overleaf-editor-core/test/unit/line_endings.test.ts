import { expect, describe, it } from 'vitest'
import { normaliseLineEndings } from '../../lib/line_endings.ts'

describe('normaliseLineEndings', function () {
  it('should replace a Windows line ending', function () {
    expect(normaliseLineEndings('one\r\ntwo\r\n')).to.equal('one\ntwo\n')
  })

  it('should replace a classic Mac line ending', function () {
    expect(normaliseLineEndings('one\rtwo\r')).to.equal('one\ntwo\n')
  })

  it('should leave a Unix line ending alone', function () {
    expect(normaliseLineEndings('one\ntwo\n')).to.equal('one\ntwo\n')
  })

  it('should handle a file that mixes them', function () {
    expect(normaliseLineEndings('one\r\ntwo\rthree\n')).to.equal(
      'one\ntwo\nthree\n'
    )
  })

  it('should leave content without line endings untouched', function () {
    expect(normaliseLineEndings('')).to.equal('')
    expect(normaliseLineEndings('one')).to.equal('one')
  })
})
