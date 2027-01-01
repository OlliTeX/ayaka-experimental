import { expect } from 'chai'
import sinon from 'sinon'
import { focusUnlessInUseElsewhere } from '@/features/source-editor/utils/focus-unless-in-use-elsewhere'

function fakeView() {
  const dom = document.createElement('div')
  document.body.appendChild(dom)
  const focus = sinon.spy()
  return { view: { dom, focus } as any, dom, focus }
}

describe('focusUnlessInUseElsewhere', function () {
  afterEach(function () {
    document.body.innerHTML = ''
    sinon.restore()
  })

  it('does not steal focus from an input outside the editor', function () {
    const { view, focus } = fakeView()
    const input = document.createElement('input')
    document.body.appendChild(input)
    input.focus()

    focusUnlessInUseElsewhere(view)

    expect(focus).not.to.have.been.called
  })

  it('does not steal focus from a dialog outside the editor', function () {
    const { view, focus } = fakeView()
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    const button = document.createElement('button')
    dialog.appendChild(button)
    document.body.appendChild(dialog)
    button.focus()

    focusUnlessInUseElsewhere(view)

    expect(focus).not.to.have.been.called
  })

  it('does not steal focus from a contenteditable outside the editor', function () {
    const { view, focus } = fakeView()
    const editable = document.createElement('div')
    Object.defineProperty(editable, 'isContentEditable', { value: true })
    document.body.appendChild(editable)
    editable.tabIndex = 0
    editable.focus()

    focusUnlessInUseElsewhere(view)

    expect(focus).not.to.have.been.called
  })

  it('focuses when the active element is inside the editor', function () {
    const { view, dom, focus } = fakeView()
    const button = document.createElement('button')
    dom.appendChild(button)
    button.focus()

    focusUnlessInUseElsewhere(view)

    expect(focus).to.have.been.calledOnce
  })

  it('focuses when no blocking control has focus', function () {
    const { view, focus } = fakeView()

    focusUnlessInUseElsewhere(view)

    expect(focus).to.have.been.calledOnce
  })
})
