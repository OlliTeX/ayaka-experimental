import { useCallback } from 'react'
import { useEditorOpenDocContext } from '@/features/ide-react/context/editor-open-doc-context'
import { useEditorViewContext } from '@/features/ide-react/context/editor-view-context'
import { useFileTreePathContext } from '@/features/file-tree/contexts/file-tree-path'
import { calculateLineInfo } from '@/features/source-editor/extensions/scroll-position'

export type TopVisiblePosition = {
  file: string
  offset: number
}

// Getters for on-demand info about the editor's current scroll position.
// Inspecting the editor on every render is too expensive to perform on
// every update, so each getter computes its result on-demand instead.
export function useEditorScrollPosition(): {
  getTopVisiblePosition: () => TopVisiblePosition | null
} {
  const { currentDocument } = useEditorOpenDocContext()
  const { view } = useEditorViewContext()
  const { pathInFolder } = useFileTreePathContext()

  const getTopVisiblePosition = useCallback((): TopVisiblePosition | null => {
    if (!view || !currentDocument) {
      return null
    }
    const file = pathInFolder(currentDocument.doc_id)
    if (!file) {
      return null
    }
    const charOffset = calculateLineInfo(view).first.from
    // the CLSI needs the position in bytes rather than UTF-8 characters
    const offset = new TextEncoder().encode(
      view.state.sliceDoc(0, charOffset)
    ).length
    return { file, offset }
  }, [view, currentDocument, pathInFolder])

  return { getTopVisiblePosition }
}
