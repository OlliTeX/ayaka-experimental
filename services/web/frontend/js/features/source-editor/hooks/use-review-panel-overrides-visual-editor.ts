import { useEditorOpenDocContext } from '@/features/ide-react/context/editor-open-doc-context'
import { useRailContext } from '@/features/ide-react/context/rail-context'
import { getVisualEditorComponent } from '../utils/visual-editor'

// The review panel is rendered inside the CodeMirror view, which module-provided
// visual editors (e.g. for .bib files) replace, so the code editor is shown
// while the review panel is open. The visual editor setting itself is unchanged.
export function useReviewPanelOverridesVisualEditor(): boolean {
  const { openDocName } = useEditorOpenDocContext()
  const { selectedTab, isOpen } = useRailContext()

  return (
    isOpen &&
    selectedTab === 'review-panel' &&
    openDocName != null &&
    getVisualEditorComponent(openDocName) != null
  )
}
