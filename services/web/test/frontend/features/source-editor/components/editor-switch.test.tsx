import { expect } from 'chai'
import { act, fireEvent, render, screen } from '@testing-library/react'
import sinon from 'sinon'
import EditorSwitch from '@/features/source-editor/components/editor-switch'
import { EditorOpenDocContext } from '@/features/ide-react/context/editor-open-doc-context'
import { EditorPropertiesContext } from '@/features/ide-react/context/editor-properties-context'
import { ProjectContext } from '@/shared/context/project-context'
import {
  RailProvider,
  useRailContext,
} from '@/features/ide-react/context/rail-context'
import { useReviewPanelOverridesVisualEditor } from '@/features/source-editor/hooks/use-review-panel-overrides-visual-editor'

describe('EditorSwitch review-panel override', function () {
  it('closes the review rail when rich text is selected', function () {
    window.metaAttributesCache.set('ol-ExposedSettings', {
      ...window.metaAttributesCache.get('ol-ExposedSettings'),
      validRootDocExtensions: ['tex', 'bib'],
    })
    const setShowVisual = sinon.spy()
    let rail: ReturnType<typeof useRailContext> | undefined
    let overridden: boolean | undefined
    const Capture = () => {
      rail = useRailContext()
      overridden = useReviewPanelOverridesVisualEditor()
      return null
    }

    render(
      <ProjectContext.Provider value={{ projectId: 'project-1' } as any}>
        <EditorOpenDocContext.Provider value={{ openDocName: 'main.bib' } as any}>
          <EditorPropertiesContext.Provider
            value={{ showVisual: true, setShowVisual } as any}
          >
            <RailProvider>
              <Capture />
              <EditorSwitch />
            </RailProvider>
          </EditorPropertiesContext.Provider>
        </EditorOpenDocContext.Provider>
      </ProjectContext.Provider>
    )

    act(() => rail!.openTab('review-panel'))
    expect(overridden).to.equal(true)

    fireEvent.click(screen.getByRole('radio', { name: 'Visual' }))

    expect(setShowVisual).to.have.been.calledWith(true)
    expect(rail!.isOpen).to.equal(false)
  })
})
