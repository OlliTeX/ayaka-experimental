import { expect } from 'chai'
import sinon from 'sinon'
import { TabularWidget } from '@/features/source-editor/extensions/visual/visual-widgets/tabular'

describe('TabularWidget', function () {
  afterEach(function () {
    sinon.restore()
  })

  it('defers unmounting the React root until after the widget is removed', function () {
    const clock = sinon.useFakeTimers()
    const element = document.createElement('div')
    const root = { unmount: sinon.spy() }
    TabularWidget.roots.set(element, root as any)
    const widget = Object.create(TabularWidget.prototype) as TabularWidget

    widget.destroy(element)

    expect(TabularWidget.roots.has(element)).to.equal(false)
    expect(root.unmount).not.to.have.been.called
    clock.tick(0)
    expect(root.unmount).to.have.been.calledOnce
    clock.restore()
  })
})
