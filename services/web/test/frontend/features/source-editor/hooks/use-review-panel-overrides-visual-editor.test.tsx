import { expect } from 'chai'
import { act, render } from '@testing-library/react'
import { RailProvider, useRailContext } from '@/features/ide-react/context/rail-context'
import { EditorOpenDocContext } from '@/features/ide-react/context/editor-open-doc-context'
import { ProjectContext } from '@/shared/context/project-context'
import { useReviewPanelOverridesVisualEditor } from '@/features/source-editor/hooks/use-review-panel-overrides-visual-editor'

describe('useReviewPanelOverridesVisualEditor', function () {
  it('overrides the visual editor only while the review panel is open', function () {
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
          <RailProvider>
            <Capture />
          </RailProvider>
        </EditorOpenDocContext.Provider>
      </ProjectContext.Provider>
    )

    expect(overridden).to.equal(false)
    act(() => rail!.openTab('review-panel'))
    expect(overridden).to.equal(true)
    act(() => rail!.openTab('file-tree'))
    expect(overridden).to.equal(false)
  })
})
