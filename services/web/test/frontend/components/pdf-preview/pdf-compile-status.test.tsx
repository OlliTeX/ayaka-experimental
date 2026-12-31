import { render, screen } from '@testing-library/react'
import { expect } from 'chai'
import PdfCompileStatus from '../../../../frontend/js/features/pdf-preview/components/pdf-compile-status'
import { LocalCompileContext } from '../../../../frontend/js/shared/context/local-compile-context'

const result = (
  errors: number,
  warnings: number,
  isAutoCompileOnChange = false
) => ({ status: 'success', errors, warnings, isAutoCompileOnChange })

const failure = (status: string, isAutoCompileOnChange = false) => ({
  status,
  isAutoCompileOnChange,
})

const compiling = (isAutoCompileOnChange = false) => ({
  status: 'compiling',
  isAutoCompileOnChange,
})

function renderComponent(value: Record<string, unknown>) {
  render(
    <LocalCompileContext.Provider value={value as any}>
      <PdfCompileStatus />
    </LocalCompileContext.Provider>
  )
  return screen.getByRole('status').textContent
}

describe('<PdfCompileStatus />', function () {
  it('announces compiling', function () {
    expect(renderComponent({ compileResult: compiling() })).to.equal(
      'Compiling'
    )
  })

  it("doesn't announce an autocompile starting", function () {
    expect(renderComponent({ compileResult: compiling(true) })).to.equal('')
  })

  it('announces a stopped compile', function () {
    expect(renderComponent({ compileResult: failure('terminated') })).to.equal(
      'Compilation cancelled'
    )
  })

  it('announces a timed out compile', function () {
    expect(renderComponent({ compileResult: failure('timedout') })).to.equal(
      'Compile timed out'
    )
  })

  it('announces a failed compile', function () {
    expect(renderComponent({ compileResult: failure('failure') })).to.equal(
      'Compile failed'
    )
  })

  it('announces a failed compile with errors and a warning', function () {
    expect(
      renderComponent({
        compileResult: { ...failure('failure'), errors: 1, warnings: 1 },
      })
    ).to.equal('Compile failed with 1 error and 1 warning')
  })

  it('announces a failed compile with errors', function () {
    expect(
      renderComponent({
        compileResult: { ...failure('failure'), errors: 2, warnings: 0 },
      })
    ).to.equal('Compile failed with 2 errors')
  })

  it('announces a failed compile request', function () {
    expect(renderComponent({ compileResult: failure('error') })).to.equal(
      'Compile failed'
    )
  })

  it("doesn't announce an autocompile backoff", function () {
    expect(
      renderComponent({ compileResult: failure('autocompile-backoff') })
    ).to.equal('')
  })

  it('announces errors', function () {
    expect(renderComponent({ compileResult: result(2, 0) })).to.equal(
      'Compile finished with 2 errors'
    )
  })

  it('announces errors and warnings', function () {
    expect(renderComponent({ compileResult: result(2, 3) })).to.equal(
      'Compile finished with 2 errors and 3 warnings'
    )
  })

  it('announces an error and a warning', function () {
    expect(renderComponent({ compileResult: result(1, 1) })).to.equal(
      'Compile finished with 1 error and 1 warning'
    )
  })

  it('announces warnings', function () {
    expect(renderComponent({ compileResult: result(0, 3) })).to.equal(
      'Compile finished with 3 warnings'
    )
  })

  it('announces a clean compile', function () {
    expect(renderComponent({ compileResult: result(0, 0) })).to.equal(
      'Compile finished'
    )
  })

  it('is empty before the first compile', function () {
    expect(renderComponent({})).to.equal('')
  })

  describe('between compiles', function () {
    function renderSequence(...states: Record<string, unknown>[]) {
      let value: Record<string, unknown> = { compileResult: result(0, 0) }
      const element = () => (
        <LocalCompileContext.Provider value={value as any}>
          <PdfCompileStatus />
        </LocalCompileContext.Provider>
      )
      const { rerender } = render(element())
      return states.map(state => {
        value = { ...value, ...state }
        rerender(element())
        return screen.getByRole('status').textContent
      })
    }

    it('waits for the new result', function () {
      expect(
        renderSequence(
          { compileResult: compiling() },
          { compileResult: result(2, 0) }
        )
      ).to.deep.equal(['Compiling', 'Compile finished with 2 errors'])
    })

    it("doesn't repeat an unchanged result after an autocompile", function () {
      expect(
        renderSequence(
          { compileResult: compiling(true) },
          { compileResult: result(0, 0, true) }
        )
      ).to.deep.equal(['', ''])
    })

    it('announces a changed result after an autocompile', function () {
      expect(
        renderSequence(
          { compileResult: compiling(true) },
          { compileResult: result(2, 0, true) }
        )
      ).to.deep.equal(['', 'Compile finished with 2 errors'])
    })

    it("doesn't repeat an unchanged failure after an autocompile", function () {
      expect(
        renderSequence(
          { compileResult: compiling(true) },
          { compileResult: failure('rate-limited', true) },
          { compileResult: compiling(true) },
          { compileResult: failure('rate-limited', true) }
        )
      ).to.deep.equal(['', 'Compile failed', '', ''])
    })

    it('announces a clean result after an autocompile fails', function () {
      expect(
        renderSequence(
          { compileResult: compiling(true) },
          { compileResult: failure('rate-limited', true) },
          { compileResult: compiling(true) },
          { compileResult: result(0, 0, true) }
        )
      ).to.deep.equal(['', 'Compile failed', '', 'Compile finished'])
    })

    it('repeats an unchanged result after a manual compile', function () {
      expect(
        renderSequence(
          { compileResult: compiling() },
          { compileResult: result(0, 0) }
        )
      ).to.deep.equal(['Compiling', 'Compile finished'])
    })
  })
})
