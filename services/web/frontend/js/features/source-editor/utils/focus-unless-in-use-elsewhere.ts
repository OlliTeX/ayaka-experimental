import { EditorView } from '@codemirror/view'

/**
 * Take the focus for the editor, unless the user has put it somewhere they are working:
 * a dialog, or a field of their own. A doc can finish opening while they type there,
 * and moving the focus would send the rest of their typing to the editor.
 */
export function focusUnlessInUseElsewhere(view: EditorView) {
  const active = view.dom.ownerDocument.activeElement
  if (active instanceof HTMLElement && !view.dom.contains(active)) {
    if (active.closest('[role="dialog"]')) return
    if (
      active instanceof HTMLInputElement ||
      active instanceof HTMLTextAreaElement ||
      active instanceof HTMLSelectElement ||
      active.isContentEditable
    ) {
      return
    }
  }
  view.focus()
}
